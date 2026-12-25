import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";
import type { WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/*
 * A Workspace app's Listeners (ADR 0407): the keys the platform keeps running, the lease that keeps one copy of each, and
 * what became of the copies.
 */

/** That an app may keep a Listener running, as a person who manages the apps approved it. */
export const workspaceAppListenerReach = pgTable(
  "workspace_app_listener_reach",
  {
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    name: text().notNull(),
    approvedByUserId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "workspace_app_listener_reach_pk", columns: [t.appId, t.name] }),
    foreignKey({
      name: "workspace_app_listener_reach_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_reach_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_reach_by_fk",
      columns: [t.approvedByUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    index("workspace_app_listener_reach_org").on(t.orgId),
  ],
);

/** Why the next copy starts, as its code reads it (`ListenerReason` of the Authoring package). */
export type WorkspaceAppListenerReason = "started" | "ended" | "killed" | "new_version" | "new_process" | "resumed";

/** Why a key is Halted: its copies kept ending, or its app's process kept being killed at that limit. */
export type WorkspaceAppListenerHalt = "endings" | "memory" | "computing";

/**
 * One key of a Listener, from its first start on. It is to run unless it is stopped or halted, and it runs where its app
 * acts, its live Version declares the Listener and a person approved that.
 */
export const workspaceAppListeners = pgTable(
  "workspace_app_listeners",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    name: text().notNull(),
    /** Empty for a Listener without keys. */
    key: text().notNull(),
    /** Whoever last started it, where a person was behind that call: what its copies connect is theirs to mend. */
    startedByUserId: text(),
    /** The live Version has it. */
    declared: boolean().notNull().default(true),
    /** Stopped on purpose then: by a person, whose word no code lifts, or by the app's own code, and its words why. */
    stoppedAt: timestamp({ withTimezone: true }),
    stoppedBy: text().$type<"person" | "app">(),
    stopReason: text(),
    /** Of a test of a Version alone: when the platform stops it, unless somebody starts it again (ADR 0412 §6). */
    endsAt: timestamp({ withTimezone: true }),
    /** The platform gave it up then: its copies kept ending, or its app's process kept being killed at this limit. */
    haltedAt: timestamp({ withTimezone: true }),
    haltedFor: text().$type<WorkspaceAppListenerHalt>(),
    /** Its owner was reminded of it. */
    remindedAt: timestamp({ withTimezone: true }),
    /** When its next copy starts, and why. Null while one runs, and while none is to. */
    dueAt: timestamp({ withTimezone: true }),
    startsFor: text().$type<WorkspaceAppListenerReason>().notNull().default("started"),
    /** Its copies that ended by themselves one after another, none having lasted. */
    endedInARow: integer().notNull().default(0),
    /** A person has the copy that runs end and another start. */
    restarts: boolean().notNull().default(false),
    /**
     * The server that runs its copy, until when that is so if it says no more, and which copy it is: one more each time.
     * Whatever a copy asks carries its generation, and is refused once this row says another, or no holder.
     */
    generation: bigint({ mode: "number" }).notNull().default(0),
    holder: uuid(),
    leaseUntil: timestamp({ withTimezone: true }),
    /** Of the copy that runs: its Version, since when its server has it, and since when its code runs. */
    versionId: uuid(),
    claimedAt: timestamp({ withTimezone: true }),
    upAt: timestamp({ withTimezone: true }),
    /** The copy's own line, cleaned. */
    status: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_listeners_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listeners_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listeners_started_by_fk",
      columns: [t.startedByUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    unique("workspace_app_listeners_key").on(t.appId, t.name, t.key),
    index("workspace_app_listeners_due").on(t.dueAt).where(sql`${t.dueAt} is not null`),
    // Without the lease's end, so that a renewal touches no index.
    index("workspace_app_listeners_held").on(t.holder).where(sql`${t.holder} is not null`),
    index("workspace_app_listeners_ends").on(t.endsAt).where(sql`${t.endsAt} is not null`),
    index("workspace_app_listeners_halted").on(t.appId).where(sql`${t.haltedAt} is not null`),
    index("workspace_app_listeners_org").on(t.orgId),
  ],
);

/** One copy that ended. */
export const workspaceAppListenerEndings = pgTable(
  "workspace_app_listener_endings",
  {
    /** In the order they ended: a UUIDv7. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    listenerId: uuid().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }).notNull(),
    /** A word of the list in the code (`APP_LISTENER_ENDS`). */
    reason: text().notNull(),
    /** What the app's code said as it stopped itself, cleaned. */
    said: text(),
    /** What it failed with, masked. */
    error: jsonb().$type<WorkspaceAppStepError>(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_listener_endings_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_endings_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_endings_listener_fk",
      columns: [t.listenerId],
      foreignColumns: [workspaceAppListeners.id],
    }).onDelete("cascade"),
    index("workspace_app_listener_endings_listed").on(t.listenerId, t.id),
    index("workspace_app_listener_endings_ended").on(t.endedAt),
    index("workspace_app_listener_endings_app").on(t.appId),
    index("workspace_app_listener_endings_org").on(t.orgId),
  ],
);

/** What a key's copies wrote to the console, some lines at a time, cleaned. */
export const workspaceAppListenerLogs = pgTable(
  "workspace_app_listener_logs",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    listenerId: uuid().notNull(),
    /** The Version that ran: its lines name places of what was built of it. */
    versionId: uuid(),
    at: timestamp({ withTimezone: true }).notNull(),
    lines: jsonb().$type<{ level: "debug" | "info" | "warn" | "error"; text: string; at: string }[]>().notNull(),
    bytes: integer().notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_listener_logs_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_logs_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_logs_listener_fk",
      columns: [t.listenerId],
      foreignColumns: [workspaceAppListeners.id],
    }).onDelete("cascade"),
    index("workspace_app_listener_logs_listed").on(t.listenerId, t.id),
    index("workspace_app_listener_logs_app").on(t.appId, t.id),
    index("workspace_app_listener_logs_at").on(t.at),
    index("workspace_app_listener_logs_org").on(t.orgId),
  ],
);

/**
 * A message on its way to a copy that another server process runs, for as long as its sender waits (ADR 0407 §5). Nothing
 * is queued here: one nobody waits for any more is dropped.
 */
export const workspaceAppListenerSends = pgTable(
  "workspace_app_listener_sends",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    listenerId: uuid().notNull(),
    holder: uuid().notNull(),
    /** As JSON, both. */
    message: text().notNull(),
    answer: text(),
    /** Its copy has it. */
    takenAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_listener_sends_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_listener_sends_listener_fk",
      columns: [t.listenerId],
      foreignColumns: [workspaceAppListeners.id],
    }).onDelete("cascade"),
    index("workspace_app_listener_sends_waiting").on(t.holder).where(sql`${t.takenAt} is null`),
    index("workspace_app_listener_sends_listener").on(t.listenerId),
    index("workspace_app_listener_sends_made").on(t.createdAt),
    index("workspace_app_listener_sends_org").on(t.orgId),
  ],
);
