/**
 * Work that waits for a computer that is off or asleep (ADR 0411 §12). A Step that found it so is set aside (`run.ts`), out
 * of the app's line and with no place of it, however many there are. What tells whether it goes on is the computer: once it
 * is there again, or isn't the app's any more, its work is called back a few at a time, by when its executions were started.
 */
import { APP_AWAY_BACK_AT_ONCE } from "@agenteschat/adapters";
import { and, type Database, rowsOf, sql } from "@agenteschat/db";
import { MACHINE_STALE_MS } from "../../machines";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { feedLine } from "./line";
import { type AppExecutionDeps, holdApp, lockLine, watchName, workspaceApps } from "./state";

/** Over a row `m` of `machines`: nothing asked of it now would get there, as `machineOnline` has it. */
const offSql = sql.raw(`(m.online is not true or m.last_seen_at is null
  or m.last_seen_at < now() - interval '${MACHINE_STALE_MS} milliseconds')`);
/** The computer that an app's browsers are on, `m`: one for all of them, and a test's is its app's own. */
const itsComputer = sql`from workspace_app_browsers b join machines m on m.id = b.machine_id and m.deleted_at is null
  where b.app_id = coalesce(workspace_apps.test_of, workspace_apps.id)`;
/** Over a row of `workspace_apps`: the computer of its browsers is off. */
export const isAwaySql = sql<boolean>`exists (select 1 ${itsComputer} and ${offSql})`;

const goesOn = sql`(select e.state <> 'halted' and e.ended_at is null from workspace_app_executions e
  where e.id = w.execution_id)`;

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
        sql`not ${isAwaySql}`,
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
