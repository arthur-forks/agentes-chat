/**
 * What the operator reads of a workspace's Workspace apps (ADR 0414 §9): a number, an id, a time, a yes or no, or a word of
 * a list in the code. Never a name, a description, a host, a table, a tool or a Step, a Listener's key or a line of a log:
 * those are read through the reveal door alone (`operator-reveal.ts`), with a reason.
 */
import { APP_KILL_REASONS } from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNotNull, isNull, not, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { decodeCursor } from "./cursor";
import { listedOf, ms, olderThan, orgExists, type PageQuery, pageOf, UuidCursor } from "./operator-paging";
import type { StandingNotice } from "./standing";
import { type AppFailureCause, causeOf, NO_ANSWER } from "./workspace-apps/activity/reader";
import { APP_LISTENER_STATES, listenersOfApp } from "./workspace-apps/listeners/read";
import { APP_LISTENER_ENDS } from "./workspace-apps/listeners/state";
import { appLevelSql, isDraftSql } from "./workspace-apps/seen";
import type { AppSockets, SocketNumbers } from "./workspace-apps/sockets";
import { APP_SOCKET_REASONS } from "./workspace-apps/sockets/relay";
import { type AppPauseReason, type AppStateWord, actsSql, stateColumns, stateOf } from "./workspace-apps/standing";
import { countsOf, mostMemoryOf } from "./workspace-apps/usage/read";
import { type AppMeasure, dayAfter, dayOf } from "./workspace-apps/usage/store";
import { APP_WAYS, refusalOf } from "./workspace-apps/usage/words";
import { APP_CALL_HALTED_WHY, APP_CALL_REFUSED_WHY } from "./workspace-apps/webhooks/state";

const {
  workspaceApps,
  workspaceAppAccountReach,
  workspaceAppAudience,
  workspaceAppBoundPlaces,
  workspaceAppDatabases,
  workspaceAppExecutions,
  workspaceAppFiles,
  workspaceAppHosts,
  workspaceAppListenerEndings,
  workspaceAppListenerReach,
  workspaceAppNoticeOutsiders,
  workspaceAppStoredTotals,
  workspaceAppTools,
  workspaceAppVersions,
  workspaceAppWebhookCalls,
  workspaceAppWebhooks,
} = schema;

export const OPERATOR_APP_STATES = ["live", "paused", "archived"] as const satisfies readonly AppStateWord[];
/** How far back a read of one app counts what it used, today among the days, and how far it may be asked to. */
export const OPERATOR_APP_DAYS = 30;
export const OPERATOR_APP_DAYS_MAX = 400;

export interface OperatorApp {
  id: string;
  createdAt: Date;
  state: AppStateWord;
  /** Every reason it is Paused for, first the one its page says. */
  reasons: AppPauseReason[];
  /** The operator's own hold of it. */
  hold: { heldAt: Date; reason: string | null; notice: StandingNotice } | null;
  /** Nobody but its owner may use it. */
  draft: boolean;
  /** Null: whoever owned it is gone, and nobody took it on yet. */
  ownerUserId: string | null;
  /** The number of its live Version. */
  liveVersion: number | null;
  /** What it keeps: its database as it was last read, its files and its Versions' source. */
  bytes: { database: number; files: number; source: number };
}

const bytesOf = (what: SQL) => sql<number>`coalesce(${what}, 0)`.mapWith(Number);
const columns = () => ({
  id: workspaceApps.id,
  createdAt: ms(workspaceApps.createdAt),
  ...stateColumns(),
  heldAt: workspaceApps.operatorHoldAt,
  heldFor: workspaceApps.operatorHoldReason,
  heldNotice: workspaceApps.operatorHoldNotice,
  draft: isDraftSql,
  ownerUserId: workspaceApps.ownerUserId,
  liveVersion: workspaceAppVersions.number,
  database: bytesOf(sql`(select ${workspaceAppDatabases.bytes} from ${workspaceAppDatabases}
    where ${workspaceAppDatabases.appId} = ${workspaceApps.id})`),
  files: bytesOf(sql`(select ${workspaceAppStoredTotals.platformBytes} + ${workspaceAppStoredTotals.ownBytes}
    from ${workspaceAppStoredTotals} where ${workspaceAppStoredTotals.appId} = ${workspaceApps.id})`),
  source: bytesOf(sql`(select sum(${workspaceAppFiles.size}) from ${workspaceAppFiles}
    where ${workspaceAppFiles.appId} = ${workspaceApps.id})`),
});
const rowsWhere = (db: Database, which: SQL | undefined) =>
  db
    .select(columns())
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(which);
type Row = Awaited<ReturnType<typeof rowsWhere>>[number];

function appOf(row: Row): OperatorApp {
  const { state, reasons } = stateOf(row);
  const { id, createdAt, draft, ownerUserId, liveVersion, heldAt, heldFor: reason, heldNotice } = row;
  return {
    ...{ id, createdAt, state, reasons, draft, ownerUserId, liveVersion },
    hold: heldAt && { heldAt, reason, notice: heldNotice ?? "silent" },
    bytes: { database: row.database, files: row.files, source: row.source },
  };
}

const IS_IN: Record<AppStateWord, () => SQL | undefined> = {
  archived: () => isNotNull(workspaceApps.archivedAt),
  live: () => actsSql(),
  paused: () => and(isNull(workspaceApps.archivedAt), not(actsSql())),
};

/** A workspace's apps, the newest first, in keyset pages. Null: no such workspace. */
export async function listOperatorApps(db: Database, orgId: string, query: PageQuery & { state?: AppStateWord }) {
  const after = query.cursor ? decodeCursor(query.cursor, UuidCursor) : null;
  if (!(await orgExists(db, orgId))) return null;
  const at = ms(workspaceApps.createdAt);
  const rows = await rowsWhere(
    db,
    and(eq(workspaceApps.orgId, orgId), query.state && IS_IN[query.state](), olderThan(at, workspaceApps.id, after)),
  )
    .orderBy(desc(at), desc(workspaceApps.id))
    .limit(query.limit + 1);
  const page = pageOf(rows, query.limit, (row) => [row.createdAt, row.id]);
  return { apps: page.items.map(appOf), next: page.next };
}

/** A count beside a word of a list. */
export interface OperatorCount<W extends string = string> {
  word: W;
  count: number;
}
/** What is counted under a word that isn't on its list is counted, and the word left out. */
const UNLISTED = "other";
function counted<W extends string>(
  list: readonly W[],
  rows: readonly { word: unknown; count: number | string }[],
): OperatorCount<W | typeof UNLISTED>[] {
  const counts = new Map<W | typeof UNLISTED, number>();
  for (const { word, count } of rows) {
    const known = listedOf(list, word) ?? UNLISTED;
    counts.set(known, (counts.get(known) ?? 0) + Number(count));
  }
  return [...counts]
    .filter(([, count]) => count > 0)
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : 1));
}

export const OPERATOR_APP_REACH = [
  "audience",
  "notify",
  "tool",
  "account",
  "host",
  "web",
  "place",
  "webhook",
  "listener",
] as const;
export const OPERATOR_EXECUTION_STATES = ["running", "sleeping", "waiting", "halted", "done", "cancelled"] as const;
export const OPERATOR_HALT_WHY = [
  "step_failed",
  "another_path",
  "body_failed",
  "too_many_steps",
  "too_old",
  "restored",
  "files_lost",
] as const satisfies readonly schema.WorkspaceAppExecutionHalt["why"][];
export const OPERATOR_WEBHOOK_CALL_STATES = [
  "kept",
  "handled",
  "halted",
  "discarded",
  "answering",
  "answered",
  "unanswered",
  "refused",
  "repeat",
] as const satisfies readonly schema.WorkspaceAppWebhookCallState[];
export const OPERATOR_WEBHOOK_CALL_WHY = [...APP_CALL_REFUSED_WHY, ...APP_CALL_HALTED_WHY] as const;
/** Of a socket's closing: the server's own word, or whose it was. */
export const OPERATOR_SOCKET_CLOSINGS = ["by_app", "by_service", ...APP_SOCKET_REASONS] as const;

/** How many of each kind of thing a person approved the app to reach, or to be reached by. */
async function reachOf(
  db: Database,
  appId: string,
): Promise<OperatorCount<(typeof OPERATOR_APP_REACH)[number] | typeof UNLISTED>[]> {
  const rows = rowsOf<{ word: string; count: number }>(
    await db.execute(sql`
      select 'audience' as word, count(*)::int as count from ${workspaceAppAudience}
        where ${workspaceAppAudience.appId} = ${appId}
      union all select 'notify', count(*)::int from ${workspaceAppNoticeOutsiders}
        where ${workspaceAppNoticeOutsiders.appId} = ${appId}
      union all select 'tool', count(*)::int from ${workspaceAppTools} where ${workspaceAppTools.appId} = ${appId}
      union all select 'account', count(*)::int from ${workspaceAppAccountReach}
        where ${workspaceAppAccountReach.appId} = ${appId}
      union all select case when ${workspaceAppHosts.host} = '*' then 'web' else 'host' end, count(*)::int
        from ${workspaceAppHosts} where ${workspaceAppHosts.appId} = ${appId} group by 1
      union all select 'place', count(*)::int from ${workspaceAppBoundPlaces}
        where ${workspaceAppBoundPlaces.appId} = ${appId}
      union all select 'webhook', count(*)::int from ${workspaceAppWebhooks}
        where ${workspaceAppWebhooks.appId} = ${appId} and ${workspaceAppWebhooks.approvedAt} is not null
      union all select 'listener', count(*)::int from ${workspaceAppListenerReach}
        where ${workspaceAppListenerReach.appId} = ${appId}`),
  );
  return counted(OPERATOR_APP_REACH, rows);
}

/** The Halted ones by why, and by what they failed with: the platform's word for it, never what the app's code said. */
async function haltsOf(db: Database, appId: string) {
  const { halt } = workspaceAppExecutions;
  const said = (key: string) => sql<string | null>`${halt}->'error'->>${sql.raw(`'${key}'`)}`;
  const rows = await db
    .select({
      why: sql<string>`${halt}->>'why'`,
      code: said("code"),
      reason: said("reason"),
      // Asked of the database, so that no word of the app's leaves it: how a `fetch` with no answer reads.
      away: sql<boolean>`coalesce(${said("message")} ~ ${NO_ANSWER.source}, false)`,
      count: sql<number>`count(*)::int`,
    })
    .from(workspaceAppExecutions)
    .where(and(eq(workspaceAppExecutions.appId, appId), eq(workspaceAppExecutions.state, "halted")))
    .groupBy(sql`1`, sql`2`, sql`3`, sql`4`);
  const byBoth = new Map<
    string,
    { why: (typeof OPERATOR_HALT_WHY)[number]; error: AppFailureCause | null; count: number }
  >();
  for (const { code, reason, away, count, ...row } of rows) {
    const why = listedOf(OPERATOR_HALT_WHY, row.why);
    if (!why) continue;
    const message = away ? "TypeError: fetch failed" : undefined;
    const error = code === null ? null : causeOf({ code, reason: reason ?? undefined, message });
    const name = `${why} ${error}`;
    byBoth.set(name, { why, error, count: count + (byBoth.get(name)?.count ?? 0) });
  }
  return [...byBoth.values()].sort((a, b) => b.count - a.count || (a.why < b.why ? -1 : 1));
}

const refusalsOf = (rows: readonly { word: string; count: number }[]) =>
  rows.flatMap(({ word, count }) => {
    const known = refusalOf(word);
    return known ? { word: known.code, limit: known.limit, count } : [];
  });

/** People it is open to now, its owner among them. */
const audienceOf = async (db: Database, appId: string) => {
  const [row] = rowsOf<{ people: number }>(
    await db.execute(sql`
      select count(*)::int as people from workspace_apps
      join organization_members m on m.org_id = workspace_apps.org_id
      join users u on u.id = m.user_id and u.blocked_at is null and u.deletion_due_at is null
      where workspace_apps.id = ${appId} and (${appLevelSql(sql`m.user_id`)}) is not null`),
  );
  return row?.people ?? 0;
};

/** One app whole, with what it used in the last `days` UTC days, today among them. Null: the workspace has no such app. */
export async function getOperatorApp(
  db: Database,
  orgId: string,
  appId: string,
  { days = OPERATOR_APP_DAYS, now = new Date() }: { days?: number; now?: Date } = {},
) {
  const [row] = await rowsWhere(db, and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.id, appId)));
  if (!row) return null;
  const to = dayOf(now);
  const span = { orgId, appId, from: dayAfter(to, 1 - days), to };
  const { state: executionState, appId: executionApp } = workspaceAppExecutions;
  const { state: callState, why: callWhy, times, appId: callApp } = workspaceAppWebhookCalls;
  const { reason: endReason, appId: endApp } = workspaceAppListenerEndings;
  const people = sql<number>`count(*)::int`;
  const [audience, reach, executions, halts, calls, keys, endings, used, memoryBytes] = await Promise.all([
    audienceOf(db, appId),
    reachOf(db, appId),
    db
      .select({ word: executionState, count: people })
      .from(workspaceAppExecutions)
      .where(eq(executionApp, appId))
      .groupBy(executionState),
    haltsOf(db, appId),
    db
      .select({ state: callState, why: callWhy, count: sql<number>`sum(${times})::int` })
      .from(workspaceAppWebhookCalls)
      .where(eq(callApp, appId))
      .groupBy(callState, callWhy),
    listenersOfApp(db, appId, { app: stateOf(row), readsAll: false }),
    db
      .select({ word: endReason, count: people })
      .from(workspaceAppListenerEndings)
      .where(eq(endApp, appId))
      .groupBy(endReason),
    countsOf(db, span),
    mostMemoryOf(db, span),
  ]);
  const of = (measure: AppMeasure) =>
    used.flatMap(({ total, ...one }) => (one.measure === measure ? { word: one.word, count: total } : []));
  const sum = (measure: AppMeasure) => of(measure).reduce((all, { count }) => all + count, 0);
  return {
    ...appOf(row),
    audience,
    reach,
    executions: { states: counted(OPERATOR_EXECUTION_STATES, executions), halts },
    webhookCalls: {
      states: counted(
        OPERATOR_WEBHOOK_CALL_STATES,
        calls.map(({ state: word, count }) => ({ word, count })),
      ),
      reasons: counted(
        OPERATOR_WEBHOOK_CALL_WHY,
        calls.flatMap(({ state, why: word, count }) =>
          state === "refused" || state === "halted" ? { word, count } : [],
        ),
      ),
    },
    listeners: {
      states: counted(
        APP_LISTENER_STATES,
        keys.map(({ state: word }) => ({ word, count: 1 })),
      ),
      endings: counted(APP_LISTENER_ENDS, endings),
    },
    used: {
      days,
      computingSeconds: Math.round(sum("cpu_ms") / 100) / 10,
      memoryBytes,
      starts: sum("starts"),
      builds: sum("builds"),
      executions: sum("executions"),
      outsideCalls: sum("outside"),
      calls: counted(APP_WAYS, of("calls")),
      kills: counted(APP_KILL_REASONS, of("kills")),
      refusals: refusalsOf(of("refusals")),
    },
  };
}

const socketsOf = ({ open, ending, held, closed }: SocketNumbers) => ({
  open,
  ending,
  heldBytes: held,
  closed: counted(
    OPERATOR_SOCKET_CLOSINGS,
    Object.entries(closed).map(([word, count]) => ({ word, count })),
  ),
});
const NO_SOCKETS: SocketNumbers = { open: 0, ending: 0, held: 0, closed: {} };

type Sockets = Pick<AppSockets, "numbers" | "orgs"> | null;
/**
 * The sockets that apps hold to outside services through this one server process, and how the ones that closed since it
 * started did: of them all, with each workspace that has any. Null: apps are off, and there is none.
 */
export const operatorSockets = (sockets: Sockets) => ({
  ...socketsOf(sockets?.numbers() ?? NO_SOCKETS),
  orgs: (sockets?.orgs() ?? []).sort().map((orgId) => ({ orgId, ...socketsOf(sockets?.numbers(orgId) ?? NO_SOCKETS) })),
});
/** One workspace's. Null: no such workspace. */
export const operatorOrgSockets = async (db: Database, sockets: Sockets, orgId: string) =>
  (await orgExists(db, orgId)) ? socketsOf(sockets?.numbers(orgId) ?? NO_SOCKETS) : null;
