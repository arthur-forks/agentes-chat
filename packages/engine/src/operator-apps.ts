/**
 * What the operator reads of a workspace's Workspace apps (ADR 0414 §9): a number, an id, a time, a yes or no, or a word of
 * a list in the code. Never a name, a description, a host, a table, a tool or a Step, a Listener's key or a line of a log:
 * those are read through the reveal door alone (`operator-reveal.ts`), with a reason.
 */
import { APP_KILL_REASONS } from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNotNull, isNull, not, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { decodeCursor } from "./cursor";
import { listedOf, ms, olderThan, orgExists, type PageQuery, pageOf, UuidCursor } from "./operator-paging";
import { APP_SKILL_FILE } from "./operator-reveal-apps";
import type { StandingNotice } from "./standing";
import { APP_EXECUTION_STATES, type AppExecutionState } from "./workspace-apps/activity/read";
import { type AppFailureCause, causeOf, NO_ANSWER } from "./workspace-apps/activity/reader";
import { APP_HALTED_WHY, type AppHaltedWhy } from "./workspace-apps/executions/halted";
import { APP_LISTENER_STATES, listenersOfApp } from "./workspace-apps/listeners/read";
import { APP_LISTENER_ENDS } from "./workspace-apps/listeners/state";
import { appLevelSql, isAppOfOrg, isDraftSql, isThereSql } from "./workspace-apps/seen";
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
  workspaceAppAgents,
  workspaceAppBoundPeople,
  workspaceAppBrowsers,
  workspaceAppMakesReach,
  workspaceAppViewReach,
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
  /** How many Versions it had: the newest one's number. */
  versions: number;
  /** What it keeps: its database as it was last read, its files and its Versions' source. */
  bytes: { database: number; files: number; source: number };
}

const bytesOf = (what: SQL) => sql<number>`coalesce(${what}, 0)`.mapWith(Number);
const withTests = sql`(select t.id from workspace_apps t where t.id = ${workspaceApps.id} or t.test_of = ${workspaceApps.id})`;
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
  versions: sql<number>`(select coalesce(max(v.number), 0) from workspace_app_versions v
    where v.app_id = ${workspaceApps.id})`.mapWith(Number),
  // With what its tests keep, as its workspace's room counts it (ADR 0404 §8).
  database: bytesOf(sql`(select sum(${workspaceAppDatabases.bytes}) from ${workspaceAppDatabases}
    where ${workspaceAppDatabases.appId} in ${withTests})`),
  files: bytesOf(sql`(select sum(${workspaceAppStoredTotals.platformBytes} + ${workspaceAppStoredTotals.ownBytes})
    from ${workspaceAppStoredTotals} where ${workspaceAppStoredTotals.appId} in ${withTests})`),
  source: bytesOf(sql`(select sum(${workspaceAppFiles.size}) from ${workspaceAppFiles}
    where ${workspaceAppFiles.appId} = ${workspaceApps.id})`),
});
const rowsWhere = (db: Database, which: SQL | undefined) =>
  db
    .select(columns())
    .from(workspaceApps)
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(and(isThereSql, which));
type Row = Awaited<ReturnType<typeof rowsWhere>>[number];

function appOf(row: Row): OperatorApp {
  const { state, reasons } = stateOf(row);
  const { id, createdAt, draft, ownerUserId, liveVersion, versions, heldAt, heldFor: reason, heldNotice } = row;
  return {
    ...{ id, createdAt, state, reasons, draft, ownerUserId, liveVersion, versions },
    hold: heldAt && { heldAt, reason, notice: heldNotice ?? "silent" },
    bytes: { database: row.database, files: row.files, source: row.source },
  };
}

const IS_IN: Record<AppStateWord, () => SQL | undefined> = {
  archived: () => isNotNull(workspaceApps.archivedAt),
  live: () => actsSql(),
  paused: () => and(isNull(workspaceApps.archivedAt), not(actsSql())),
};

/** How many tools and App skills the live Version has, or the newest where none is live: what the reveal door numbers. */
async function offeredBy(db: Database, appId: string) {
  const [row] = rowsOf<{ tools: number; skills: number }>(
    await db.execute(sql`
      select case when jsonb_typeof(v.declaration->'tools') = 'array'
          then jsonb_array_length(v.declaration->'tools') else 0 end as tools,
        (select count(*)::int from workspace_app_version_files f
          where f.version_id = v.id and f.role = 'source' and f.path ~ ${APP_SKILL_FILE}) as skills
      from workspace_app_versions v join workspace_apps a on a.id = v.app_id
      where a.id = ${appId} and (a.live_version_id is null or v.id = a.live_version_id)
      order by v.number desc limit 1`),
  );
  return { tools: Number(row?.tools ?? 0), skills: Number(row?.skills ?? 0) };
}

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
  "view",
  "agent",
  "browser",
  "person",
  "makes",
] as const;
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
        where ${workspaceAppListenerReach.appId} = ${appId}
      union all select 'agent', count(*)::int from ${workspaceAppAgents} where ${workspaceAppAgents.appId} = ${appId}
      union all select 'browser', count(*)::int from ${workspaceAppBrowsers}
        where ${workspaceAppBrowsers.appId} = ${appId}
      union all select 'person', count(*)::int from ${workspaceAppBoundPeople}
        where ${workspaceAppBoundPeople.appId} = ${appId}
      union all select 'view', count(*)::int from ${workspaceAppViewReach} where ${workspaceAppViewReach.appId} = ${appId}
      union all select 'makes', count(*)::int from ${workspaceAppMakesReach} where ${workspaceAppMakesReach.appId} = ${appId}`),
  );
  return counted(OPERATOR_APP_REACH, rows);
}

/** The Halted ones by why, and by what they failed with: the platform's word for it, never what the app's code said. */
async function haltsOf(db: Database, appId: string) {
  const { halt } = workspaceAppExecutions;
  const rows = await db
    .select({
      why: sql<string>`${halt}->>'why'`,
      ...failureColumns(sql`${halt}->'error'`),
      count: sql<number>`count(*)::int`,
    })
    .from(workspaceAppExecutions)
    .where(and(eq(workspaceAppExecutions.appId, appId), eq(workspaceAppExecutions.state, "halted")))
    .groupBy(sql`1`, sql`2`, sql`3`, sql`4`);
  const byBoth = new Map<string, { why: AppHaltedWhy; error: AppFailureCause | null; count: number }>();
  for (const { code, reason, away, count, ...row } of rows) {
    const why = listedOf(APP_HALTED_WHY, row.why);
    if (!why) continue;
    const error = failureOf({ code, reason, away });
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
  const [audience, reach, executions, halts, calls, keys, endings, used, memoryBytes, offered] = await Promise.all([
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
    offeredBy(db, appId),
  ]);
  const of = (measure: AppMeasure) =>
    used.flatMap(({ total, ...one }) => (one.measure === measure ? { word: one.word, count: total } : []));
  const sum = (measure: AppMeasure) => of(measure).reduce((all, { count }) => all + count, 0);
  return {
    ...appOf(row),
    ...offered,
    audience,
    reach,
    executions: { states: counted(APP_EXECUTION_STATES, executions), halts },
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
      assignments: sum("assignments"),
      visits: sum("visits"),
      browserSeconds: Math.round(sum("browser_ms") / 1000),
      outsideCalls: sum("outside"),
      calls: counted(APP_WAYS, of("calls")),
      kills: counted(APP_KILL_REASONS, of("kills")),
      refusals: refusalsOf(of("refusals")),
    },
  };
}

/** The kind of failure in what an error holds, asked of the database so that no word of the app's leaves it. */
const failureColumns = (error: SQL) => ({
  code: sql<string | null>`${error}->>'code'`,
  reason: sql<string | null>`${error}->>'reason'`,
  away: sql<boolean>`coalesce(${error}->>'message' ~ ${NO_ANSWER.source}, false)`,
});
interface FailureRow {
  code: string | null;
  reason: string | null;
  /** How a `fetch` that nothing came back to reads. */
  away: boolean;
}
const failureOf = ({ code, reason, away }: FailureRow): AppFailureCause | null =>
  code === null
    ? null
    : causeOf({ code, reason: reason ?? undefined, message: away ? "TypeError: fetch failed" : undefined });

/** The Steps that failed of one execution that a page lists, at the most. */
const FAILED_STEPS = 20;

/** An app's Durable executions, the newest first: what a fault is proved by and which of its records to ask for. */
export async function operatorAppExecutions(
  db: Database,
  orgId: string,
  appId: string,
  query: PageQuery & { state?: AppExecutionState },
) {
  const after = query.cursor ? decodeCursor(query.cursor, UuidCursor) : null;
  if (!(await isAppOfOrg(db, orgId, appId))) return null;
  const ex = workspaceAppExecutions;
  const at = ms(ex.createdAt);
  const rows = await db
    .select({
      ...{ id: ex.id, createdAt: at, endedAt: ex.endedAt, haltedAt: ex.haltedAt, state: ex.state },
      ...{ webhookCallId: ex.webhookCallId, version: workspaceAppVersions.number },
      why: sql<string | null>`${ex.halt}->>'why'`,
      ...failureColumns(sql`${ex.halt}->'error'`),
      logLines: sql<number>`(select coalesce(sum(jsonb_array_length(l.lines)), 0)
        from workspace_app_execution_logs l where l.execution_id = ${ex.id})`.mapWith(Number),
    })
    .from(ex)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, ex.versionId))
    .where(and(eq(ex.appId, appId), query.state && eq(ex.state, query.state), olderThan(at, ex.id, after)))
    .orderBy(desc(at), desc(ex.id))
    .limit(query.limit + 1);
  const page = pageOf(rows, query.limit, (row) => [row.createdAt, row.id]);
  const ids = page.items.map(({ id }) => id);
  const failed =
    ids.length === 0
      ? []
      : rowsOf<FailureRow & { execution_id: string; seq: number }>(
          await db.execute(sql`
            select execution_id, seq, error->>'code' as code, error->>'reason' as reason,
              coalesce(error->>'message' ~ ${NO_ANSWER.source}, false) as away
            from (select execution_id, state, error,
                (row_number() over (partition by execution_id order by id) - 1)::int as seq
              from workspace_app_execution_steps where execution_id in ${ids}) s
            where state = 'failed' order by execution_id, seq`),
        );
  return {
    executions: page.items.map(({ code, reason, away, why, state, ...row }) => ({
      ...row,
      state: listedOf(APP_EXECUTION_STATES, state),
      halt: why === null ? null : { why: listedOf(APP_HALTED_WHY, why), error: failureOf({ code, reason, away }) },
      failedSteps: failed
        .filter(({ execution_id: of }) => of === row.id)
        .slice(0, FAILED_STEPS)
        .map((step) => ({ seq: Number(step.seq), error: failureOf(step) })),
    })),
    next: page.next,
  };
}
export type OperatorAppExecution = NonNullable<Awaited<ReturnType<typeof operatorAppExecutions>>>["executions"][number];

/** The calls its App webhooks got that are still on record, the newest first. */
export async function operatorAppWebhookCalls(
  db: Database,
  orgId: string,
  appId: string,
  query: PageQuery & { state?: (typeof OPERATOR_WEBHOOK_CALL_STATES)[number] },
) {
  const after = query.cursor ? decodeCursor(query.cursor, UuidCursor) : null;
  if (!(await isAppOfOrg(db, orgId, appId))) return null;
  const call = workspaceAppWebhookCalls;
  const at = ms(call.receivedAt);
  const rows = await db
    .select({
      ...{ id: call.id, receivedAt: at, endedAt: call.endedAt, state: call.state, why: call.why, status: call.status },
      ...{ times: call.times, bodyBytes: call.bodyBytes },
      ...failureColumns(sql`${call.error}`),
    })
    .from(call)
    .where(and(eq(call.appId, appId), query.state && eq(call.state, query.state), olderThan(at, call.id, after)))
    .orderBy(desc(at), desc(call.id))
    .limit(query.limit + 1);
  const page = pageOf(rows, query.limit, (row) => [row.receivedAt, row.id]);
  return {
    calls: page.items.map(({ code, reason, away, why, state, ...row }) => ({
      ...row,
      state: listedOf(OPERATOR_WEBHOOK_CALL_STATES, state),
      why: why === null ? null : (listedOf(OPERATOR_WEBHOOK_CALL_WHY, why) ?? ("other" as const)),
      error: failureOf({ code, reason, away }),
    })),
    next: page.next,
  };
}
export type OperatorAppWebhookCall = NonNullable<Awaited<ReturnType<typeof operatorAppWebhookCalls>>>["calls"][number];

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
