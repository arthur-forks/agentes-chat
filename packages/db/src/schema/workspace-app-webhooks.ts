import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";
import type { WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/*
 * A Workspace app's App webhooks (ADR 0406 §3 to §5): the address each one has, and the calls outside services made to it.
 */

const bytea = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/**
 * One webhook of an app, by the name its code gives it, from when a person first approved it. It is the app's for good: a
 * Version that doesn't declare it leaves it here, with its address.
 */
export const workspaceAppWebhooks = pgTable(
  "workspace_app_webhooks",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    name: text().notNull(),
    /** Its address's token is this, signed with the server's secret (`crypto.ts`). Another one makes another address. */
    keyId: uuid().notNull(),
    /** The methods a person approved, and whether calls with no signature the platform checks were too. */
    methods: text().array().notNull(),
    unsigned: boolean().notNull().default(false),
    /** Null: the approval was taken back, and its address answers nobody. */
    approvedAt: timestamp({ withTimezone: true }),
    approvedByUserId: text(),
    /** The secret the platform made for it (`generated()`), sealed. A person saw it once. */
    secretCiphertext: text(),
    wrappedDataKey: text(),
    kekId: text(),
    secretMadeAt: timestamp({ withTimezone: true }),
    /** Its calls kept failing: they are kept, and none is handled until a person resumes it. */
    pausedAt: timestamp({ withTimezone: true }),
    /** How many of its calls are judged so far, and how many were as it was last resumed: a row of five starts after those. */
    judged: integer().notNull().default(0),
    resumedFrom: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_webhooks_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhooks_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhooks_approved_by_fk",
      columns: [t.approvedByUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    unique("workspace_app_webhooks_name").on(t.appId, t.name),
    unique("workspace_app_webhooks_key").on(t.keyId),
    index("workspace_app_webhooks_org").on(t.orgId),
  ],
);

/**
 * What became of a call. `kept` waits for its handler or is being handled. `answering`: the app's code answers it now, and
 * `answered` or `unanswered` is how that ended. `refused`: the platform's, before any code ran. `repeat`: its delivery was
 * known already.
 */
export type WorkspaceAppWebhookCallState =
  | "kept"
  | "handled"
  | "halted"
  | "discarded"
  | "answering"
  | "answered"
  | "unanswered"
  | "refused"
  | "repeat";

/**
 * A call to a webhook: the facts of it, and never its path, its query, a header or a word of its body. Those refused in one
 * minute for one reason are one row, for whoever has the address could write as many as they like.
 */
export const workspaceAppWebhookCalls = pgTable(
  "workspace_app_webhook_calls",
  {
    /** In the order they came: a UUIDv7. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    webhookId: uuid().notNull(),
    state: text().$type<WorkspaceAppWebhookCallState>().notNull(),
    /** A word of a list: an outside service may write any. */
    method: text().notNull(),
    /** What the service was answered. */
    status: integer().notNull(),
    /** What it takes here while it is kept: its body, and its path, query and headers. */
    bytes: bigint({ mode: "number" }).notNull(),
    /** Its body's own. */
    bodyBytes: bigint({ mode: "number" }).notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull(),
    /** Null: it is still to be handled, or decided on. */
    endedAt: timestamp({ withTimezone: true }),
    /** How long the app's code took with it, its last try. */
    ms: integer(),
    /** Of a refused one: how many this row stands for, and the minute they came in. */
    times: integer().notNull().default(1),
    minute: timestamp({ withTimezone: true }),
    /** Why it was refused, wasn't answered or is Halted, as a word of a list in the code. */
    why: text(),
    /** What its handler last said, masked. */
    error: jsonb().$type<WorkspaceAppStepError>(),
    /** A digest of its delivery id, while a repeat of it is to be known. */
    delivery: text(),
    /** It came as the app could run: it goes ahead of what was kept while the app was stopped. */
    live: boolean().notNull().default(true),
    attempts: integer().notNull().default(0),
    /** Not before then. */
    dueAt: timestamp({ withTimezone: true }),
    /** Since when it has one of the app's places, and which try of it runs. */
    queuedAt: timestamp({ withTimezone: true }),
    claim: uuid(),
    haltedAt: timestamp({ withTimezone: true }),
    remindedAt: timestamp({ withTimezone: true }),
    /** What went wrong, alike for calls that are Halted for the same: they are shown and decided on together. */
    what: text(),
    /** Whether it failed, or all it started Halted: null while that isn't known. The last five of its webhook make a pause. */
    failed: boolean(),
    /** Its place among the webhook's calls that are judged. */
    judged: integer(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_webhook_calls_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhook_calls_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhook_calls_webhook_fk",
      columns: [t.webhookId],
      foreignColumns: [workspaceAppWebhooks.id],
    }).onDelete("cascade"),
    uniqueIndex("workspace_app_webhook_calls_delivery")
      .on(t.webhookId, t.delivery)
      .where(sql`${t.delivery} is not null`),
    uniqueIndex("workspace_app_webhook_calls_minute")
      .on(t.webhookId, t.minute, t.why, t.method)
      .where(sql`${t.minute} is not null`),
    index("workspace_app_webhook_calls_listed").on(t.webhookId, t.id),
    index("workspace_app_webhook_calls_line")
      .on(t.webhookId, t.live, t.id)
      .where(sql`${t.state} = 'kept' and ${t.queuedAt} is null`),
    index("workspace_app_webhook_calls_places").on(t.appId, t.live).where(sql`${t.queuedAt} is not null`),
    index("workspace_app_webhook_calls_due").on(t.dueAt).where(sql`${t.state} = 'kept' and ${t.queuedAt} is null`),
    index("workspace_app_webhook_calls_halted").on(t.appId, t.webhookId).where(sql`${t.state} = 'halted'`),
    index("workspace_app_webhook_calls_halted_since").on(t.haltedAt).where(sql`${t.state} = 'halted'`),
    index("workspace_app_webhook_calls_judged").on(t.webhookId, t.judged).where(sql`${t.judged} is not null`),
    index("workspace_app_webhook_calls_unjudged").on(t.id).where(sql`${t.state} = 'handled' and ${t.failed} is null`),
    index("workspace_app_webhook_calls_ended").on(t.appId, t.endedAt),
    index("workspace_app_webhook_calls_org").on(t.orgId),
  ],
);

/**
 * What a kept call brought, in a table of its own so that no list or sweep reads it. The row goes as the call is handled or
 * discarded.
 */
export const workspaceAppWebhookBodies = pgTable(
  "workspace_app_webhook_bodies",
  {
    callId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    /** Its path, query, headers and delivery id, as JSON: `jsonb` takes no NUL, and a query may hold one. */
    told: text().notNull(),
    body: bytea().notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_webhook_bodies_call_fk",
      columns: [t.callId],
      foreignColumns: [workspaceAppWebhookCalls.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhook_bodies_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_webhook_bodies_org").on(t.orgId),
  ],
);

/** How many calls of an app have their body kept now and what they take, changed with each, so that nothing counts them. */
export const workspaceAppWebhookRoom = pgTable(
  "workspace_app_webhook_room",
  {
    appId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    calls: integer().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_webhook_room_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_webhook_room_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_webhook_room_org").on(t.orgId),
  ],
);
