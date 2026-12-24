/**
 * An app's kept calls on their way to its handlers (ADR 0406 §7): at most so many of them have a job in the outbox, in two
 * lines, so that a call that arrives as the app runs waits behind none that was kept while it was stopped.
 */
import { APP_WEBHOOK_KEPT_AT_ONCE, APP_WEBHOOK_LIVE_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, isNull, rowsOf, sql } from "@agenteschat/db";
import { enqueueBatch, WEBHOOK_CALL_JOB } from "../../outbox";
import type { AppRef } from "../database";
import { shared } from "../executions/line";
import { holdApp, lockCalls } from "../executions/state";
import { hasNoJob, NO_PLACE } from "../handlers";
import { actsSql } from "../standing";
import { type AppWebhookDeps, calls, webhooks, workspaceApps } from "./state";

const LINES = [
  { live: true, atOnce: APP_WEBHOOK_LIVE_AT_ONCE },
  { live: false, atOnce: APP_WEBHOOK_KEPT_AT_ONCE },
];

/** Fills the app's places in the outbox, with all that was kept before the call. */
export const fillCalls = shared(fill);

/** The same, for whoever holds no job. */
export async function feedCalls(deps: AppWebhookDeps, app: AppRef): Promise<void> {
  if ((await fillCalls(deps, app)) > 0) deps.wake?.();
}

async function fill(deps: AppWebhookDeps, app: AppRef): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockCalls(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const goes = await tx
      .select({ id: webhooks.id })
      .from(webhooks)
      .where(and(eq(webhooks.appId, app.id), isNull(webhooks.pausedAt)));
    if (goes.length === 0) return 0;
    const inside = await tx
      .select({ live: calls.live, count: sql<number>`count(*)::int` })
      .from(calls)
      .where(and(eq(calls.appId, app.id), isNotNull(calls.queuedAt)))
      .groupBy(calls.live);
    const ids: string[] = [];
    for (const { live, atOnce } of LINES) {
      const free = atOnce - (inside.find((one) => one.live === live)?.count ?? 0);
      if (free <= 0) continue;
      // The first few of each webhook and then of them all: the calls of a paused one are never read past. Locked as they are
      // read: one that is given up at that very moment would keep a place for nothing.
      const next = rowsOf<{ id: string }>(
        await tx.execute(sql`
          select next.id from (values ${sql.join(
            goes.map(({ id }) => sql`(${id}::uuid)`),
            sql`, `,
          )}) as goes(id) cross join lateral (
            select c.id from workspace_app_webhook_calls c
            where c.webhook_id = goes.id and c.live = ${live} and c.state = 'kept' and c.queued_at is null
              and c.due_at <= ${now.toISOString()}::timestamptz
            order by c.id limit ${free} for update of c skip locked) next
          order by next.id limit ${free}`),
      );
      ids.push(...next.map(({ id }) => id));
    }
    if (ids.length === 0) return 0;
    await tx.update(calls).set({ queuedAt: now }).where(inArray(calls.id, ids));
    return enqueueBatch(
      tx,
      ids.map((callId) => ({
        orgId: app.orgId,
        kind: WEBHOOK_CALL_JOB,
        payload: { callId, appId: app.id },
        runAt: now,
      })),
    );
  });
}

/** The apps with a call whose time came: tried again, or left by a server that ended before it was fed on. */
export const appsWithCalls = (deps: AppWebhookDeps, now: Date): Promise<AppRef[]> =>
  deps.db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(
      and(
        sql`${workspaceApps.id} in (select c.app_id from workspace_app_webhook_calls c
          join workspace_app_webhooks h on h.id = c.webhook_id and h.paused_at is null
          where c.state = 'kept' and c.queued_at is null and c.due_at <= ${now.toISOString()}::timestamptz)`,
        actsSql(),
      ),
    );

/** A place whose job is gone, given up after its last try among them, is free again, and its call back in the line. */
export async function freeCallPlaces(deps: AppWebhookDeps, now: Date): Promise<void> {
  const before = new Date(now.getTime() - 60_000).toISOString();
  await deps.db
    .update(calls)
    .set(NO_PLACE)
    .where(
      and(sql`${calls.queuedAt} < ${before}::timestamptz`, hasNoJob(WEBHOOK_CALL_JOB, { callId: sql`${calls.id}` })),
    );
}
