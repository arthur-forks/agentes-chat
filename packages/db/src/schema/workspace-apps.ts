import {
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
import { agents } from "./agents";
import { users } from "./auth";
import { organizations } from "./tenancy";

/**
 * A file that Versions of an app are made of (ADR 0403 §5), on the workspace's storage: kept once per app however many
 * of its Versions hold it.
 */
export const workspaceAppFiles = pgTable(
  "workspace_app_files",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid().notNull(),
    sha256: text().notNull(),
    size: integer().notNull(),
    /** Null: platform storage, as on `artifact_versions`. */
    storageConfigId: uuid(),
    blobKey: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.appId, t.sha256), index().on(t.orgId)],
);

/**
 * A Version of a Workspace app (ADR 0403 §5): built, and never changed. Only a build that succeeded has a row. Which one
 * is live is the app's to say.
 */
export const workspaceAppVersions = pgTable(
  "workspace_app_versions",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid().notNull(),
    /** 1, 2, 3 per app. */
    number: integer().notNull(),
    /** The Version its source was changed from. Null: the app's first. */
    baseNumber: integer(),
    /** What it has and needs, read once from its code (ADR 0403 §4). Its shape is `AppDeclaration`. */
    declaration: jsonb().$type<Record<string, unknown>>().notNull(),
    /** The opt-in pieces of the App kit its page imports (ADR 0410 §10). */
    pieces: jsonb().$type<string[]>().notNull(),
    /** Its npm packages that a module of the platform's stands in for (ADR 0402 §12). Their shape is `ReplacedPackage`. */
    replaced: jsonb().$type<{ name: string; version: string | null; askedBy: string[] }[]>().notNull().default([]),
    /** What its bundle runs against (ADR 0402 §13, ADR 0403 §10). */
    protocol: integer().notNull(),
    appPackage: text().notNull(),
    kitMajor: integer(),
    compatibilityDate: text().notNull(),
    compatibilityFlags: jsonb().$type<string[]>().notNull(),
    /** What changed, in its maker's words. */
    message: text().notNull(),
    /** Who made it: a person, or an agent and the person it did it for. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    agentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.appId, t.number), index().on(t.orgId)],
);

/**
 * `source`: as its maker wrote it, the lockfile among it. `package`: an npm package as the registry gave it. The rest is
 * what the build made: the modules a process runs (`program`), the page's script (`page`) and their source maps (`map`).
 */
export type WorkspaceAppFileRole = "source" | "package" | "program" | "page" | "map";

/** Which file stands where in a Version. */
export const workspaceAppVersionFiles = pgTable(
  "workspace_app_version_files",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    versionId: uuid().notNull(),
    role: text().$type<WorkspaceAppFileRole>().notNull(),
    path: text().notNull(),
    fileId: uuid().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.versionId, t.role, t.path] }),
    // Named here: the names made from the columns are longer than PostgreSQL keeps.
    foreignKey({
      name: "workspace_app_version_files_version_fk",
      columns: [t.versionId],
      foreignColumns: [workspaceAppVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_version_files_file_fk",
      columns: [t.fileId],
      foreignColumns: [workspaceAppFiles.id],
    }),
    index().on(t.fileId),
    index().on(t.orgId),
  ],
);
