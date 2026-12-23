/**
 * An app's own line of work (ADR 0405 §5): the passes and the Steps of its executions stand in a table of their own, and
 * at most `APP_STEPS_AT_ONCE` of them have a job in the outbox. Each that ends brings the next.
 */
import { APP_STEPS_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, rowsOf, schema, sql } from "@agenteschat/db";
import { EXECUTION_JOB, enqueueBatch, type OutboxJob } from "../../outbox";
import { openOrg } from "../../standing";
import type { AppRef } from "../database";
import { type AppExecutionDeps, holdApp, lockLine, organizations, work, workspaceApps } from "./state";

const { outbox } = schema;

/** In the order they were started, so that what began ends before more begins. The caller names `w` and `e`. */
const due = (at: Date) => sql`w.queued_at is null and w.due_at <= ${at.toISOString()}::timestamptz
  and e.id = w.execution_id and e.state <> 'halted' and e.ended_at is null`;

/** Fills the app's places in the outbox from its line. `done`: the job that asks as it ends, which goes with it. */
export async function feedLine(deps: AppExecutionDeps, app: AppRef, done?: OutboxJob): Promise<void> {
  const queued = await deps.db.transaction(async (tx) => {
    // A Step leaves no job behind: an app may do more of them in a day than everything else together.
    if (done) await tx.delete(outbox).where(eq(outbox.id, done.id));
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockLine(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const [line] = rowsOf<{ inside: number; solo_inside: boolean; solo: string | null }>(
      await tx.execute(sql`
        select count(*)::int as inside, coalesce(bool_or(q.solo), false) as solo_inside,
          (select w.id from workspace_app_execution_work w, workspace_app_executions e
            where w.app_id = ${app.id} and w.solo and ${due(now)} order by w.execution_id, w.due_at limit 1) as solo
        from workspace_app_execution_work q where q.app_id = ${app.id} and q.queued_at is not null`),
    );
    // What ran as the app's process was ended runs again with nothing of the app's executions beside it.
    if (!line || line.solo_inside || (line.solo && line.inside > 0)) return 0;
    const room = APP_STEPS_AT_ONCE - line.inside;
    if (room <= 0) return 0;
    const next = line.solo
      ? [{ id: line.solo }]
      : rowsOf<{ id: string }>(
          await tx.execute(sql`
            select w.id from workspace_app_execution_work w, workspace_app_executions e
            where w.app_id = ${app.id} and ${due(now)} order by w.execution_id, w.due_at limit ${room}`),
        );
    if (next.length === 0) return 0;
    const ids = next.map(({ id }) => id);
    await tx.update(work).set({ queuedAt: now }).where(inArray(work.id, ids));
    return enqueueBatch(
      tx,
      ids.map((workId) => ({ orgId: app.orgId, kind: EXECUTION_JOB, payload: { workId, appId: app.id }, runAt: now })),
    );
  });
  // A job that ends frees its slot, and whoever held it looks for the next one by itself.
  if (queued > 0 && !done) deps.wake?.();
}

/** The apps with something to do and a place free for it, for what no ending of a job brings: a time that came. */
export async function appsInLine(deps: AppExecutionDeps, now: Date): Promise<AppRef[]> {
  const inside = sql`(select count(*) from workspace_app_execution_work q
    where q.app_id = ${workspaceApps.id} and q.queued_at is not null)`;
  return deps.db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(
      and(
        openOrg,
        sql`exists (select 1 from workspace_app_execution_work w, workspace_app_executions e
          where w.app_id = ${workspaceApps.id} and ${due(now)})`,
        sql`${inside} < ${APP_STEPS_AT_ONCE}`,
      ),
    );
}

/** A place whose job is gone, given up after its last try among them, is free again, and its work back in the line. */
export async function freePlaces(deps: AppExecutionDeps, now: Date): Promise<void> {
  const before = new Date(now.getTime() - 60_000).toISOString();
  await deps.db.execute(sql`
    update workspace_app_execution_work w set queued_at = null, claim = null, claimed_at = null
    where w.queued_at < ${before}::timestamptz and not exists (
      select 1 from outbox o where o.kind = ${EXECUTION_JOB} and o.status in ('pending', 'processing')
        and o.payload->>'workId' = w.id::text)`);
}
