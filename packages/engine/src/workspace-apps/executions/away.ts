/**
 * Work that waits for a computer that is off or asleep (ADR 0411 §12). A Step that found it so is set aside (`run.ts`), out
 * of the app's line and with no place of it, however many there are. What tells whether it goes on is the computer: once it
 * is there again, or isn't the app's any more, its work is called back a few at a time, by when its executions were started.
 */
import { APP_AWAY_BACK_AT_ONCE } from "@agenteschat/adapters";
import { and, type Database, type Executor, rowsOf, type SQL, sql } from "@agenteschat/db";
import { wantMachine } from "../../machine-wake";
import { MACHINE_STALE_MS } from "../../machines";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { feedLine } from "./line";
import { type AppExecutionDeps, holdApp, lockLine, watchName, workspaceApps } from "./state";

/** Over a row `m` of `machines`: nothing asked of it now would get there, as `machineOnline` has it. */
const offSql = () =>
  sql.raw(`(m.online is not true or m.last_seen_at is null
  or m.last_seen_at < now() - interval '${MACHINE_STALE_MS} milliseconds')`);
/** The computer that an app's browsers are on, `m`: one for all of them, and a test's is its app's own. */
const itsComputer = sql`from workspace_app_browsers b join machines m on m.id = b.machine_id and m.deleted_at is null
  where b.app_id = coalesce(workspace_apps.test_of, workspace_apps.id)`;
/** Over a row of `workspace_apps`: the computer of its browsers is off. */
export const isAwaySql = () => sql<boolean>`exists (select 1 ${itsComputer} and ${offSql()})`;

const goesOn = sql`(select e.state <> 'halted' and e.ended_at is null from workspace_app_executions e
  where e.id = w.execution_id)`;

/** Over a row `w`: a try of it holds a place for a browser in line, with none open yet (ADR 0411 §12). */
const standsInLineSql = sql`exists (select 1 from workspace_app_visits v where v.execution_id = w.execution_id
  and v.claim = w.claim and v.opened_at is null and v.ended_at is null)`;
/** Over a row `w`: it waits for its browser. A piece that is tried does no longer, once it came to one. */
const waitsSql = sql`${goesOn} and case when w.claim is null then w.waited_since is not null else ${standsInLineSql} end`;

/** What a piece of work waits for: a computer that is off or asleep, or a free browser there. */
export type BrowserWait = "offline" | "busy";

/** Over a row `w`: which of the two it is. Null: it waits for neither. */
export const browserWaitSql = () => sql<BrowserWait | null>`(case when ${waitsSql} then
  case when w.waits_for_computer and (select ${isAwaySql()} from workspace_apps where workspace_apps.id = w.app_id)
  then 'offline' else 'busy' end end)`;

/** The same of a Step, by its id. */
export const stepWaitSql = (step: SQL) => sql<BrowserWait | null>`(
  select ${browserWaitSql()} from workspace_app_execution_work w where w.id = ${step})`;

/** What one execution waits for, as its app's code reads it: the piece that waits the longest. */
export const waitOfSql = (execution: SQL) => sql<{ state: BrowserWait; since: string } | null>`(
  select json_build_object('state', ${browserWaitSql()}, 'since', to_char(
    coalesce(w.waited_since, w.claimed_at) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  from workspace_app_execution_work w where w.execution_id = ${execution} and ${waitsSql}
  order by coalesce(w.waited_since, w.claimed_at), w.id limit 1)`;

/** Every second: the apps whose work waits and whose computer is there again, each a few pieces further. */
export async function callBack(deps: AppExecutionDeps, now: Date): Promise<void> {
  for (const app of await appsBack(deps.db)) {
    const names = await callSome(deps, app, now);
    if (names.length === 0) continue;
    deps.appDatabases?.changed(app, names.map(watchName));
    await feedLine(deps, app);
  }
}

const appsBack = (db: Database): Promise<AppRef[]> =>
  db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(
      and(
        sql`exists (select 1 from workspace_app_execution_work w
          where w.app_id = ${workspaceApps.id} and w.waits_for_computer)`,
        sql`not ${isAwaySql()}`,
        actsSql(),
      ),
    );

/** Puts the next of them back in the app's line, up to so many that were called and came to nothing yet. */
async function callSome(deps: AppExecutionDeps, app: AppRef, now: Date): Promise<string[]> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return [];
    await lockLine(tx, app.id);
    const at = sql`${now.toISOString()}::timestamptz`;
    const called = rowsOf<{ name: string }>(
      await tx.execute(sql`
        update workspace_app_execution_work c set waits_for_computer = false, due_at = ${at}
        from workspace_app_executions ex
        where ex.id = c.execution_id and c.id in (
          select w.id from workspace_app_execution_work w
          where w.app_id = ${app.id} and w.waits_for_computer and w.due_at <= ${at} and ${goesOn}
          order by w.execution_id, w.id
          limit greatest(0, ${APP_AWAY_BACK_AT_ONCE} - (select count(*)::int from workspace_app_execution_work w
            where w.app_id = ${app.id} and w.waited_since is not null and not w.waits_for_computer and ${goesOn})))
        returning ex.name`),
    );
    return [...new Set(called.map(({ name }) => name))];
  });
}

/** An app whose work waits for a computer that is off. */
export interface AwayApp extends AppRef {
  /** It is a test of a Version, which waits as its app does. */
  isTest: boolean;
  computer: { id: string; name: string; seenAt: Date | null };
  /** How many executions wait, and since when the first of them does. */
  count: number;
  since: Date;
}

/** Those that act, or the one: one that does nothing waits for no computer. */
export async function awayApps(db: Executor, app?: AppRef): Promise<AwayApp[]> {
  type Row = Record<"id" | "org_id" | "machine_id" | "computer" | "since", string> & {
    seen_at: string | null;
    count: number;
    is_test: boolean;
  };
  const rows = rowsOf<Row>(
    await db.execute(sql`
    select waits.app_id as id, waits.org_id, m.id as machine_id, m.name as computer, m.last_seen_at as seen_at,
      workspace_apps.test_of is not null as is_test, waits.count, waits.since
    from (
      select w.app_id, w.org_id, count(distinct w.execution_id)::int as count, min(w.waited_since) as since
      from workspace_app_execution_work w
      where w.waits_for_computer and ${goesOn} ${app ? sql`and w.app_id = ${app.id} and w.org_id = ${app.orgId}` : sql``}
      group by w.app_id, w.org_id
    ) waits
    join workspace_apps on workspace_apps.id = waits.app_id
    join machines m on m.id = (select b.machine_id from workspace_app_browsers b
      where b.app_id = coalesce(workspace_apps.test_of, workspace_apps.id) limit 1)
    where m.deleted_at is null and ${offSql()} and ${actsSql()}`),
  );
  return rows.map((row) => ({
    ...{ id: row.id, orgId: row.org_id, isTest: row.is_test, count: row.count, since: new Date(row.since) },
    computer: { id: row.machine_id, name: row.computer, seenAt: row.seen_at ? new Date(row.seen_at) : null },
  }));
}

/** Every minute: the workspace's own computer is woken for what waits for it, should it have gone back to sleep since. */
export async function wakeComputers(db: Database): Promise<void> {
  const wanted = new Set((await awayApps(db)).map(({ computer }) => computer.id));
  for (const id of wanted) await wantMachine(db, id, "call");
}
