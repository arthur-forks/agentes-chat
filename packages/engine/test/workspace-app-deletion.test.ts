/** Deleting an app (ADR 0414 §6): all of it goes, whatever tables there are, and what it did among people stays. */
import { beforeEach, describe, expect, test } from "bun:test";
import { eq, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { deleteWorkspaceApp, drainOutbox, sweepStoredFiles } from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { APP_DELETE_JOB, runAppDeletion } from "../src/workspace-apps/deletion";
import { appChanged } from "../src/workspace-apps/states";
import type { WebhooksApp } from "./webhooks-app";
import { eachWithInbox } from "./whatsapp-inbox-app";

/**
 * What becomes of each table that names an app, or that belongs to one that does. A table that isn't here fails the first
 * test below: whoever adds one says whether its rows go with their app, or why they stay, in ADR 0414 §6 too.
 *
 * Still to come, each with the ticket that brings it: Assignments (which end), Visits (kept, with the name the app had),
 * Test databases (dropped first), the browser profiles of an app, and App packages (what was exported is a file of its own).
 */
const GOES = "goes";
const TABLES: Record<string, typeof GOES | { stays: string; names?: "nothing" }> = {
  workspace_apps: GOES,
  workspace_app_account_fields: GOES,
  workspace_app_account_reach: GOES,
  workspace_app_account_sign_ins: GOES,
  workspace_app_accounts: GOES,
  workspace_app_audience: GOES,
  workspace_app_bound_places: GOES,
  workspace_app_databases: GOES,
  workspace_app_downloads: GOES,
  workspace_app_execution_events: GOES,
  workspace_app_execution_logs: GOES,
  workspace_app_execution_steps: GOES,
  workspace_app_execution_work: GOES,
  workspace_app_executions: GOES,
  workspace_app_files: GOES,
  workspace_app_heard: GOES,
  workspace_app_hearing: GOES,
  workspace_app_hosts: GOES,
  workspace_app_lending: GOES,
  workspace_app_listener_endings: GOES,
  workspace_app_listener_logs: GOES,
  workspace_app_listener_reach: GOES,
  workspace_app_listener_sends: GOES,
  workspace_app_listeners: GOES,
  workspace_app_notice_more: GOES,
  workspace_app_notice_outsiders: GOES,
  workspace_app_notice_people: GOES,
  workspace_app_notices: GOES,
  workspace_app_outside_calls: GOES,
  workspace_app_page_errors: GOES,
  workspace_app_places: GOES,
  workspace_app_posted_files: { stays: "whose file it is that stands in a channel", names: "nothing" },
  workspace_app_posts: { stays: "whose a message is, by the name the app had", names: "nothing" },
  workspace_app_read_days: GOES,
  workspace_app_requests: GOES,
  workspace_app_revisions: GOES,
  workspace_app_schedule_firings: GOES,
  workspace_app_schedules: GOES,
  workspace_app_sealed_files: { stays: "says of a file of the workspace's that no app reads it", names: "nothing" },
  workspace_app_shared_files: GOES,
  workspace_app_sign_in_clients: GOES,
  workspace_app_sign_in_states: GOES,
  workspace_app_sockets: GOES,
  workspace_app_step_receipts: GOES,
  workspace_app_stored_files: GOES,
  workspace_app_stored_hours: GOES,
  workspace_app_stored_totals: GOES,
  workspace_app_tools: GOES,
  workspace_app_touched: GOES,
  workspace_app_usage_days: { stays: "what the workspace's apps used, in its totals" },
  workspace_app_version_files: GOES,
  workspace_app_versions: GOES,
  workspace_app_voice_uses: { stays: "minutes of the workspace's that were used", names: "nothing" },
  workspace_app_webhook_bodies: GOES,
  workspace_app_webhook_calls: GOES,
  workspace_app_webhook_room: GOES,
  workspace_app_webhooks: GOES,
  // Those that name one by its id alone.
  agent_scopes: GOES,
  approval_rules: GOES,
  notifications: GOES,
  outbox: GOES,
  outbox_dedupe: GOES,
  approvals: { stays: "what an agent asked in a conversation, and who answered" },
  audit_log: { stays: "the audit log outlives what it is about" },
  messages: { stays: "what the app posted, marked as from a deleted app" },
  vault_uses: { stays: "who used an item, on the item's own page", names: "nothing" },
};

const { its, hears, answer } = eachWithInbox();
let a: WebhooksApp;
beforeEach(() => {
  ({ a } = its);
});

const rows = async <T>(query: SQL) => rowsOf<T>(await a.f.db.execute(query));
/** Every table of the server's, and those whose rows can't be there without an app's: by name, or by a foreign key. */
const everyTable = () =>
  rows<{ name: string; isApps: boolean }>(sql`
    with recursive its(oid) as (select 'workspace_apps'::regclass::oid
      union select k.conrelid from its join pg_constraint k on k.confrelid = its.oid and k.contype = 'f')
    select c.relname as name, (c.oid in (select oid from its) or c.relname like 'workspace\_app%') as "isApps"
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
    order by 1`);
/** The tables with a row that holds this text anywhere. */
async function tablesWith(text: string): Promise<string[]> {
  const found = await Promise.all(
    (await everyTable()).map(async ({ name }) => {
      const [some] = await rows(
        sql`select 1 from ${sql.identifier(name)} t where strpos(t::text, ${text}) > 0 limit 1`,
      );
      return some ? [name] : [];
    }),
  );
  return found.flat();
}

/** A row in a table that has none yet: its keys name rows there are, and in one that knows of apps its words are the app's id. */
async function fill(table: string) {
  type Column = { name: string; type: string; word: string | null; needed: boolean; of: string | null; ofColumn: string };
  const columns = await rows<Column>(sql`
    select a.attname as name, format_type(a.atttypid, null) as type,
      (select e.enumlabel from pg_enum e where e.enumtypid = a.atttypid order by e.enumsortorder limit 1) as word, a.attnotnull and not a.atthasdef and a.attidentity = '' as needed,
      k.confrelid::regclass::text as of, f.attname as "ofColumn"
    from pg_attribute a
      left join lateral (select * from pg_constraint k where k.conrelid = a.attrelid and k.contype = 'f'
        and a.attnum = any(k.conkey) order by k.confrelid::regclass::text = 'organizations' desc, cardinality(k.conkey) limit 1) k on true
      left join pg_attribute f on f.attrelid = k.confrelid and f.attnum = k.confkey[array_position(k.conkey, a.attnum)]
    where a.attrelid = ${table}::regclass and a.attnum > 0 and not a.attisdropped`);
  const what = TABLES[table];
  const words = what === undefined || (typeof what === "object" && what.names) ? "-" : a.app.id;
  const some: Record<string, SQL> = {
    ...{ text: sql`${words}`, uuid: sql`gen_random_uuid()`, jsonb: sql`'{}'::jsonb`, boolean: sql`false` },
    ...{ integer: sql`1`, bigint: sql`1`, date: sql`current_date`, "timestamp with time zone": sql`now()` },
    ...{ "text[]": sql`'{}'::text[]`, bytea: sql`''::bytea`, "double precision": sql`1` },
  };
  const values = columns.flatMap(({ name, type, word, needed, of, ofColumn }) => {
    const isKeyOfIts = of?.startsWith("workspace_app") && of !== table;
    // By no foreign key, a loose table names the app in one of these.
    const isItsId = ["app_id", "workspace_app_id", "connection_id"].includes(name) && !of;
    if (!needed && !isKeyOfIts && !isItsId && name !== "org_id") return [];
    const value = of
      ? sql`(select ${sql.identifier(ofColumn)} from ${sql.identifier(of)} limit 1)`
      : isItsId
        ? sql`${a.app.id}::uuid`
        : word !== null
          ? sql`${word}::${sql.raw(type)}`
          : some[type];
    if (!value) throw new Error(`a row of ${table} needs a ${type} in ${name}`);
    return [{ name: sql.identifier(name), value }];
  });
  const list = (parts: SQL[]) => sql.join(parts, sql`, `);
  await a.f.db.execute(
    sql`insert into ${sql.identifier(table)} (${list(values.map(({ name }) => sql`${name}`))}) values (${list(values.map(({ value }) => value))})`,
  );
}

/** What the workers do of a deletion: its job, what follows the marking, and their minute. */
async function work() {
  const { db, pubsub } = a.f;
  const jobs = {
    [APP_DELETE_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      runAppDeletion({ db, pubsub, appSandbox: a.appSandbox }, { id: String(payload.appId), orgId: String(orgId) }),
    [APP_CHANGED_JOB]: ({ payload, orgId }: { payload: Record<string, unknown>; orgId: string | null }) =>
      appChanged({ db, pubsub }, { id: String(payload.appId), orgId: String(orgId) }, { state: payload.state === true }),
  };
  await drainOutbox(db, jobs, { now: new Date(Date.now() + 1000) });
  await sweepStoredFiles({ db, blobs: a.deps.blobs });
}

describe("what goes and what stays", () => {
  test("nothing of the app is left in the database, the store, the outbox or among its roles", async () => {
    const { db } = a.f;
    // The app itself, which keeps, calls, sends and is called.
    await hears(
      its.meta.message("Hi" as never),
      its.meta.file("image", { type: "image/png", body: new Uint8Array([1, 2, 3]) }),
    );
    await answer("Hello");
    const tables = await everyTable();
    const unsaid = tables.filter(({ name, isApps }) => isApps && !(name in TABLES)).map(({ name }) => name);
    expect(unsaid, "say in this file what becomes of each when its app is deleted").toEqual([]);
    // Parents first, so that a row has what to belong to.
    for (let left = ["artifacts", "vault_items", ...Object.keys(TABLES)]; left.length > 0; ) {
      const waiting: string[] = [];
      for (const name of left) {
        const [some] = await rows(sql`select 1 from ${sql.identifier(name)} limit 1`);
        if (!some) await fill(name).catch((error) => waiting.push(`${name}: ${error.cause ?? error}`));
      }
      if (waiting.length === left.length) throw new Error(waiting.join("\n"));
      left = waiting.map((one) => one.split(":")[0] as string);
    }
    const databaseId = (await db.select().from(schema.workspaceAppDatabases))[0]?.id.replaceAll("-", "");
    const named = async () => ({
      ...(await rows<object>(sql`select
        (select count(*)::int from pg_roles where rolname = ${`app_${databaseId}`}) as roles,
        (select count(*)::int from pg_namespace where nspname = ${`app_${databaseId}`}) as schemas,
        (select count(*)::int from pg_proc where proname like ${`app_${databaseId}%`}) as functions`))[0],
    });
    expect(await named()).toEqual({ roles: 1, schemas: 1, functions: 2 });

    await deleteWorkspaceApp(a.deps as never, a.asking);
    await work();

    const stays = Object.entries(TABLES).flatMap(([name, what]) =>
      typeof what === "object" && !what.names ? [name] : [],
    );
    expect((await tablesWith(a.app.id)).filter((name) => !stays.includes(name))).toEqual([]);
    for (const [name, what] of Object.entries(TABLES))
      if (what === GOES && name.startsWith("workspace_app"))
        expect({ name, rows: await db.$count(sql`${sql.identifier(name)}` as never) }).toEqual({ name, rows: 0 });
    expect(await named()).toEqual({ roles: 0, schemas: 0, functions: 0 });
  }, 60_000);
});
