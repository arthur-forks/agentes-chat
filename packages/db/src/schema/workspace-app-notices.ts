import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { notifications } from "./notifications";
import { organizationMembers, organizations } from "./tenancy";
import { workspaceApps } from "./workspace-apps";

/** A notification as a Workspace app raised it (ADR 0409 §11). Its words are the app's own. */
export interface WorkspaceAppNotice {
  to: "audience" | { person: string } | { level: "use" | "edit" };
  title: string;
  line?: string;
  /** A path inside the app. */
  link?: string;
  waits: boolean;
  /** The key was resolved just before, and no inbox said so yet: what it was is cleared first, and this is news. */
  anew?: boolean;
  /** The person whose use of the app raised it, where there is one. */
  by?: string;
}

/**
 * What an app asked last of each of its keys, until every inbox says so (job `workspace_app.notice`): one that was
 * raised or resolved again meanwhile takes the place of the one before.
 */
export const workspaceAppNotices = pgTable(
  "workspace_app_notices",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** A digest of the app's own key. */
    key: text().notNull(),
    /** Of this asking: whatever works on an older one stops. */
    asked: uuid().notNull(),
    /** Null: the key was resolved. */
    notice: jsonb().$type<WorkspaceAppNotice>(),
    at: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.key] }), index().on(t.orgId)],
);

/** What a person has of one app's notifications: whether they muted it, what it sent them today and its last push. */
export const workspaceAppNoticePeople = pgTable(
  "workspace_app_notice_people",
  {
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    mutedAt: timestamp({ withTimezone: true }),
    /** The day the two counts are of, in UTC (ADR 0413 §2). */
    day: text(),
    /** New ones that only inform, and new ones that wait on the person. */
    informs: integer().notNull().default(0),
    waits: integer().notNull().default(0),
    /** When their devices, and the apps they have open, were last told of one. */
    pushedAt: timestamp({ withTimezone: true }),
    alertedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.userId] }),
    // Whoever leaves the workspace takes it with them.
    foreignKey({
      name: "workspace_app_notice_people_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
  ],
);

/** The keys that one merged notification stands for, past the day's count. */
export const workspaceAppNoticeMore = pgTable(
  "workspace_app_notice_more",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    notificationId: uuid()
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    key: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.notificationId, t.key] }), index().on(t.appId, t.key), index().on(t.orgId)],
);

/** The people beyond its audience an app may notify, each approved by a person (ADR 0409 §11). */
export const workspaceAppNoticeOutsiders = pgTable(
  "workspace_app_notice_outsiders",
  {
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.userId] }),
    foreignKey({
      name: "workspace_app_notice_outsiders_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
  ],
);
