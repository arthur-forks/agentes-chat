import { sql } from "drizzle-orm";
import {
  bigint,
  customType,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";
import { workspaceApps } from "./workspace-apps";

/*
 * App files (ADR 0415): what a Workspace app keeps by path, apart from the Drive. What its Versions are made of is
 * `workspace_app_files`, another thing.
 */

/** Compared by its bytes, whatever the database's own order: a prefix is then a range of an index. */
const pathText = customType<{ data: string }>({ dataType: () => 'text collate "C"' });

/**
 * `writing`: its bytes are on their way, and nobody sees it. `live`: the file at its path. `dropped`: nobody finds it any
 * more, and its bytes go once `drop_after` has passed. One whose app is gone is dropped too, whatever it says.
 */
export type WorkspaceAppStoredFileState = "writing" | "live" | "dropped";

export const workspaceAppStoredFiles = pgTable(
  "workspace_app_stored_files",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    /** Null: the app was deleted. The row stays until its bytes are gone, for nothing else says where they are. */
    appId: uuid(),
    path: pathText().notNull(),
    state: text().$type<WorkspaceAppStoredFileState>().notNull(),
    /** While it is being written, the room kept for it. */
    size: bigint({ mode: "number" }).notNull(),
    contentType: text().notNull(),
    /** Of a picture or a video, read from its bytes. */
    width: integer(),
    height: integer(),
    sha256: text().notNull(),
    /** Its CRC-32, which a zip says of it before its bytes. */
    crc: bigint({ mode: "number" }).notNull(),
    /** Null: platform storage, as on `artifact_versions`. */
    storageConfigId: uuid(),
    blobKey: text().notNull(),
    /** Who sends it, or sent it, with a File picker (ADR 0415 §5). Null: the app's code wrote it, or their account is gone. */
    pickedByUserId: text(),
    /** What the store calls the write in parts it is in. Null: it is in one piece, or none came yet. */
    storeUploadId: text(),
    partSize: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When the last of its bytes came. */
    beatAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    dropAfter: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_stored_files_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_stored_files_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("set null"),
    foreignKey({
      name: "workspace_app_stored_files_picked_fk",
      columns: [t.pickedByUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    uniqueIndex("workspace_app_stored_files_path").on(t.appId, t.path).where(sql`${t.state} = 'live'`),
    index("workspace_app_stored_files_writing").on(t.orgId, t.beatAt).where(sql`${t.state} = 'writing'`),
    index("workspace_app_stored_files_dropped").on(t.dropAfter).where(sql`${t.state} = 'dropped'`),
    index("workspace_app_stored_files_left").on(t.id).where(sql`${t.appId} is null`),
    index("workspace_app_stored_files_picked").on(t.pickedByUserId).where(sql`${t.pickedByUserId} is not null`),
    index("workspace_app_stored_files_org").on(t.orgId, t.storageConfigId),
  ],
);

/** How many files an app has and what they take, changed with each, so that nothing counts them. */
export const workspaceAppStoredTotals = pgTable(
  "workspace_app_stored_totals",
  {
    appId: uuid().primaryKey(),
    orgId: uuid().notNull(),
    files: integer().notNull().default(0),
    /** On this server's storage, and in the workspace's own buckets. */
    platformBytes: bigint({ mode: "number" }).notNull().default(0),
    ownBytes: bigint({ mode: "number" }).notNull().default(0),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_stored_totals_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_stored_totals_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_stored_totals_org").on(t.orgId),
  ],
);

/** What an app wrote in an hour: replaced and deleted since or not, what was written stays written. */
export const workspaceAppStoredHours = pgTable(
  "workspace_app_stored_hours",
  {
    appId: uuid().notNull(),
    hour: timestamp({ withTimezone: true }).notNull(),
    orgId: uuid().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    /** Of those, the ones on this server's storage: they count in the workspace's uploads a day. */
    platformBytes: bigint({ mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.hour] }),
    foreignKey({
      name: "workspace_app_stored_hours_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_stored_hours_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_stored_hours_org").on(t.orgId, t.hour),
  ],
);
