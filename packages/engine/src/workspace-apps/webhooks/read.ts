/** An app's webhooks as whoever looks after the app reads them (ADR 0406 §10): never a call's path, query, headers or body. */
import { APP_WEBHOOK_CALLS_SHOWN, webhookBodyBytes } from "@agenteschat/adapters";
import { and, type Database, desc, eq, lt, type schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { NotFoundError } from "../../errors";
import { type AppFailureShown, activityReader, failureShown } from "../activity/reader";
import { type AppState, stateColumns, stateOf } from "../standing";
import { versionOf } from "../versions";
import { webhookOf } from "./approved";
import { type AppWebhookCheck, checkOf } from "./check";
import type { AskingWebhook } from "./decide";
import { calls, type WebhookCall, webhooks, workspaceApps, workspaceAppVersions } from "./state";

/** Groups of Halted calls one page shows. The rest are decided on with all of them. */
const GROUPS_SHOWN = 50;

export interface AppHaltedCalls {
  /** What a decision on them names. */
  what: string;
  why: string;
  /** What the last of them failed with. Null: the app's code didn't fail it. */
  failure: AppFailureShown | null;
  count: number;
  first: Date;
  last: Date;
}

export interface AppWebhookPage {
  app: { id: string; handle: string; name: string };
  webhook: string;
  /** Whether the reader may give it another address. */
  manages: boolean;
  /** False: the reader isn't in the app's audience, and what its code said is left out. */
  readsAll: boolean;
  /** Null: the approval was taken back, and its address answers nobody. */
  approvedAt: Date | null;
  /** How the live Version has it. Null: it has none of the name, and the address answers nobody. */
  declared: {
    methods: string[];
    /** Those its code answers by itself. */
    respond: string[];
    check: AppWebhookCheck;
    /** The header its repeats are known by. */
    deliveryId: string | null;
    maxBytes: number;
  } | null;
  standing: AppState;
  /** Since when it is paused, for its calls kept failing. */
  pausedAt: Date | null;
  /** Calls that are kept and not handled yet. */
  waiting: number;
  halted: { count: number; groups: AppHaltedCalls[] };
  lastCallAt: Date | null;
}

async function readable(db: Database, asking: AskingWebhook) {
  const reader = await activityReader(db, asking);
  const [webhook] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.appId, reader.app.id), eq(webhooks.name, asking.webhook)));
  if (!webhook) throw new NotFoundError("The app has no such webhook", "workspace_app.no_webhook");
  return { ...reader, webhook };
}

export async function appWebhookPage(db: Database, asking: AskingWebhook): Promise<AppWebhookPage> {
  const { app, webhook, manages, readsAll } = await readable(db, asking);
  const its = eq(calls.webhookId, webhook.id);
  const [[now], waiting, groups, [last]] = await Promise.all([
    db
      .select({ version: workspaceAppVersions, ...stateColumns() })
      .from(workspaceApps)
      .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
      .where(eq(workspaceApps.id, app.id)),
    db.$count(calls, and(its, eq(calls.state, "kept"))),
    db
      .select({
        what: sql<string>`${calls.what}`,
        why: sql<string>`${calls.why}`,
        error: sql<schema.WorkspaceAppStepError | null>`(array_agg(${calls.error} order by ${calls.id} desc))[1]`,
        count: sql<number>`count(*)::int`,
        first: sql<Date>`min(${calls.receivedAt})`.mapWith(calls.receivedAt),
        last: sql<Date>`max(${calls.receivedAt})`.mapWith(calls.receivedAt),
      })
      .from(calls)
      .where(and(its, eq(calls.state, "halted")))
      .groupBy(calls.what, calls.why)
      .orderBy(desc(sql`count(*)`), calls.what),
    db.select({ at: calls.receivedAt }).from(calls).where(its).orderBy(desc(calls.id)).limit(1),
  ]);
  if (!now) throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
  const declared = now.version && webhookOf(versionOf(now.version).declaration, webhook.name);
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    webhook: webhook.name,
    manages,
    readsAll,
    approvedAt: webhook.approvedAt,
    declared: declared
      ? {
          methods: declared.methods,
          respond: declared.respond,
          check: checkOf(declared.signature, webhook),
          deliveryId: declared.deliveryId?.header ?? null,
          maxBytes: webhookBodyBytes(declared),
        }
      : null,
    standing: stateOf(now),
    pausedAt: webhook.pausedAt,
    waiting,
    halted: {
      count: groups.reduce((sum, { count }) => sum + count, 0),
      groups: groups
        .slice(0, GROUPS_SHOWN)
        .map(({ error, ...group }) => ({ ...group, failure: error && failureShown(error, readsAll) })),
    },
    lastCallAt: last?.at ?? null,
  };
}

/** A line of the record. Those the platform answered alike within one minute are one, `times` of them. */
export type AppWebhookCallLine = Pick<
  WebhookCall,
  "id" | "state" | "method" | "status" | "times" | "ms" | "attempts" | "why" | "receivedAt" | "endedAt"
> & { failure: AppFailureShown | null; bytes: number; dueAt: Date | null };

/** The newest first. `before`: the last one's id of the page before. */
export async function appWebhookCalls(
  db: Database,
  asking: AskingWebhook,
  before?: string,
): Promise<{ calls: AppWebhookCallLine[]; next: string | null }> {
  const { webhook, readsAll } = await readable(db, asking);
  const rows = await db
    .select({
      ...{ id: calls.id, state: calls.state, method: calls.method, status: calls.status, times: calls.times },
      ...{ ms: calls.ms, attempts: calls.attempts, why: calls.why, error: calls.error, bytes: calls.bodyBytes },
      ...{ receivedAt: calls.receivedAt, endedAt: calls.endedAt, dueAt: calls.dueAt },
    })
    .from(calls)
    .where(and(eq(calls.webhookId, webhook.id), before && UUID.test(before) ? lt(calls.id, before) : undefined))
    .orderBy(desc(calls.id))
    .limit(APP_WEBHOOK_CALLS_SHOWN + 1);
  const page = rows.slice(0, APP_WEBHOOK_CALLS_SHOWN);
  return {
    calls: page.map(({ error, ...line }) => ({ ...line, failure: error && failureShown(error, readsAll) })),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}
