/**
 * What a person decides on an app's webhooks (ADR 0406 §3 to §5): a Halted call is handled again or discarded, a paused
 * webhook goes on, its address and the secret made for it are made anew. Whoever looks after the app does, and a new address
 * is for whoever manages the workspace's apps.
 */
import { and, type Database, eq, isNotNull, type Transaction } from "@agenteschat/db";
import { ConflictError, NotFoundError } from "../../errors";
import { publishListChanged } from "../../events";
import { requireActiveMembership } from "../../organizations";
import { enqueueAppChanged } from "../database/changes";
import { tellOfHalted } from "../executions/halted";
import { liveVersion } from "../executions/state";
import { auditManaged, type ManagedApp, onManagedApp } from "../managing";
import { type Asking, managedApp } from "../requests";
import { versionOf } from "../versions";
import { addressOf } from "./address";
import { webhookOf } from "./approved";
import { makesSecret } from "./check";
import { feedCalls } from "./line";
import { sealed } from "./secret";
import { newSecret } from "./signature";
import { type AppWebhook, type AppWebhookDeps, calls, dropBodies, lockWebhook, webhooks } from "./state";

export const APP_CALL_ACTS = ["retry", "discard"] as const;
export type AppCallAct = (typeof APP_CALL_ACTS)[number];

export interface AskingWebhook extends Asking {
  /** Its name, as the app's code gives it. */
  webhook: string;
}

const noWebhook = () => new NotFoundError("The app has no such webhook", "workspace_app.no_webhook");
const notDeclared = () =>
  new ConflictError(
    "The app's live version has no such webhook, or nobody lets it be called: nothing would handle the call",
    "workspace_app.webhook_not_live",
  );

/** Runs `change` with the app and then its webhook held, for whoever looks after the app. */
const onWebhook = <T>(
  db: Database,
  asking: AskingWebhook,
  may: Parameters<typeof onManagedApp>[2],
  change: (tx: Transaction, app: ManagedApp, webhook: AppWebhook) => Promise<T>,
): Promise<T> =>
  onManagedApp(db, asking, may, async (tx, app) => {
    const webhook = await lockWebhook(tx, and(eq(webhooks.appId, app.id), eq(webhooks.name, asking.webhook)));
    if (!webhook) throw noWebhook();
    return change(tx, app, webhook);
  });

/** How the live Version declares it. Null: it doesn't, or nobody lets it be called. */
async function declaredNow(tx: Transaction, app: ManagedApp, webhook: AppWebhook) {
  const live = await liveVersion(tx, app);
  return (webhook.approvedAt && live && webhookOf(versionOf(live).declaration, webhook.name)) || null;
}

/**
 * Decides on a webhook's Halted calls: all of them, or those that failed the same way (`what`, of `AppWebhookPage`). Answers
 * how many it was for: those that somebody else decided on meanwhile are not counted.
 */
export async function decideCalls(
  deps: AppWebhookDeps,
  asking: AskingWebhook,
  { act, what }: { act: AppCallAct; what?: string },
): Promise<{ count: number }> {
  const now = deps.now?.() ?? new Date();
  const { app, count } = await onWebhook(deps.db, asking, { adds: act === "retry" }, async (tx, app, webhook) => {
    if (act === "retry" && !(await declaredNow(tx, app, webhook))) throw notDeclared();
    const theirs = and(eq(calls.webhookId, webhook.id), what === undefined ? undefined : eq(calls.what, what));
    const decided = await tx
      .update(calls)
      .set(
        act === "retry"
          ? {
              ...{ state: "kept", live: false, attempts: 0, dueAt: now, haltedAt: null, remindedAt: null },
              ...{ why: null, what: null, error: null, failed: null, judged: null },
            }
          : { state: "discarded", endedAt: now },
      )
      .where(and(theirs, eq(calls.state, "halted")))
      .returning({ id: calls.id });
    const ids = decided.map(({ id }) => id);
    if (act === "discard") await dropBodies(tx, app, ids);
    if (ids.length > 0)
      await auditManaged(tx, asking, app, act === "retry" ? "webhook_calls_retried" : "webhook_calls_discarded", {
        webhook: webhook.name,
        count: ids.length,
      });
    return { app, count: ids.length };
  });
  if (count > 0) {
    await tellOfHalted(deps, app);
    await feedCalls(deps, app);
  }
  return { count };
}

/** Lets a webhook go on that its failing calls paused: what was kept is handled, and its count starts over. */
export async function resumeWebhook(deps: AppWebhookDeps, asking: AskingWebhook): Promise<void> {
  const app = await onWebhook(deps.db, asking, { adds: true }, async (tx, app, webhook) => {
    if (!webhook.pausedAt) return app;
    await tx.update(webhooks).set({ pausedAt: null, resumedFrom: webhook.judged }).where(eq(webhooks.id, webhook.id));
    await auditManaged(tx, asking, app, "webhook_resumed", { webhook: webhook.name });
    await enqueueAppChanged(tx, app, { state: true });
    return app;
  });
  await feedCalls(deps, app);
}

/** What a webhook's address is now. Whoever looks after the app asks for it, and only then is it sent. */
export async function webhookAddress(
  { db, webhooks: addresses }: Pick<AppWebhookDeps, "db" | "webhooks">,
  asking: AskingWebhook,
): Promise<{ address: string }> {
  const app = await managedApp(db, asking, await requireActiveMembership(db, asking.userId, asking.orgId));
  const [webhook] = await db
    .select({ keyId: webhooks.keyId })
    .from(webhooks)
    .where(and(eq(webhooks.appId, app.id), eq(webhooks.name, asking.webhook), isNotNull(webhooks.approvedAt)));
  if (!webhook) throw noWebhook();
  return { address: addressOf(addresses, webhook) };
}

/** Gives a webhook another address. The one it had answers nobody from now on. */
export async function newWebhookAddress(
  deps: Pick<AppWebhookDeps, "db" | "webhooks"> & Parameters<typeof told>[0],
  asking: AskingWebhook,
): Promise<{ address: string }> {
  const keyId = crypto.randomUUID();
  await onWebhook(deps.db, asking, { adds: true, manages: true }, async (tx, app, webhook) => {
    if (!webhook.approvedAt) throw noWebhook();
    await tx.update(webhooks).set({ keyId }).where(eq(webhooks.id, webhook.id));
    await auditManaged(tx, asking, app, "webhook_address_made", { webhook: webhook.name });
  });
  await told(deps, asking.orgId);
  return { address: addressOf(deps.webhooks, { keyId }) };
}

/**
 * Makes the secret of a webhook that has the platform make it (`generated()`), and gives it this once. Calls signed with the
 * one before are refused from now on.
 */
export async function makeWebhookSecret(
  deps: Pick<AppWebhookDeps, "db" | "keyWrappers"> & Parameters<typeof told>[0],
  asking: AskingWebhook,
): Promise<{ secret: string }> {
  const secret = await onWebhook(deps.db, asking, { adds: true }, async (tx, app, webhook) => {
    const signature = (await declaredNow(tx, app, webhook))?.signature;
    if (!signature || signature.signature === "none" || !makesSecret(signature))
      throw new ConflictError("The platform makes no secret for this webhook", "workspace_app.no_made_secret");
    const [wrapper] = deps.keyWrappers;
    if (!wrapper) throw new Error("no key wrapper");
    const secret = newSecret(signature);
    await tx
      .update(webhooks)
      .set({ ...(await sealed(wrapper, webhook, secret)), secretMadeAt: new Date() })
      .where(eq(webhooks.id, webhook.id));
    const isFirst = webhook.secretMadeAt === null;
    await auditManaged(tx, asking, app, isFirst ? "webhook_secret_made" : "webhook_secret_replaced", {
      webhook: webhook.name,
    });
    return secret;
  });
  await told(deps, asking.orgId);
  return { secret };
}

/** Whoever has its page open reads it again. */
const told = ({ pubsub }: { pubsub?: Parameters<typeof publishListChanged>[0] }, orgId: string) =>
  publishListChanged(pubsub, orgId, "workspace_apps");
