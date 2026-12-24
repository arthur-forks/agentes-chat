/**
 * What an app's App webhooks are at work with (ADR 0406 §4 to §8), and what changes a kept call, each within a transaction
 * of its caller's.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`), the webhook, its calls, and last the app's room,
 * which every call that is kept or dropped changes.
 */
import type { AppSandbox, KeyWrapper, RateLimiter } from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNull,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import type { AppAccounts } from "../accounts/service";
import type { AppCallDeps } from "../call";
import type { AppDatabases, AppRef } from "../database";
import { inBatches } from "../executions/state";
import type { AppVersion } from "../versions";
import type { WebhookAddresses } from "./address";
import { webhookOf } from "./approved";

export const {
  organizations,
  workspaceAppWebhookBodies: bodies,
  workspaceAppWebhookCalls: calls,
  workspaceAppWebhookRoom: room,
  workspaceAppWebhooks: webhooks,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppWebhookDeps
  extends Omit<AppCallDeps, "db" | "appSandbox" | "appDatabases" | "accounts" | "webhooks"> {
  db: Database;
  appSandbox: Pick<AppSandbox, "call" | "status">;
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: Pick<AppDatabases, "run" | "status"> | null;
  accounts: Pick<AppAccounts, "open" | "get" | "needsReconnect" | "clean">;
  webhooks: WebhookAddresses;
  /** The first seals a secret the platform makes; any of them opens one. */
  keyWrappers: KeyWrapper[];
  rateLimiter: RateLimiter;
  /** Tells the workers that something new is in the outbox. */
  wake?: () => void;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

export type AppWebhook = typeof webhooks.$inferSelect;
export type WebhookCall = typeof calls.$inferSelect;

/** Why a kept call waits for a person. `taken_back`: nobody lets its webhook be called any more. */
export const APP_CALL_HALTED_WHY = ["failed", "not_declared", "restored", "taken_back"] as const;
export type AppCallHaltedWhy = (typeof APP_CALL_HALTED_WHY)[number];

/** Why a call was refused before any code ran, or wasn't answered by it. */
export const APP_CALL_REFUSED_WHY = [
  "method",
  "too_large",
  "rate",
  "signature",
  "no_secret",
  "paused",
  "away",
  "full",
  "busy",
] as const;
export type AppCallRefusedWhy = (typeof APP_CALL_REFUSED_WHY)[number];

/** What a call is back in the line with: no place, and no try that holds it. */
export const NO_PLACE = { queuedAt: null, claim: null };

/** Held until the transaction ends: what is judged of its calls, and whether it is paused, change one at a time. */
export async function lockWebhook(tx: Transaction, which: SQL | undefined): Promise<AppWebhook | null> {
  const [found] = await tx.select().from(webhooks).where(which).for("no key update");
  return found ?? null;
}

/** Drops what these calls brought, and gives their room back. */
export async function dropBodies(tx: Transaction, app: AppRef, ids: string[]): Promise<void> {
  await inBatches(ids, (some) =>
    tx.execute(sql`
      with gone as (delete from ${bodies} where ${inArray(bodies.callId, some)} returning call_id),
        freed as (select count(*)::int as calls, coalesce(sum(c.bytes), 0)::bigint as bytes
          from gone join workspace_app_webhook_calls c on c.id = gone.call_id)
      update workspace_app_webhook_room r set calls = r.calls - freed.calls, bytes = r.bytes - freed.bytes
      from freed where r.app_id = ${app.id} and freed.calls > 0`),
  );
}

/** Has calls still to be handled wait for a person, beside the ones that do. One that is being handled now is given up. */
export const haltCalls = (tx: Transaction, which: SQL | undefined, why: AppCallHaltedWhy, now: Date) =>
  tx
    .update(calls)
    .set({ ...NO_PLACE, state: "halted", why, what: why, dueAt: null, haltedAt: now, remindedAt: null })
    .where(and(eq(calls.state, "kept"), which));

/**
 * Has all that waits for its turn wait among what was kept while the app was stopped (ADR 0406 §7): what comes from now on
 * goes ahead of it. `of`: only of one webhook.
 */
export const stepAside = (tx: Pick<Transaction, "update">, which: SQL | undefined) =>
  tx
    .update(calls)
    .set({ live: false })
    .where(and(eq(calls.state, "kept"), eq(calls.live, true), isNull(calls.queuedAt), which));

/**
 * Halts every kept call of an app that is restored (ADR 0406 §7). What was Halted before waits for a person from now on, for
 * nobody could decide on it meanwhile. The caller holds the app against all else.
 */
export async function haltAllCalls(tx: Transaction, { id }: AppRef, now: Date): Promise<void> {
  await tx
    .update(calls)
    .set({ haltedAt: now, remindedAt: null })
    .where(and(eq(calls.appId, id), eq(calls.state, "halted")));
  await haltCalls(tx, eq(calls.appId, id), "restored", now);
}

/**
 * Another Version is live: what is kept for a webhook it doesn't have waits for a person (ADR 0406 §8), but for a call that
 * is being handled now. True: some does. The caller holds the app.
 */
export async function haltUndeclared(
  tx: Transaction,
  { appId, declaration }: Pick<AppVersion, "appId" | "declaration">,
  now: Date,
): Promise<boolean> {
  const its = await tx.select({ id: webhooks.id, name: webhooks.name }).from(webhooks).where(eq(webhooks.appId, appId));
  const gone = its.filter(({ name }) => !webhookOf(declaration, name)).map(({ id }) => id);
  if (gone.length === 0) return false;
  const halted = await haltCalls(
    tx,
    and(inArray(calls.webhookId, gone), isNull(calls.claim)),
    "not_declared",
    now,
  ).returning({ id: calls.id });
  return halted.length > 0;
}

/** What the list of an app's webhooks says of each beside its approval. */
export const webhooksOfApp = (db: Executor, appId: string) =>
  db
    .select({
      webhook: webhooks,
      // By their whole names: in a query of one table a column is written without its table, and would be the call's.
      halted: sql<number>`(select count(*)::int from workspace_app_webhook_calls c
        where c.webhook_id = workspace_app_webhooks.id and c.state = 'halted')`,
    })
    .from(webhooks)
    .where(eq(webhooks.appId, appId))
    .orderBy(isNull(webhooks.approvedAt), webhooks.name);
