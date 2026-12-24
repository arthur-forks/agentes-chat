import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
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
import { channels } from "./chat";
import { artifacts, driveFolders } from "./storage";
import { organizations } from "./tenancy";
import { workspaceApps } from "./workspace-apps";

/** Postgres's 64-bit transaction id, read back as its decimal text. */
const xid8 = customType<{ data: string }>({ dataType: () => "xid8" });

export type WorkspaceAppPlaceKind = "channel" | "folder" | "wiki";
/** `private`: its channel turned private since. `gone`: its channel was archived or deleted, or its folder deleted. */
export type WorkspaceAppPlaceStop = "private" | "gone";

/**
 * A place of the workspace an app reads or posts in (ADR 0409 §6, §10): what a person bound one of its Needs to. Approved again, it is a
 * new row, and what the app remembered of the one before starts over.
 */
export const workspaceAppBoundPlaces = pgTable(
  "workspace_app_bound_places",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** As the app's code calls it. */
    need: text().notNull(),
    kind: text().$type<WorkspaceAppPlaceKind>().notNull(),
    channelId: uuid(),
    folderId: uuid().references(() => driveFolders.id, { onDelete: "set null" }),
    /** Of the Drive: the files everyone in the workspace sees, whatever their folder. */
    everywhere: boolean().notNull().default(false),
    /** A channel: what was said before it was approved too. */
    withHistory: boolean().notNull().default(false),
    /** The app asked for the history, whatever the person gave it. */
    askedHistory: boolean().notNull().default(false),
    /** Approved as the private channel it was, by a member of it. */
    asPrivate: boolean().notNull().default(false),
    /** Without its history, only what was made from here on is read. `infinity`: a channel it reads nothing of. */
    readsFrom: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Of a channel: it posts there since then, and hears what was answered to its posts from then on. Null: it doesn't. */
    postsFrom: timestamp({ withTimezone: true }),
    /** What was said there and never told to its code, for the app was stopped too long: it hears of that with the next message. */
    gap: boolean().notNull().default(false),
    /** Every transaction from here on saw this row, so what it changed was noted (`workspace_app_touched`). */
    settledXact: xid8(),
    stopped: text().$type<WorkspaceAppPlaceStop>(),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_bound_places_need").on(t.appId, t.need),
    foreignKey({
      name: "workspace_app_bound_places_channel_fk",
      columns: [t.orgId, t.channelId],
      foreignColumns: [channels.orgId, channels.id],
    }).onDelete("cascade"),
    index().on(t.orgId, t.kind),
    index().on(t.channelId),
    index().on(t.folderId),
  ],
);

/**
 * What of a place was made, changed or taken out since it was bound, once an item, written by the triggers of migration
 * `workspace_apps` in the transaction that did it. An app is told of it by `xact`, never by a clock (ADR 0409 §6, "What changed").
 */
export const workspaceAppTouched = pgTable(
  "workspace_app_touched",
  {
    // No key to the workspace: a trigger may write one while the workspace is being deleted.
    orgId: uuid().notNull(),
    placeId: uuid()
      .notNull()
      .references(() => workspaceAppBoundPlaces.id, { onDelete: "cascade" }),
    kind: text().$type<"message" | "task" | "file" | "page">().notNull(),
    itemId: uuid().notNull(),
    xact: xid8().notNull().default(sql`pg_current_xact_id()`),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.placeId, t.kind, t.itemId] }),
    index().on(t.placeId, t.kind, t.xact, t.itemId),
    index().on(t.at),
    index().on(t.orgId),
  ],
);

/** A file of the Drive somebody shared with an app, to view (ADR 0409 §6). It counts while the app reads some of the Drive. */
export const workspaceAppSharedFiles = pgTable(
  "workspace_app_shared_files",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    artifactId: uuid()
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    sharedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    sharedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.artifactId] }), index().on(t.artifactId), index().on(t.orgId)],
);

/**
 * A file that is, or ever was, on a message of a confidential thread (ADR 0190), or was made in one: no app reads it,
 * wherever it goes since. Written by the triggers of the migration `workspace_apps` on every server, whether an app reads there or not.
 */
export const workspaceAppSealedFiles = pgTable(
  "workspace_app_sealed_files",
  {
    artifactId: uuid()
      .primaryKey()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
  },
  (t) => [index().on(t.orgId)],
);

/** How many times an app read each of its places in a day (UTC), never what (ADR 0409 §14). */
export const workspaceAppReadDays = pgTable(
  "workspace_app_read_days",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** Its Need. Empty: a read of no one place, as a search is. */
    need: text().notNull(),
    day: date({ mode: "string" }).notNull(),
    reads: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.appId, t.day, t.need] }), index().on(t.orgId), index().on(t.day)],
);
