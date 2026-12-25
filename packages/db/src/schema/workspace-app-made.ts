import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { artifacts } from "./storage";
import { organizations } from "./tenancy";
import { wikiPages } from "./wiki";
import { workspaceApps } from "./workspace-apps";

/*
 * What a Workspace app makes in the workspace (ADR 0409 §9): files of the Drive, wiki pages and tasks.
 */

export type WorkspaceAppMakes = "files" | "pages" | "tasks";

/** A kind of thing an app may make: whoever manages the workspace's apps approved it. */
export const workspaceAppMakesReach = pgTable(
  "workspace_app_makes_reach",
  {
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    what: text().$type<WorkspaceAppMakes>().notNull(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "workspace_app_makes_reach_pk", columns: [t.appId, t.what] }),
    index("workspace_app_makes_reach_org").on(t.orgId),
  ],
);

/** Who sees a thing, as its app shared it: everyone, or these people and roles (a task has people alone). */
export interface WorkspaceAppMadeSharing {
  everyone: boolean;
  userIds: string[];
  roleIds: string[];
}

/** One thing an app made. It stays when the app goes, and so does this: it says whose the thing was. */
export const workspaceAppMade = pgTable(
  "workspace_app_made",
  {
    /** The thing's own id. */
    id: uuid().primaryKey(),
    orgId: uuid().notNull(),
    /** Null: the app was deleted. */
    appId: uuid(),
    /** The app's name as it made it, and the last one it had once it was deleted (the trigger `workspace_app_made_named`). */
    appName: text().notNull(),
    /** Which it is. */
    artifactId: uuid(),
    pageId: uuid(),
    /** No key to it: that a task was made and is gone for good is still known. */
    issueId: uuid(),
    /** The person the app gave its task to. */
    assignedTo: text(),
    /** The people it was made for alone. Null: the app's audience. */
    people: text().array(),
    /**
     * Who sees it as the app last left it: a thing whose sharing is no longer this one is a person's to share, `theirs`, and
     * then this is who still has it from the app. Null: whoever reads the channel its task is in.
     */
    sharedAs: jsonb().$type<WorkspaceAppMadeSharing>(),
    /** Somebody chose who sees it since. For good: that it is the app's audience again some day says nothing. */
    theirs: boolean().notNull().default(false),
    /** The audience it was last shared by, in short: with another one now, it is to be shared anew. */
    settledAs: text(),
    /** When its task last changed with nobody but the app having touched it. One that changed later is somebody else's too. */
    leftAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_made_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_made_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("set null"),
    foreignKey({
      name: "workspace_app_made_artifact_fk",
      columns: [t.artifactId],
      foreignColumns: [artifacts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_made_page_fk",
      columns: [t.pageId],
      foreignColumns: [wikiPages.id],
    }).onDelete("cascade"),
    check("workspace_app_made_one", sql`num_nonnulls(${t.artifactId}, ${t.pageId}, ${t.issueId}) = 1`),
    uniqueIndex("workspace_app_made_artifact").on(t.artifactId).where(sql`${t.artifactId} is not null`),
    uniqueIndex("workspace_app_made_page").on(t.pageId).where(sql`${t.pageId} is not null`),
    uniqueIndex("workspace_app_made_issue").on(t.issueId).where(sql`${t.issueId} is not null`),
    index("workspace_app_made_app").on(t.appId, t.id),
    index("workspace_app_made_org").on(t.orgId),
  ],
);

/** What one app wrote of these this minute, and made this day (UTC): one row an app, held by whatever counts one more. */
export const workspaceAppMadeCounts = pgTable(
  "workspace_app_made_counts",
  {
    appId: uuid()
      .primaryKey()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    minute: timestamp({ withTimezone: true }).notNull(),
    written: integer().notNull(),
    day: timestamp({ withTimezone: true }).notNull(),
    made: integer().notNull(),
  },
  (t) => [index("workspace_app_made_counts_org").on(t.orgId)],
);
