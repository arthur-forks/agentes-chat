/**
 * An app's own line of work (ADR 0405 §5): the passes and the Steps of its executions stand in a table of their own, and
 * at most `APP_STEPS_AT_ONCE` of them have a job in the outbox. Each that ends brings the next.
 */
import { APP_STEPS_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { EXECUTION_JOB, enqueueBatch } from "../../outbox";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { type AppExecutionDeps, holdApp, lockLine, work, workspaceApps } from "./state";

const { outbox } = schema;

/**
 * What may run now of the line, for a query that names it `w`, to be read in the order the executions were started, so
 * that what began ends before more begins. One that was Halted holds no turn until it is given one again, and of one that
 * is cancelled only its clean-up is there to run. Its execution is looked up a row at a time, not joined: a join may read and
 * sort a line of thousands for the ten asked for.
 */
const due = (at: Date) => sql`w.queued_at is null and not w.waits_for_computer
  and w.due_at <= ${at.toISOString()}::timestamptz and (
  select e.state <> 'halted' and e.ended_at is null and (e.began_at is not null or e.state = 'cancelled')
  from workspace_app_executions e where e.id = w.execution_id)`;

/**
 * A job goes as its place is freed, in the same transaction, so that an app never has more of them than places. None is
 * left behind either: an app may do more Steps in a day than everything else together.
 */
export const jobDone = (tx: Transaction, id: string) => tx.delete(outbox).where(eq(outbox.id, id));

/**
 * Shares the filling of an app's places among those who ask for it while it is being done: one each would hold a connection
 * each, waiting for the same lock. Whoever asks is answered by one that began after they did.
 */
export function shared<D>(fill: (deps: D, app: AppRef) => Promise<number>) {
  /** The filling that runs in this process, and the one that starts as it ends. */
  const running = new Map<string, Promise<number>>();
  const upNext = new Map<string, Promise<number>>();
  return (deps: D, app: AppRef): Promise<number> => {
    const next = upNext.get(app.id);
    if (next) return next;
    const run = () => {
      upNext.delete(app.id);
      const mine = fill(deps, app).finally(() => running.delete(app.id));
      running.set(app.id, mine);
      return mine;
    };
    const before = running.get(app.id);
    if (!before) return run();
    const after = before.then(run, run);
    upNext.set(app.id, after);
    return after;
  };
}

/** Fills the app's places in the outbox from its line, with all that was written before the call. */
export const fillPlaces = shared(fill);

/** The same, for whoever holds no job: one that ends frees its slot, and its worker looks for the next by itself. */
export async function feedLine(deps: AppExecutionDeps, app: AppRef): Promise<void> {
  if ((await fillPlaces(deps, app)) > 0) deps.wake?.();
}

async function fill(deps: AppExecutionDeps, app: AppRef): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockLine(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const [line] = rowsOf<{ inside: number; solo_inside: boolean; solo: string | null }>(
      await tx.execute(sql`
        with lone as materialized (
          select id, execution_id, queued_at, due_at, waits_for_computer from workspace_app_execution_work
          where app_id = ${app.id} and solo
        )
        select count(*)::int as inside, exists (select 1 from lone where queued_at is not null) as solo_inside,
          (select w.id from lone w where ${due(now)}
            order by w.execution_id, w.due_at limit 1) as solo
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
            select w.id from workspace_app_execution_work w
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
}

/** The apps with something to do and a place free for it, for what no ending of a job brings: a time that came. */
export async function appsInLine(deps: AppExecutionDeps, now: Date): Promise<AppRef[]> {
  const inside = sql`(select count(*) from workspace_app_execution_work q
    where q.app_id = ${workspaceApps.id} and q.queued_at is not null)`;
  return deps.db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(
      and(
        actsSql(),
        sql`exists (select 1 from workspace_app_execution_work w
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
