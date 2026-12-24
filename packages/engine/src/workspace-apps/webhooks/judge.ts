/**
 * What a webhook's calls came to, one after another (ADR 0406 §5): five that failed in a row pause it, and it alone. A call
 * that started executions failed if all of them Halted, which shows only once they came to rest.
 */
import { APP_FAILED_IN_A_ROW } from "@agenteschat/adapters";
import { and, desc, eq, gt, inArray, isNull, ne, type SQL, schema, sql, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import type { AppRef } from "../database";
import { enqueueAppChanged } from "../database/changes";
import { type AppWebhook, type AppWebhookDeps, calls, lockWebhook, stepAside, webhooks, workspaceApps } from "./state";

const { workspaceAppExecutions: executions } = schema;

/** The caller holds the webhook, so that calls handled at once are judged one after another. */
export async function judge(
  tx: Transaction,
  webhook: AppWebhook,
  callId: string,
  came: "well" | "failed",
  now: Date,
): Promise<void> {
  const failed = came === "failed";
  webhook.judged++;
  await tx.update(webhooks).set({ judged: webhook.judged }).where(eq(webhooks.id, webhook.id));
  await tx.update(calls).set({ failed, judged: webhook.judged }).where(eq(calls.id, callId));
  if (!failed || webhook.pausedAt) return;
  const last = await tx
    .select({ failed: calls.failed })
    .from(calls)
    .where(and(eq(calls.webhookId, webhook.id), gt(calls.judged, webhook.resumedFrom)))
    .orderBy(desc(calls.judged))
    .limit(APP_FAILED_IN_A_ROW);
  if (last.length < APP_FAILED_IN_A_ROW || !last.every((one) => one.failed)) return;
  await tx.update(webhooks).set({ pausedAt: now }).where(eq(webhooks.id, webhook.id));
  await stepAside(tx, eq(calls.webhookId, webhook.id));
  const app: AppRef = { id: webhook.appId, orgId: webhook.orgId };
  const [named] = await tx
    .select({ app: workspaceApps.name, handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  await recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "system", id: null },
    action: "workspace_app.webhook_paused",
    target: { type: "workspace_app", id: app.id },
    details: { ...named, webhook: webhook.name },
  });
  await enqueueAppChanged(tx, app, { state: true });
}

/** Calls looked at in one sweep. What is left comes with the next. */
const AT_A_LOOK = 500;

/** Judges the calls whose executions have all come to rest since. */
export async function judgeStarted(deps: AppWebhookDeps, now: Date): Promise<void> {
  const { db } = deps;
  const its = (more?: SQL) =>
    db
      .select({ one: sql`1` })
      .from(executions)
      .where(and(eq(executions.webhookCallId, calls.id), more));
  const waiting = and(eq(calls.state, "handled"), isNull(calls.failed));
  const found = await db
    .select({
      id: calls.id,
      webhookId: calls.webhookId,
      failed: sql<boolean>`exists (${its(eq(executions.state, "halted"))})
        and not exists (${its(ne(executions.state, "halted"))})`,
    })
    .from(calls)
    .where(and(waiting, sql`not exists (${its(and(isNull(executions.endedAt), ne(executions.state, "halted")))})`))
    .orderBy(calls.id)
    .limit(AT_A_LOOK);
  for (const { id, webhookId, failed } of found)
    await db.transaction(async (tx) => {
      const webhook = await lockWebhook(tx, eq(webhooks.id, webhookId));
      const [still] = await tx
        .select({ id: calls.id })
        .from(calls)
        .where(and(inArray(calls.id, [id]), waiting));
      if (webhook && still) await judge(tx, webhook, id, failed ? "failed" : "well", now);
    });
}
