import { sql } from "drizzle-orm";
import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { artifacts } from "./storage";
import { organizations } from "./tenancy";
import type { WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/*
 * What a Workspace app posted in channels (ADR 0409 §10), and what was said where it hears that its code is still to be told
 * (ADR 0406 §6), with the places that were taken back from it.
 */

/** One message an app posted. It stays when the app goes, and so does this: it says whose the message was. */
export const workspaceAppPosts = pgTable(
  "workspace_app_posts",
  {
    /** The message's own id. No key to it: `messages` is partitioned. */
    messageId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    /** Null: the app was deleted. */
    appId: uuid(),
    /** The app's name as it posted, and the last one it had once it was deleted (the trigger `workspace_app_posts_named`). */
    appName: text().notNull(),
    channelId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** The app took it back. */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_posts_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_posts_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("set null"),
    // How many it posted this minute and this day.
    index("workspace_app_posts_app").on(t.appId, t.createdAt),
    index("workspace_app_posts_org").on(t.orgId),
  ],
);

/** A file on such a message: a copy of one of the app's own, a file of the channel from then on (ADR 0415 §7). */
export const workspaceAppPostedFiles = pgTable(
  "workspace_app_posted_files",
  {
    artifactId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    messageId: uuid().notNull(),
    /** Where the app had it, and what was in it then: an edit that names the same one copies nothing again. */
    path: text().notNull(),
    sha256: text().notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_posted_files_artifact_fk",
      columns: [t.artifactId],
      foreignColumns: [artifacts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_posted_files_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_posted_files_post_fk",
      columns: [t.messageId],
      foreignColumns: [workspaceAppPosts.messageId],
    }).onDelete("cascade"),
    index("workspace_app_posted_files_message").on(t.messageId),
    index("workspace_app_posted_files_org").on(t.orgId),
  ],
);

/**
 * A message an app's code is still to be told of: only which one, written by the trigger `workspace_app_hear` in the
 * transaction that wrote the message, and gone once the code took it. Which of the app's places it came through is looked
 * up as it is told.
 */
export const workspaceAppHeard = pgTable(
  "workspace_app_heard",
  {
    // No key to the workspace: a trigger may write one while the workspace is being deleted.
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    messageId: uuid().notNull(),
    channelId: uuid().notNull(),
    /** The message its thread is under, and when it was said: with the channel, what says which ways it came. */
    threadId: uuid(),
    saidAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Null: it is new to the app. */
    change: text().$type<"edited" | "deleted">(),
    /** When it was said or last changed: too long ago, it is let go of. */
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Another each time it changes: a try that began before that took what it was then. */
    rev: integer().notNull().default(1),
    /** Tries that failed, and not before when the next one is. */
    attempts: integer().notNull().default(0),
    dueAt: timestamp({ withTimezone: true }),
    /** Since when it has one of the app's places, and which try of it runs. */
    queuedAt: timestamp({ withTimezone: true }),
    claim: uuid(),
  },
  (t) => [
    primaryKey({ name: "workspace_app_heard_pk", columns: [t.appId, t.messageId] }),
    foreignKey({
      name: "workspace_app_heard_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    index("workspace_app_heard_waiting").on(t.appId, t.channelId, t.at).where(sql`${t.queuedAt} is null`),
    index("workspace_app_heard_places").on(t.appId).where(sql`${t.queuedAt} is not null`),
    index("workspace_app_heard_at").on(t.at),
    index("workspace_app_heard_org").on(t.orgId),
  ],
);

/** How an app's message handler does: none until one of its tries ran out. */
export const workspaceAppHearing = pgTable(
  "workspace_app_hearing",
  {
    appId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    /** Messages it kept failing on, each skipped for good. */
    skipped: integer().notNull().default(0),
    /** How many of them since one went well or a person resumed it, when the last was, and what it failed with, masked. */
    failedInARow: integer().notNull().default(0),
    failedAt: timestamp({ withTimezone: true }),
    error: jsonb().$type<WorkspaceAppStepError>(),
    /** Too many in a row: nothing more is told to its code until a person resumes it. */
    pausedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_hearing_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_hearing_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_hearing_failing").on(t.appId).where(sql`${t.failedAt} is not null`),
    index("workspace_app_hearing_org").on(t.orgId),
  ],
);

/**
 * A place that was taken back from an app whose code has a handler for that (ADR 0409 §13): it is still to be told, or kept
 * failing on it. Written by whoever takes it back, in the same transaction, and gone once the code took it.
 */
export const workspaceAppTakenBack = pgTable(
  "workspace_app_taken_back",
  {
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    /** As the app's code called the place. */
    need: text().notNull(),
    takenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Tries that failed, and not before when the next one is. */
    attempts: integer().notNull().default(0),
    dueAt: timestamp({ withTimezone: true }),
    /** Since when it has a job in the outbox, and which try of it runs. */
    queuedAt: timestamp({ withTimezone: true }),
    claim: uuid(),
    /** Its tries ran out, on this Version of the app, with this. Another Version that goes live is told anew. */
    failedAt: timestamp({ withTimezone: true }),
    failedOn: uuid(),
    error: jsonb().$type<WorkspaceAppStepError>(),
  },
  (t) => [
    primaryKey({ name: "workspace_app_taken_back_pk", columns: [t.appId, t.need] }),
    foreignKey({
      name: "workspace_app_taken_back_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_taken_back_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_taken_back_org").on(t.orgId),
  ],
);
