/** What of an app needs a person, across kinds (ADR 0405 §11): each kind says its own, and a row opens a page of its own. */
import { APP_NEEDS_SHOWN } from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, isNull, type schema, sql } from "@agenteschat/db";
import { changes } from "../account-changes/state";
import type { AppRef } from "../database";
import type { AppHaltedWhy } from "../executions/halted";
import { executions } from "../executions/state";
import { haltedSql, listeners } from "../listeners/state";
import { failingTakenBack, pausedMessages } from "../messages/halted";
import { whoseLost } from "../messages/state";
import { schedules } from "../schedules/state";
import { calls, webhooks } from "../webhooks/state";
import { type AppFailureShown, failureShown } from "./reader";

/** Executions of one function that Halted on one Step, or for one reason. `only`: the one it is, where it is one. */
export interface AppHaltedNeed {
  kind: "executions";
  function: string;
  why: AppHaltedWhy;
  step: string | null;
  count: number;
  since: Date;
  only: string | null;
}
/** A webhook with Halted calls, or that is paused for its calls kept failing. */
export interface AppWebhookNeed {
  kind: "webhook";
  webhook: string;
  halted: number;
  pausedAt: Date | null;
  since: Date;
}
/** A schedule the platform paused, for its firings kept failing. */
export interface AppScheduleNeed {
  kind: "schedule";
  schedule: string;
  since: Date;
}
/**
 * A place was taken back and the app's code never took that, so it may keep what it copied of it: it is told no more until
 * a person has it told again or another Version goes live. `need`: its name in the app. Null: what somebody lent it of what
 * they see, and whose is theirs alone to know.
 */
export interface AppTakenBackNeed {
  kind: "taken_back";
  need: string | null;
  since: Date;
  failure: AppFailureShown | null;
}
/** The app's code is told of no more messages, for it kept failing on them. `skipped`: all it was never told of. */
export interface AppMessagesNeed {
  kind: "messages";
  since: Date;
  skipped: number;
  failure: AppFailureShown | null;
}
/**
 * Keys of one Listener that Halted for their copies kept ending, or every key the app had running, `listener` null, for its
 * process kept being killed.
 */
export interface AppListenerNeed {
  kind: "listener";
  listener: string | null;
  why: schema.WorkspaceAppListenerHalt;
  count: number;
  since: Date;
  /** The one that has waited longest. */
  first: string;
}
/** What became of an account, and the app's code never took: its log-out may be among it. */
export interface AppAccountNeed {
  kind: "account";
  account: string;
  count: number;
  since: Date;
  failure: AppFailureShown | null;
}
export type AppNeed =
  | AppAccountNeed
  | AppHaltedNeed
  | AppWebhookNeed
  | AppScheduleNeed
  | AppListenerNeed
  | AppMessagesNeed
  | AppTakenBackNeed;

/** All there are are counted, however many are listed: the names of an app's Steps are its own, and may be many. */
interface Found {
  rows: AppNeed[];
  count: number;
}

async function haltedExecutions(db: Database, app: AppRef): Promise<Found> {
  const why = sql<AppHaltedWhy>`${executions.halt}->>'why'`;
  const step = sql<string | null>`${executions.halt}->>'op'`;
  const since = sql<Date>`min(${executions.haltedAt})`.mapWith(executions.haltedAt);
  const found = await db
    .select({
      ...{ function: executions.name, why, step, since },
      count: sql<number>`count(*)::int`,
      only: sql<string | null>`case when count(*) = 1 then min(${executions.id}::text) end`,
      groups: sql<number>`(count(*) over ())::int`,
    })
    .from(executions)
    .where(and(eq(executions.appId, app.id), eq(executions.state, "halted"), isNull(executions.endedAt)))
    .groupBy(executions.name, why, step)
    .orderBy(since, executions.name)
    .limit(APP_NEEDS_SHOWN);
  return {
    rows: found.map(({ groups: _, ...row }) => ({ kind: "executions", ...row })),
    count: found[0]?.groups ?? 0,
  };
}

async function stoppedWebhooks(db: Database, app: AppRef): Promise<Found> {
  const halted = db
    .select({
      webhookId: calls.webhookId,
      count: sql<number>`count(*)::int`.as("count"),
      since: sql<Date>`min(${calls.haltedAt})`.as("since"),
    })
    .from(calls)
    .where(and(eq(calls.appId, app.id), eq(calls.state, "halted")))
    .groupBy(calls.webhookId)
    .as("halted");
  const since = sql<Date>`least(${halted.since}, ${webhooks.pausedAt})`.mapWith(webhooks.pausedAt);
  const rows = await db
    .select({
      webhook: webhooks.name,
      halted: sql<number>`coalesce(${halted.count}, 0)`,
      pausedAt: webhooks.pausedAt,
      since,
    })
    .from(webhooks)
    .leftJoin(halted, eq(halted.webhookId, webhooks.id))
    .where(and(eq(webhooks.appId, app.id), sql`${since} is not null`))
    .orderBy(since, webhooks.name);
  return { rows: rows.map((row) => ({ kind: "webhook", ...row })), count: rows.length };
}

async function pausedSchedules(db: Database, app: AppRef): Promise<Found> {
  const since = sql<Date>`${schedules.pausedAt}`.mapWith(schedules.pausedAt);
  const rows = await db
    .select({ schedule: schedules.name, since })
    .from(schedules)
    .where(and(eq(schedules.appId, app.id), isNotNull(schedules.pausedAt), isNotNull(schedules.timing)))
    .orderBy(since, schedules.name);
  return { rows: rows.map((row) => ({ kind: "schedule", ...row })), count: rows.length };
}

async function messagesPaused(db: Database, app: AppRef, readsAll: boolean): Promise<Found> {
  const paused = await pausedMessages(db, app.id);
  if (!paused) return { rows: [], count: 0 };
  const { pausedAt: since, skipped, error } = paused;
  const failure = error && failureShown(error, readsAll);
  return { rows: [{ kind: "messages", since, skipped, failure }], count: 1 };
}

async function lostPlaces(db: Database, app: AppRef, readsAll: boolean): Promise<Found> {
  const spent = (await failingTakenBack(db, app)).filter(({ isSpent }) => isSpent);
  const rows = spent
    .map((one) => ({ ...one, need: whoseLost(one.need) === null ? one.need : null }))
    // However many people's, it is one thing to have told again.
    .filter(({ need }, at, all) => need !== null || all.findIndex((one) => one.need === null) === at);
  return {
    rows: rows.map(({ need, failedAt: since, error }) => ({
      ...{ kind: "taken_back", need, since },
      failure: error && failureShown(error, readsAll),
    })),
    count: rows.length,
  };
}

async function haltedListeners(db: Database, app: AppRef): Promise<Found> {
  const listener = sql<string | null>`case when ${listeners.haltedFor} = 'endings' then ${listeners.name} end`;
  const why = sql<AppListenerNeed["why"]>`${listeners.haltedFor}`;
  const since = sql<Date>`min(${listeners.haltedAt})`.mapWith(listeners.haltedAt);
  const first = sql<string>`(array_agg(${listeners.id} order by ${listeners.haltedAt}, ${listeners.id}))[1]`;
  const rows = await db
    .select({ listener, why, since, first, count: sql<number>`count(*)::int` })
    .from(listeners)
    .where(and(eq(listeners.appId, app.id), haltedSql))
    .groupBy(listener, why)
    .orderBy(since);
  return { rows: rows.map((row) => ({ kind: "listener", ...row })), count: rows.length };
}

async function untakenChanges(db: Database, app: AppRef, readsAll: boolean): Promise<Found> {
  const { account, haltedAt, error } = changes;
  const since = sql<Date>`min(${haltedAt})`.mapWith(haltedAt);
  const last = sql<
    typeof changes.$inferSelect.error
  >`(array_agg(${error} order by ${haltedAt} desc, ${changes.id} desc))[1]`;
  const rows = await db
    .select({ account, since, last, count: sql<number>`count(*)::int` })
    .from(changes)
    .where(and(eq(changes.appId, app.id), isNotNull(haltedAt)))
    .groupBy(account)
    .orderBy(since, account);
  return {
    rows: rows.map(({ last, ...row }) => ({ kind: "account", ...row, failure: last && failureShown(last, readsAll) })),
    count: rows.length,
  };
}

/** Every kind there is. A new one adds its row to `AppNeed`, and its words and its page to `packages/client`. */
const KINDS: ((db: Database, app: AppRef, readsAll: boolean) => Promise<Found>)[] = [
  haltedExecutions,
  haltedListeners,
  stoppedWebhooks,
  pausedSchedules,
  messagesPaused,
  untakenChanges,
  lostPlaces,
];

/** What has waited longest comes first. Of an Archived app nothing waits for anybody. */
export async function appNeeds(
  db: Database,
  app: AppRef & { archivedAt: Date | null },
  readsAll: boolean,
): Promise<Found> {
  if (app.archivedAt) return { rows: [], count: 0 };
  const found = await Promise.all(KINDS.map((kind) => kind(db, app, readsAll)));
  return {
    rows: found.flatMap(({ rows }) => rows).sort((a, b) => a.since.getTime() - b.since.getTime()),
    count: found.reduce((sum, { count }) => sum + count, 0),
  };
}
