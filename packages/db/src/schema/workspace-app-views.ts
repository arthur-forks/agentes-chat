import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizationMembers, organizations } from "./tenancy";
import { workspaceApps } from "./workspace-apps";

/** That an app may ask the people who use it for a Lent view (ADR 0409 §7): whoever manages the workspace's apps approved it. */
export const workspaceAppViewReach = pgTable(
  "workspace_app_view_reach",
  {
    appId: uuid()
      .primaryKey()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId)],
);

/**
 * A Lent view (ADR 0409 §7): what one person sees in the workspace, which one app may read in their name. Lent again after
 * it was taken back, it is a new row.
 */
export const workspaceAppViews = pgTable(
  "workspace_app_views",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    /** Also in work the person isn't behind. */
    away: boolean().notNull(),
    /** What was there before it was lent too. */
    withHistory: boolean().notNull(),
    /** Without its history, only what was made from here on is read. */
    readsFrom: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Some message of their channels was never told to the app's code, for the app was stopped too long. */
    gap: boolean().notNull().default(false),
    lentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_views_person").on(t.appId, t.userId),
    foreignKey({
      name: "workspace_app_views_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
    index().on(t.orgId).where(sql`${t.away}`),
  ],
);

export type WorkspaceAppViewPlace = "channel" | "files" | "wiki" | "tasks";
/** What had the app's code read while the person was away. */
export type WorkspaceAppViewStarter = "schedule" | "execution" | "webhook" | "listener" | "event" | "agent";

/**
 * What an app read in one person's name (ADR 0414 §8): how much of each place in a day (UTC), never which. Nobody but that
 * person reads it, and it goes with their membership.
 */
export const workspaceAppViewReads = pgTable(
  "workspace_app_view_reads",
  {
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    day: date({ mode: "string" }).notNull(),
    kind: text().$type<WorkspaceAppViewPlace>().notNull(),
    /** Of a channel: its id. Empty: there is one of it. */
    place: text().notNull().default(""),
    /** Empty: they were using the app. */
    startedBy: text().$type<WorkspaceAppViewStarter | "">().notNull().default(""),
    /** As the app's code calls what started it. */
    startedName: text().notNull().default(""),
    /** The last one of those: an execution, a firing or a kept call. */
    startedId: uuid(),
    reads: integer().notNull(),
    /** Messages, files, pages or tasks. */
    items: integer().notNull(),
    lastAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.userId, t.day, t.kind, t.place, t.startedBy, t.startedName] }),
    foreignKey({
      name: "workspace_app_view_reads_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
    index().on(t.day),
  ],
);
