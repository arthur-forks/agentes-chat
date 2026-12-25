/**
 * What changed in apps' tables (ADR 0404 §9): a kept write takes its app's next revision and leaves it at the name of
 * everything it changed, its cascades and the views over it too. Kept in the server's database, so that every process
 * sees every other's, and told to them as no more than "this app changed".
 */
import { APP_CHANGE_RETRY_MS, APP_CHANGES_TOLD_EVERY_MS, appChangesTopic, type PubSub } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, inArray, isNotNull, isNull, schema, sql } from "@agenteschat/db";
import { enqueue, enqueueBatch } from "../../outbox";
import type { AppRef } from "./records";
import type { TableWrite } from "./statement";

const { workspaceAppAudience, workspaceAppMade, workspaceAppRevisions, workspaceApps } = schema;

/** Rows changed in each table. Null: some, and nothing counted them. */
export type TableChanges = Record<string, number | null>;
export const addChanges = (to: TableChanges, more: TableChanges): void => {
  for (const [table, rows] of Object.entries(more)) {
    const before = Object.hasOwn(to, table) ? to[table] : 0;
    to[table] = typeof before === "number" && rows !== null ? before + rows : null;
  }
};

/** How far an app's tables have changed. */
export interface AppRevision {
  revision: number;
  everything: number;
  tables: Record<string, number>;
}

export async function appRevision(db: Executor, appId: string): Promise<AppRevision> {
  const { revision, everything, tables } = workspaceAppRevisions;
  const [row] = await db
    .select({ revision, everything, tables })
    .from(workspaceAppRevisions)
    .where(eq(workspaceAppRevisions.appId, appId));
  return row ?? { revision: 0, everything: 0, tables: {} };
}

/**
 * Every relation those writes reach, by name. By foreign keys to the tables that follow a deleted or changed row, from a
 * view a statement wrote through to what is under it, and from each of them to the views over it and to the sequences of
 * its columns. A foreign key is found by its triggers and a name by its schema: PostgreSQL has indexes for those, so the
 * other apps' tables are never read.
 */
const reached = (schemaName: string, writes: readonly TableWrite[]) => sql`
  with recursive reached(oid, how) as (
    select c.oid, w.how from jsonb_to_recordset(${JSON.stringify(writes)}::jsonb) as w("table" text, how text)
    join pg_class c on c.relname = w."table" and c.relnamespace = to_regnamespace(${schemaName})
    union
    select n.oid, n.how from reached r cross join lateral (
      select k.conrelid, case
          when r.how = 'truncate' then 'truncate'
          when r.how = 'delete' and k.confdeltype = 'c' then 'delete'
          else 'update' end
        from pg_trigger t join pg_constraint k on k.oid = t.tgconstraint
        where t.tgrelid = r.oid and k.contype = 'f' and k.confrelid = r.oid and (r.how = 'truncate'
          or (r.how = 'delete' and k.confdeltype in ('c', 'n', 'd'))
          or (r.how = 'update' and k.confupdtype in ('c', 'n', 'd')))
      union all
      select d.refobjid, r.how from pg_rewrite v
        join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = v.oid
        where v.ev_class = r.oid and r.how <> 'seen' and d.refclassid = 'pg_class'::regclass and d.refobjid <> r.oid
      union all
      select coalesce(v.ev_class, s.oid), 'seen' from pg_depend d
        left join pg_rewrite v on d.classid = 'pg_rewrite'::regclass and v.oid = d.objid
        left join pg_class s on d.classid = 'pg_class'::regclass and s.oid = d.objid and s.relkind = 'S'
        where d.refclassid = 'pg_class'::regclass and d.refobjid = r.oid and coalesce(v.ev_class, s.oid) <> r.oid
    ) n(oid, how)
  )
  select coalesce(jsonb_object_agg(c.relname, 0), '{}'::jsonb) from (select distinct oid from reached) r
    join pg_class c on c.oid = r.oid`;

/** What writes changed in the app's schema, or names no table has. Null: all of the app. */
export type AppChange = { schemaName: string; writes: readonly TableWrite[] } | readonly string[] | null;
interface Changed {
  schemaName: string | null;
  writes: readonly TableWrite[];
  names: readonly string[];
}

async function record(db: Executor, { id, orgId }: AppRef, changed: Changed | null) {
  const others = sql`${JSON.stringify(Object.fromEntries(changed?.names.map((name) => [name, 0]) ?? []))}::jsonb`;
  const names = changed?.schemaName ? sql`((${reached(changed.schemaName, changed.writes)}) || ${others})` : others;
  // The app may be gone since: then there is nobody to tell.
  await db.execute(sql`
    insert into workspace_app_revisions as r (app_id, org_id, revision, everything, tables)
    select a.id, a.org_id, 1, ${changed ? 0 : 1}, (
      select coalesce(jsonb_object_agg(name, 1), '{}'::jsonb) from jsonb_object_keys(${names}) name)
    from workspace_apps a where a.id = ${id} and a.org_id = ${orgId}
    on conflict (app_id) do update set
      revision = r.revision + 1,
      everything = case when excluded.everything = 1 then r.revision + 1 else r.everything end,
      tables = case when excluded.everything = 1 then '{}'::jsonb else r.tables || (
        select coalesce(jsonb_object_agg(name, r.revision + 1), '{}'::jsonb)
        from jsonb_object_keys(excluded.tables) name) end`);
}

/** Says to every process that something of the app changed: what, they read. */
const tell = (pubsub: PubSub, appId: string) => pubsub.publish(appChangesTopic(appId), { type: "changed" });

/**
 * Job: whatever an app's pages show may have another answer now, or none: its Version went live, somebody may use it or
 * no longer may, or at another level, something it asked was approved, or it is gone (ADR 0410 §4).
 */
export const APP_CHANGED_JOB = "workspace_app.changed";
const changedJob = ({ id, orgId }: AppRef, more: AppNews = {}) => ({
  orgId,
  kind: APP_CHANGED_JOB,
  payload: { appId: id, ...more },
});
export interface AppNews {
  /** Its state or its owner is another: the lists, the inbox and its executions follow (`states.ts`). */
  state?: boolean;
  /** It came to its owner as the one before left. */
  passed?: boolean;
}
export const enqueueAppChanged = (tx: Executor, { id, orgId }: AppRef, news?: AppNews) =>
  enqueue(tx, changedJob({ id, orgId }, news));
export const enqueueAppsChanged = (tx: Executor, apps: readonly AppRef[]) =>
  enqueueBatch(
    tx,
    apps.map((app) => changedJob(app)),
  );
/** Somebody got or lost one of these roles, or a role goes: the apps that are open to it changed. Before it goes. */
export async function enqueueRoleAppsChanged(tx: Executor, orgId: string, roleIds: readonly string[]): Promise<void> {
  if (roleIds.length === 0) return;
  const apps = await tx
    .selectDistinct({ id: workspaceAppAudience.appId })
    .from(workspaceAppAudience)
    .where(and(eq(workspaceAppAudience.orgId, orgId), inArray(workspaceAppAudience.roleId, [...roleIds])));
  await enqueueBatch(
    tx,
    apps.map(({ id }) => changedJob({ id, orgId })),
  );
}
/**
 * Somebody leaves the workspace, and with it the audience of its apps: the ones that made something there no longer share it
 * with them (ADR 0409 §9), also once they are back.
 */
export async function enqueueMakersChanged(tx: Executor, orgId: string): Promise<void> {
  const apps = await tx
    .selectDistinct({ id: workspaceAppMade.appId })
    .from(workspaceAppMade)
    .where(and(eq(workspaceAppMade.orgId, orgId), isNotNull(workspaceAppMade.appId)));
  await enqueueBatch(
    tx,
    apps.flatMap(({ id }) => (id ? [changedJob({ id, orgId })] : [])),
  );
}
/**
 * The workspace's standing moved, or its deletion began or was undone: whether its apps act changed for all of them at once
 * (ADR 0414 §1). What waited in them goes on by itself.
 */
export async function enqueueOrgAppsChanged(tx: Executor, orgId: string): Promise<void> {
  const apps = await tx
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), isNull(workspaceApps.archivedAt)));
  await enqueueBatch(
    tx,
    apps.map((app) => changedJob(app, { state: true })),
  );
}
export async function allOfAppChanged(db: Database, pubsub: PubSub, app: AppRef) {
  await record(db, app, null);
  await tell(pubsub, app.id);
}

interface Pending {
  app: AppRef;
  /** Null while only names no table has changed. */
  schemaName: string | null;
  /** By table and kind. Null: everything. */
  writes: Map<string, TableWrite> | null;
  names: Set<string>;
}

export interface AppChanges {
  /** A write was kept, or nobody knows whether it was. Null: all of the app's tables may be others now. */
  changed(app: AppRef, change: AppChange): void;
  /** Done once what `changed` heard of this app so far is written down. False: it couldn't be, and is tried again. */
  written(appId: string): Promise<boolean>;
  close(): Promise<void>;
}

/** One write-down at a time for each app: what changes meanwhile goes into the next one together. */
export function createAppChanges(
  db: Database,
  pubsub: PubSub | undefined,
  onError: (appId: string, error: unknown) => void,
): AppChanges {
  const waiting = new Map<string, Pending>();
  const going = new Map<string, Promise<boolean>>();
  /** The one after it, for all who wait for what came meanwhile. */
  const next = new Map<string, Promise<boolean>>();
  const retries = new Map<string, Timer>();
  /** The apps something was just said of, and whether more is to be said once that is over. */
  const quiet = new Map<string, boolean>();

  const add = (pending: Pending) => {
    const there = waiting.get(pending.app.id);
    if (!there) return void waiting.set(pending.app.id, pending);
    there.schemaName ??= pending.schemaName;
    for (const name of pending.names) there.names.add(name);
    if (there.writes && pending.writes) for (const [key, write] of pending.writes) there.writes.set(key, write);
    else there.writes = null;
  };

  /** At once, and then no more often than anybody would read it. */
  const say = (appId: string) => {
    if (!pubsub) return;
    if (quiet.has(appId)) return void quiet.set(appId, true);
    quiet.set(appId, false);
    tell(pubsub, appId).catch((error) => onError(appId, error));
    setTimeout(() => {
      const more = quiet.get(appId);
      quiet.delete(appId);
      if (more) say(appId);
    }, APP_CHANGES_TOLD_EVERY_MS).unref();
  };

  const write = (appId: string): Promise<boolean> => {
    const now = going.get(appId);
    if (now) {
      if (!waiting.has(appId)) return now;
      const after =
        next.get(appId) ??
        now.then((kept) => {
          next.delete(appId);
          return kept && write(appId);
        });
      next.set(appId, after);
      return after;
    }
    const pending = waiting.get(appId);
    if (!pending) return Promise.resolve(true);
    waiting.delete(appId);
    clearTimeout(retries.get(appId));
    retries.delete(appId);
    const { app, schemaName, writes, names } = pending;
    const work = record(db, app, writes && { schemaName, writes: [...writes.values()], names: [...names] })
      .then(
        () => {
          say(appId);
          return true;
        },
        (error) => {
          add(pending);
          const again = setTimeout(() => void write(appId), APP_CHANGE_RETRY_MS);
          again.unref();
          retries.set(appId, again);
          onError(appId, error);
          return false;
        },
      )
      .finally(() => going.delete(appId));
    going.set(appId, work);
    return work;
  };

  return {
    changed(app, change) {
      const [names, tables] = change && "writes" in change ? [[], change] : [change ?? [], null];
      add({
        app,
        schemaName: tables?.schemaName ?? null,
        writes: change && new Map(tables?.writes.map((one) => [`${one.how} ${one.table}`, one])),
        names: new Set(names),
      });
      void write(app.id);
    },
    written: write,
    async close() {
      for (const timer of retries.values()) clearTimeout(timer);
      await Promise.all([...new Set([...waiting.keys(), ...going.keys()])].map(write));
      for (const timer of retries.values()) clearTimeout(timer);
      if (pubsub) for (const [appId, more] of quiet) if (more) await tell(pubsub, appId).catch(() => {});
    },
  };
}
