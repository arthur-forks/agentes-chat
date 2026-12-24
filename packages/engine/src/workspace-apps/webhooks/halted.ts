/** The Halted calls of apps' webhooks, as the inbox tells of them (ADR 0406 §5): by the same rules as Halted executions. */
import { APP_HALTED_MS, APP_HALTED_REMIND_MS } from "@agenteschat/adapters";
import { and, type Executor, eq, isNull, lte, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { HaltedGroup } from "../executions/halted";
import { holdApp } from "../executions/state";
import { actsSql } from "../standing";
import { type AppCallHaltedWhy, type AppWebhookDeps, calls, dropBodies, webhooks, workspaceApps } from "./state";

/** What is Halted of one app, or of all of them, by webhook and by why. Of an Archived app nothing waits for anybody. */
export async function haltedCallGroups(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const why = sql<AppCallHaltedWhy>`${calls.why}`;
  const { appId, orgId, webhookId, haltedAt, remindedAt } = calls;
  const rows = await db
    .select({
      ...{ appId, orgId, webhookId, why, name: webhooks.name, acts: actsSql() },
      count: sql<number>`count(*)::int`,
      newest: sql<Date>`max(${haltedAt})`.mapWith(haltedAt),
      unreminded: sql<Date | null>`min(${haltedAt}) filter (where ${remindedAt} is null)`.mapWith(haltedAt),
    })
    .from(calls)
    .innerJoin(webhooks, eq(webhooks.id, webhookId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(
        eq(calls.state, "halted"),
        isNull(workspaceApps.archivedAt),
        app && and(eq(appId, app.id), eq(orgId, app.orgId)),
      ),
    )
    .groupBy(appId, orgId, webhookId, why, webhooks.name, workspaceApps.id);
  return rows.map(({ name, why, webhookId, ...group }) => ({
    ...group,
    // No Durable function has a name with a space in it.
    key: `webhook ${name}:${why}`,
    says: { webhook: name, reason: why },
    remindedNow: (now) =>
      db
        .update(calls)
        .set({ remindedAt: now })
        .where(
          and(eq(calls.webhookId, webhookId), eq(calls.state, "halted"), eq(calls.why, why), isNull(calls.remindedAt)),
        ),
  }));
}

/** What the platform dropped for one app, for the notice that says so. */
export interface DroppedCalls {
  app: AppRef;
  count: number;
  /** Null: of several. */
  webhook: string | null;
}

/**
 * Drops the calls that have been Halted for 30 days. Never before a day after the reminder: the app may have been Paused all
 * that time. `told` writes down in the same transaction that people are to hear of it.
 */
export async function dropForgottenCalls(
  { db }: AppWebhookDeps,
  now: Date,
  told: (tx: Executor, dropped: DroppedCalls) => Promise<unknown>,
): Promise<void> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const forgotten = and(
    eq(calls.state, "halted"),
    lte(calls.haltedAt, before(APP_HALTED_MS)),
    lte(calls.remindedAt, before(APP_HALTED_REMIND_MS)),
  );
  const apps = await db
    .selectDistinct({ id: calls.appId, orgId: calls.orgId })
    .from(calls)
    .innerJoin(workspaceApps, eq(workspaceApps.id, calls.appId))
    .where(and(forgotten, actsSql()));
  for (const app of apps)
    await db.transaction(async (tx) => {
      const held = await holdApp(tx, app);
      if (!held || held.pause) return;
      const gone = await tx
        .update(calls)
        .set({ state: "discarded", endedAt: now })
        .where(and(eq(calls.appId, app.id), forgotten))
        .returning({ id: calls.id, webhookId: calls.webhookId });
      if (gone.length === 0) return;
      await dropBodies(
        tx,
        app,
        gone.map(({ id }) => id),
      );
      const [only, ...more] = new Set(gone.map(({ webhookId }) => webhookId));
      const [named] =
        more.length > 0
          ? []
          : await tx
              .select({ name: webhooks.name })
              .from(webhooks)
              .where(eq(webhooks.id, only as string));
      await told(tx, { app, count: gone.length, webhook: named?.name ?? null });
    });
}
