/**
 * What a webhook's calls came to, one after another (ADR 0406 §5): five that failed in a row pause it, and it alone. A call
 * that started executions failed if all of them Halted, which shows only once they came to rest.
 */
import { APP_FAILED_IN_A_ROW } from "@agenteschat/adapters";
import { and, desc, eq, gt, inArray, isNull, type Transaction } from "@agenteschat/db";
import { executionsOf } from "../handlers";
import { pausedOne } from "../managing";
import { type AppWebhook, type AppWebhookDeps, calls, lockWebhook, stepAside, webhooks } from "./state";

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
  await pausedOne(tx, { id: webhook.appId, orgId: webhook.orgId }, "webhook", webhook.name);
}

/** Calls looked at in one sweep. What is left comes with the next. */
const AT_A_LOOK = 500;

/** Judges the calls whose executions have all come to rest since. */
export async function judgeStarted(deps: AppWebhookDeps, now: Date): Promise<void> {
  const { db } = deps;
  const its = executionsOf("webhook_call");
  const waiting = and(eq(calls.state, "handled"), isNull(calls.failed));
  const found = await db
    .select({
      id: calls.id,
      webhookId: calls.webhookId,
      halted: its.halted,
      cut: its.cut,
    })
    .from(calls)
    .where(and(waiting, its.rest))
    .orderBy(calls.id)
    .limit(AT_A_LOOK);
  for (const { id, webhookId, halted, cut } of found)
    await db.transaction(async (tx) => {
      const webhook = await lockWebhook(tx, eq(webhooks.id, webhookId));
      const [still] = await tx
        .select({ id: calls.id })
        .from(calls)
        .where(and(inArray(calls.id, [id]), waiting));
      if (!webhook || !still) return;
      // Its webhook stands as it did.
      if (halted && cut) await tx.update(calls).set({ failed: true }).where(eq(calls.id, id));
      else await judge(tx, webhook, id, halted ? "failed" : "well", now);
    });
}
