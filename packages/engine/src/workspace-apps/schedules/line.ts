/** An app's firings on their way to its handlers: at most so many of them have a job in the outbox (ADR 0405 §5). */
import { APP_FIRINGS_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, isNull, lte, sql } from "@agenteschat/db";
import { enqueueBatch, FIRING_JOB } from "../../outbox";
import type { AppRef } from "../database";
import { shared } from "../executions/line";
import { holdApp, lockFirings } from "../executions/state";
import { hasNoJob, NO_PLACE } from "../handlers";
import { actsSql } from "../standing";
import { type AppScheduleDeps, firings, workspaceApps } from "./state";

/** Fills the app's places in the outbox, with all that was written before the call. */
export const fillFirings = shared(fill);

/** The same, for whoever holds no job. */
export async function feedFirings(deps: AppScheduleDeps, app: AppRef): Promise<void> {
  if ((await fillFirings(deps, app)) > 0) deps.wake?.();
}

/** Waits for a try, which may be had now. One of a schedule that was paused meanwhile waits until it is resumed. */
const isDue = (now: Date) =>
  and(
    eq(firings.state, "going"),
    isNull(firings.queuedAt),
    lte(firings.dueAt, now),
    sql`not exists (select 1 from workspace_app_schedules s where s.id = ${firings.scheduleId} and s.paused_at is not null)`,
  );

async function fill(deps: AppScheduleDeps, app: AppRef): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockFirings(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const its = eq(firings.appId, app.id);
    const free = APP_FIRINGS_AT_ONCE - (await tx.$count(firings, and(its, isNotNull(firings.queuedAt))));
    if (free <= 0) return 0;
    const next = await tx
      .select({ id: firings.id })
      .from(firings)
      .where(and(its, isDue(now)))
      .orderBy(firings.id)
      .limit(free)
      // One that is given up at this very moment would keep a place for nothing.
      .for("update", { skipLocked: true });
    if (next.length === 0) return 0;
    const ids = next.map(({ id }) => id);
    await tx.update(firings).set({ queuedAt: now }).where(inArray(firings.id, ids));
    return enqueueBatch(
      tx,
      ids.map((firingId) => ({
        orgId: app.orgId,
        kind: FIRING_JOB,
        payload: { firingId, appId: app.id },
        runAt: now,
      })),
    );
  });
}

/** The apps with a firing whose time came: tried again, or left by a server that ended before it was fed on. */
export const appsWithFirings = (deps: AppScheduleDeps, now: Date): Promise<AppRef[]> =>
  deps.db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(
      and(inArray(workspaceApps.id, deps.db.select({ id: firings.appId }).from(firings).where(isDue(now))), actsSql()),
    );

/** A place whose job is gone is free again, and its firing back in the line. */
export async function freeFiringPlaces({ db }: AppScheduleDeps, now: Date): Promise<void> {
  const before = new Date(now.getTime() - 60_000).toISOString();
  await db
    .update(firings)
    .set(NO_PLACE)
    .where(
      and(sql`${firings.queuedAt} < ${before}::timestamptz`, hasNoJob(FIRING_JOB, { firingId: sql`${firings.id}` })),
    );
}
