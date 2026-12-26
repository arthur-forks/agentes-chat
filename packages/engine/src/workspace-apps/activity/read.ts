/**
 * An app's activity as whoever looks after the app reads it (ADR 0405 §11): its executions by state, what needs a person,
 * and the list of them, of one app or of all.
 */
import { APP_EXECUTIONS_COUNTED, APP_EXECUTIONS_SEARCHED, APP_EXECUTIONS_SHOWN } from "@agenteschat/adapters";
import { and, type Database, desc, eq, inArray, lt, schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { escapeLike } from "../../notifications";
import { can, requireActiveMembership } from "../../organizations";
import { areAppsOn } from "../../tools/scopes";
import type { AppRef } from "../database";
import { awayApps } from "../executions/away";
import { onlyCancels, versionsToGoOnWith } from "../executions/decide";
import { type AppHaltedOn, type AppHaltedWhy, haltedOn } from "../executions/halted";
import { type Execution, executions, liveVersion, workspaceApps } from "../executions/state";
import { type AppListenerLine, listenersOfApp } from "../listeners/read";
import type { Asking } from "../requests";
import type { SaidDeps } from "../said";
import { type AppScheduleLine, schedulesOfApp } from "../schedules/read";
import { appLevelSql, isThereSql } from "../seen";
import { stateColumns, stateOf } from "../standing";
import { testsOf } from "../tests/end";
import { calls as webhookCalls, webhooks } from "../webhooks/state";
import { type AppNeed, appNeeds } from "./needs";
import { activityReader, notManager, testReader } from "./reader";

const { workspaceAppVersions: versions } = schema;

export interface AppActivityDeps extends SaidDeps {
  db: Database;
}

export const APP_EXECUTION_STATES = [
  "running",
  "sleeping",
  "waiting",
  "halted",
  "done",
  "cancelled",
] as const satisfies readonly Execution["state"][];
export type AppExecutionState = (typeof APP_EXECUTION_STATES)[number];

/** An execution as a list has it. */
export interface AppExecutionLine {
  id: string;
  /** The Durable function. */
  function: string;
  /** What the app's code calls it. Null: nothing, or it is for the reader to be let in first. */
  title: string | null;
  state: AppExecutionState;
  /** The Version it is on. */
  version: number;
  halted: { why: AppHaltedWhy; step: string | null } | null;
  startedAt: Date;
  endedAt: Date | null;
}
const LINE = {
  id: executions.id,
  appId: executions.appId,
  function: executions.name,
  title: executions.title,
  state: executions.state,
  version: versions.number,
  halt: executions.halt,
  startedAt: executions.createdAt,
  endedAt: executions.endedAt,
};
type LineRow = Pick<Execution, "id" | "title" | "state" | "halt" | "endedAt"> & {
  function: string;
  version: number;
  startedAt: Date;
};
/** Executions as their lines have them, each with the number of its Version. */
const lines = (db: Database) =>
  db.select(LINE).from(executions).innerJoin(versions, eq(versions.id, executions.versionId));
export const lineOf = (row: LineRow, readsAll: boolean): AppExecutionLine => {
  const { id, state, version, halt, title, startedAt, endedAt } = row;
  return {
    ...{ id, state, version, startedAt, endedAt, function: row.function },
    title: readsAll ? title : null,
    halted: state === "halted" && halt ? { why: halt.why, step: halt.op ?? null } : null,
  };
};

/** One webhook of the app, as its section lists it. */
export interface AppWebhookLine {
  webhook: string;
  /** Null: the approval was taken back. */
  approvedAt: Date | null;
  pausedAt: Date | null;
  lastCallAt: Date | null;
}

export interface AppActivity {
  app: { id: string; handle: string; name: string };
  /** False: the reader isn't in the app's audience, and reads the facts alone. */
  readsAll: boolean;
  /** Executions by state, each up to `APP_EXECUTIONS_COUNTED` and one more where there are more. */
  counts: Record<AppExecutionState, number>;
  /** `count`: all there are, where `rows` leaves some out. */
  needs: { rows: AppNeed[]; count: number };
  /** Executions wait for the computer of its browsers, which is off (ADR 0411 §12): how many, and since when. */
  away: { computer: string; count: number; since: Date } | null;
  newest: AppExecutionLine[];
  webhooks: AppWebhookLine[];
  schedules: AppScheduleLine[];
  listeners: AppListenerLine[];
}

/** Executions the Activity tab shows before the way to all of them. */
const FIRST = 5;

/** The Activity tab of an app's manage page. */
export async function appActivity({ db }: AppActivityDeps, asking: Asking): Promise<AppActivity> {
  const { app, readsAll } = await activityReader(db, asking);
  const its = eq(executions.appId, app.id);
  const [counts, needs, [away], newest, hooks, schedules, listeners] = await Promise.all([
    Promise.all(
      APP_EXECUTION_STATES.map(async (state) => {
        const some = db
          .select({ id: executions.id })
          .from(executions)
          .where(and(its, eq(executions.state, state)))
          .limit(APP_EXECUTIONS_COUNTED + 1)
          .as("some");
        return [state, await db.$count(some)] as const;
      }),
    ),
    appNeeds(db, app, readsAll),
    awayApps(db, app),
    lines(db).where(its).orderBy(desc(executions.id)).limit(FIRST),
    db
      .select({
        webhook: webhooks.name,
        approvedAt: webhooks.approvedAt,
        pausedAt: webhooks.pausedAt,
        lastCallAt: sql<Date | null>`(select c.received_at from ${webhookCalls} c
          where c.webhook_id = workspace_app_webhooks.id order by c.id desc limit 1)`.mapWith(webhookCalls.receivedAt),
      })
      .from(webhooks)
      .where(eq(webhooks.appId, app.id))
      .orderBy(webhooks.name),
    schedulesOfApp(db, app.id, new Date()),
    db
      .select(stateColumns())
      .from(workspaceApps)
      .where(eq(workspaceApps.id, app.id))
      .then(([row]) => (row ? listenersOfApp(db, app.id, { app: stateOf(row), readsAll }) : [])),
  ]);
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    readsAll,
    counts: Object.fromEntries(counts) as AppActivity["counts"],
    needs,
    away: away ? { computer: away.computer.name, count: away.count, since: away.since } : null,
    newest: newest.map((row) => lineOf(row, readsAll)),
    webhooks: hooks,
    schedules,
    listeners,
  };
}

export interface AppExecutionsAsked {
  state?: AppExecutionState;
  /** Part of a title. */
  title?: string;
  /** With one app only: what Halted together. */
  on?: AppHaltedOn;
  /** With one app only: those of the tests of its Versions, or of the test of that one, and none of the app's own. */
  tests?: "all" | number;
  /** The last one of the page before. */
  before?: string;
}
export interface AppExecutionsPage {
  executions: (AppExecutionLine & { app: { id: string; handle: string; name: string } })[];
  /** The `before` of the next page. A search may answer none and still have more to look through. */
  next: string | null;
  /** Whether the reader reads every one's title. */
  readsAll: boolean;
  /** Asked for with `on`: all that Halted together, however many of them this page lists. */
  together: AppHaltedTogether | null;
}
/** What Halted together: how many it is, and what may be decided on them at once. */
export interface AppHaltedTogether {
  count: number;
  cancel: boolean;
  /** `same`: some can go on with the Version they are on. `current`: the live one's number, where some are on another. */
  retry: { same: boolean; current: number | null };
}
async function haltedTogether(
  db: Database,
  app: AppRef & { archivedAt: Date | null },
  on: AppHaltedOn,
): Promise<AppHaltedTogether> {
  const { versionId } = executions;
  const by = await db
    .select({ versionId, count: sql<number>`count(*)::int` })
    .from(executions)
    .where(haltedOn(app, on))
    .groupBy(versionId);
  const count = by.reduce((sum, { count }) => sum + count, 0);
  const cancel = count > 0 && !app.archivedAt;
  if (!cancel || onlyCancels({ halt: { why: on.why } }))
    return { count, cancel, retry: { same: false, current: null } };
  const some = async (to: "current" | undefined) => {
    const versionFor = await versionsToGoOnWith(db, app, to);
    for (const { versionId } of by) {
      const id = await versionFor({ versionId, name: on.name, movedFromId: null });
      if (id && (to === undefined || id !== versionId)) return true;
    }
    return false;
  };
  const [same, moves, live] = await Promise.all([some(undefined), some("current"), liveVersion(db, app)]);
  return { count, cancel, retry: { same, current: moves ? (live?.number ?? null) : null } };
}

/**
 * The newest first: of one app for whoever looks after it, and of every app of the workspace for whoever manages its apps.
 * A title is looked for among the ones the reader reads.
 */
export async function appExecutions(
  { db }: AppActivityDeps,
  { orgId, userId, app: which }: Omit<Asking, "app"> & { app?: string },
  { state, title, on, tests, before }: AppExecutionsAsked,
): Promise<AppExecutionsPage> {
  /** By what their executions hang on: `id`, or in a test the test's own row, named as its app is. */
  let apps: { id: string; handle: string; name: string; readsAll: boolean; of?: string }[];
  let together: AppHaltedTogether | null = null;
  if (which !== undefined && tests !== undefined) {
    const { app, readsAll } = await (tests === "all" ? activityReader : testReader)(db, { orgId, userId, app: which });
    const its = await db
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .innerJoin(versions, eq(versions.id, workspaceApps.liveVersionId))
      .where(and(testsOf(app.id), tests === "all" ? undefined : eq(versions.number, tests)));
    apps = its.map(({ id }) => ({ id, handle: app.handle, name: app.name, readsAll, of: app.id }));
  } else if (which !== undefined) {
    const { app, readsAll } = await activityReader(db, { orgId, userId, app: which });
    apps = [{ id: app.id, handle: app.handle, name: app.name, readsAll }];
    if (on) together = await haltedTogether(db, app, on);
  } else {
    if (!can(await requireActiveMembership(db, userId, orgId), "manage_apps")) throw notManager();
    const { id, handle, name } = workspaceApps;
    apps = areAppsOn()
      ? await db
          .select({ id, handle, name, readsAll: sql<boolean>`(${appLevelSql(userId)}) is not null` })
          .from(workspaceApps)
          .where(and(eq(workspaceApps.orgId, orgId), isThereSql))
      : [];
  }
  const only = which === undefined || tests !== undefined ? undefined : apps[0];
  const all = and(
    eq(executions.orgId, orgId),
    // Of no test but where they are asked for, nor of an app that is going.
    inArray(
      executions.appId,
      apps.map(({ id }) => id),
    ),
    state && eq(executions.state, state),
    on && only && haltedOn({ id: only.id, orgId }, on),
    before && UUID.test(before) ? lt(executions.id, before) : undefined,
  );
  const said = title?.trim();
  let rows: (LineRow & { appId: string })[];
  let next: string | null = null;
  if (!said)
    rows = await lines(db)
      .where(all)
      .orderBy(desc(executions.id))
      .limit(APP_EXECUTIONS_SHOWN + 1);
  else {
    const read = apps.filter(({ readsAll }) => readsAll).map(({ id }) => id);
    if (read.length === 0) rows = [];
    else {
      const looked = db
        .select({ id: executions.id, title: executions.title, appId: executions.appId })
        .from(executions)
        .where(all)
        .orderBy(desc(executions.id))
        .limit(APP_EXECUTIONS_SEARCHED)
        .as("looked");
      const found = await db
        .select({ id: looked.id })
        .from(looked)
        .where(and(inArray(looked.appId, read), sql`${looked.title} ilike ${`%${escapeLike(said)}%`}`))
        .orderBy(desc(looked.id))
        .limit(APP_EXECUTIONS_SHOWN + 1);
      rows =
        found.length === 0
          ? []
          : await lines(db)
              .where(
                inArray(
                  executions.id,
                  found.map(({ id }) => id),
                ),
              )
              .orderBy(desc(executions.id));
      if (rows.length <= APP_EXECUTIONS_SHOWN) {
        const [last] = await db
          .select({ id: executions.id })
          .from(executions)
          .where(all)
          .orderBy(desc(executions.id))
          .offset(APP_EXECUTIONS_SEARCHED - 1)
          .limit(1);
        next = last?.id ?? null;
      }
    }
  }
  const page = rows.slice(0, APP_EXECUTIONS_SHOWN);
  if (rows.length > page.length) next = page.at(-1)?.id ?? null;
  const of = new Map(
    apps.map(({ id, of = id, handle, name, readsAll }) => [id, { app: { id: of, handle, name }, readsAll }]),
  );
  return {
    executions: page.flatMap(({ appId, ...row }) => {
      const its = of.get(appId);
      return its ? [{ ...lineOf(row, its.readsAll), app: its.app }] : [];
    }),
    next,
    readsAll: apps.every(({ readsAll }) => readsAll),
    together,
  };
}
