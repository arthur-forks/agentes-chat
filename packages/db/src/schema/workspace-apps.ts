import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { channels } from "./chat";
import { organizationMembers, organizations, orgRoles } from "./tenancy";
import { vaultItems } from "./vault";
import type { AppSignIn } from "./workspace-app-sign-in";

/**
 * An app a workspace's agents build (ADR 0401). What it is called, does and needs is its Versions' to say
 * (`workspace_app_versions.declaration`); this row says whose it is and which Version is live.
 */
export const workspaceApps = pgTable(
  "workspace_apps",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Before its tools' names and in its address: letters, digits and dashes, one of a kind in the workspace. */
    handle: text().notNull(),
    /** The live Version's name, and what it was asked for as until one is. */
    name: text().notNull(),
    /** Always a person (ADR 0401 §2). Null: their account is gone. */
    ownerUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** The agent that last built it. */
    builderAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    /** Null: none is live yet. */
    liveVersionId: uuid().references((): AnyPgColumn => workspaceAppVersions.id, { onDelete: "set null" }),
    /** Its new Versions go live as they are built though others use it, as its owner chose (ADR 0401 §6). */
    goesLiveAlone: boolean().notNull().default(false),
    /** A person paused it (ADR 0401 §7), beside whatever else pauses it: it stays so when the rest is over. */
    pausedAt: timestamp({ withTimezone: true }),
    pausedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** The platform paused it, for its code kept being ended at a limit. Until a person resumes it. */
    killedAt: timestamp({ withTimezone: true }),
    /** Its Listeners were halted for the kills until then (ADR 0407 §6): so many more, and the app is paused. */
    listenersHaltedAt: timestamp({ withTimezone: true }),
    /** A person resumed it: no kill before that counts any more. */
    resumedAt: timestamp({ withTimezone: true }),
    /** Its owner left while only they used it. Until its new owner, or whoever manages the apps, resumes it. */
    ownerLeftAt: timestamp({ withTimezone: true }),
    /**
     * Which app it is wherever its App package goes (ADR 0403 §11): made at random with the app, and kept by every copy, so
     * that a newer App package of it is known. It names nothing of this workspace, and a file may claim any.
     */
    originId: uuid().notNull().defaultRandom(),
    archivedAt: timestamp({ withTimezone: true }),
    archivedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** An App hold (ADR 0414 §10): the operator stopped it, and nobody in the workspace lets it go. */
    operatorHoldAt: timestamp({ withTimezone: true }),
    /** The operator's own: the workspace never reads it. */
    operatorHoldReason: text(),
    /** Whether the app's owner and whoever manages the workspace's apps were told. Null while it isn't held. */
    operatorHoldNotice: text().$type<"shown" | "silent">(),
    /**
     * A person deleted it (ADR 0414 §6). It is Archived from then on, nobody finds it, and the row stays until all of the
     * app is gone, in steps (`workspace-apps/deletion`).
     */
    deletedAt: timestamp({ withTimezone: true }),
    /** With `deletedAt`: nothing of it is taken away before then, while its own code logs out of the services it uses. */
    eraseFrom: timestamp({ withTimezone: true }),
    /** The platform's reasons it is paused for that were written down and told already (`notePauses`). */
    notedPauses: jsonb().$type<string[]>().notNull().default([]),
    /**
     * This row is no app but a Version of that one being tried (ADR 0412 §5): `live_version_id` is the Version, and all that
     * hangs on this row is the test's own data. Nobody finds it as an app (`isThereSql`), and it goes as an app does.
     */
    testOf: uuid().references((): AnyPgColumn => workspaceApps.id, { onDelete: "cascade" }),
    /** Of a test: when a run of it last began. */
    testUsedAt: timestamp({ withTimezone: true }),
    /**
     * Its App conversation (ADR 0412 §12): a channel of kind `app` and the thread root in it, made on first use. No foreign
     * key to the root (`messages` is partitioned).
     */
    conversationChannelId: uuid().references((): AnyPgColumn => channels.id, { onDelete: "set null" }),
    conversationRootId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.orgId, t.handle),
    index().on(t.orgId, t.ownerUserId),
    index("workspace_apps_held").on(t.orgId).where(sql`${t.operatorHoldAt} is not null`),
    // One test for each Version. One that is on its way out is none any more.
    uniqueIndex("workspace_apps_test")
      .on(t.testOf, t.liveVersionId)
      .where(sql`${t.testOf} is not null and ${t.deletedAt} is null`),
    uniqueIndex("workspace_apps_conversation").on(t.conversationChannelId),
  ],
);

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
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    sha256: text().notNull(),
    size: integer().notNull(),
    /** Null: platform storage, as on `artifact_versions`. */
    storageConfigId: uuid(),
    blobKey: text().notNull(),
    /**
     * When the storage was found without it, or with something else in its place, as after a restore of the database alone
     * (ADR 0404 §13). Null: as far as anybody knows it is there.
     */
    lostAt: timestamp({ withTimezone: true }),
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
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** 1, 2, 3 per app. */
    number: integer().notNull(),
    /** The Version its source was changed from. Null: the app's first. */
    baseNumber: integer(),
    /**
     * The Version whose source this is, built again by the platform for a newer protocol number or App kit (ADR 0403 §10).
     * It stands in that one's place among the app's Versions, however much later it was made. Null: it is a change.
     */
    rebuiltOf: integer(),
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
    /** Its builder tries it first (ADR 0401 §6): it doesn't go live by itself, and nobody is offered to make it live. */
    held: boolean().notNull().default(false),
    /** When it last went live. Null: it never did, so it is one its owner may be offered. */
    liveAt: timestamp({ withTimezone: true }),
    /**
     * What was built of it is kept until then, whatever else says it may go: calls that began while it was live may still
     * run, or it was built again to go live. Null: nothing asks for that.
     */
    neededUntil: timestamp({ withTimezone: true }),
    /**
     * By Durable function, whether its executions in flight move to this Version as it goes live, as whoever is making it
     * live chose. A function left out does what it declares. Null: nobody chose, or it is live.
     */
    moving: jsonb().$type<Record<string, boolean>>(),
    /** Who made it: a person, or an agent and the person it did it for. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    agentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.appId, t.number), index().on(t.orgId)],
);

/**
 * How the platform's last rebuild of an app came out (ADR 0403 §10, ADR 0410 §9): of its Version that was live then, for
 * the protocol number and the App kit that were the newest. One row an app; no row, and it never needed one.
 */
export const workspaceAppRebuilds = pgTable(
  "workspace_app_rebuilds",
  {
    appId: uuid()
      .primaryKey()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The live Version that was built again. */
    versionId: uuid()
      .notNull()
      .references(() => workspaceAppVersions.id, { onDelete: "cascade" }),
    protocol: integer().notNull(),
    kitMajor: integer().notNull(),
    /** Not settled: nothing is known against the app, and it is tried again from then on. Null: it is settled. */
    retryAt: timestamp({ withTimezone: true }),
    /** How often the build ran out of time or memory, which a busy server does too. */
    tries: integer().notNull().default(0),
    /** The Version it made, for the owner to make live. */
    madeId: uuid().references(() => workspaceAppVersions.id, { onDelete: "cascade" }),
    /** What is wrong with the source for those, where none was made. Its shape is `AppBuildProblem`. */
    problems: jsonb().$type<{ kind: string; text: string; file?: string; line?: number; limit?: string }[]>(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId), index().on(t.versionId), index().on(t.madeId)],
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
    // Checked as a transaction ends (by hand in the migration `workspace_apps`): an app's files may go before what of its Versions points at them.
    foreignKey({
      name: "workspace_app_version_files_file_fk",
      columns: [t.fileId],
      foreignColumns: [workspaceAppFiles.id],
    }),
    index().on(t.fileId),
    index().on(t.orgId),
  ],
);

/**
 * What a tool of an app may do, narrowest first: only read, change the app's own data, or act outside the workspace (ADR
 * 0409 §1).
 */
export type WorkspaceAppToolKind = "read" | "internal" | "external";
/** Whether an agent's call of it asks a person: as the app's code says (`app`), every time, or never. */
export type WorkspaceAppToolApproval = "app" | "ask" | "never";

/**
 * A tool of an app that may be given to agents (ADR 0409 §2), as someone who manages the workspace's apps decided. No row:
 * it isn't offered. Which agents have it is `agent_scopes`' to say, under the app's id.
 */
export const workspaceAppTools = pgTable(
  "workspace_app_tools",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** Its name in the app's code: `orders.list`. */
    tool: text().notNull(),
    /** What it was offered as: one that comes to do more is not offered any longer. */
    kind: text().$type<WorkspaceAppToolKind>().notNull(),
    approval: text().$type<WorkspaceAppToolApproval>().notNull(),
    offeredByUserId: text().references(() => users.id, { onDelete: "set null" }),
    offeredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.tool] }), index().on(t.orgId)],
);

/**
 * An app's own database (ADR 0404): a schema, a role and two functions, named after this row's id. Its tables hold no
 * `org_id`: this row does. Made when the app first needs one.
 */
export const workspaceAppDatabases = pgTable(
  "workspace_app_databases",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .unique()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /**
     * The Version whose App migrations its tables have, all of them (ADR 0404 §7). Its files say what was applied, as
     * they never change. Null: none was. What the schema itself says goes before it (`workspace-apps/migrations.ts`).
     */
    shapeVersionId: uuid(),
    /** What the server's lists allowed when those migrations were last checked (`LISTS`). Null: not since. */
    checkedLists: text(),
    /** Its tables and indexes on disk, as last read. */
    bytes: bigint({ mode: "number" }).notNull().default(0),
    measuredAt: timestamp({ withTimezone: true }),
    /** What the standing check last found wrong with it, and since when: no statement of the app's runs meanwhile. */
    broken: text(),
    brokenAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.orgId),
    foreignKey({
      name: "workspace_app_databases_shape_version_fk",
      columns: [t.shapeVersionId],
      foreignColumns: [workspaceAppVersions.id],
    }).onDelete("set null"),
  ],
);

/**
 * What changed in an app's tables, by number (ADR 0404 §9): every kept write takes the next one, and leaves it at the
 * names of what it changed. A Watch that read those names under a lower number is out of date. No row: nothing changed yet.
 */
export const workspaceAppRevisions = pgTable(
  "workspace_app_revisions",
  {
    appId: uuid()
      .primaryKey()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    revision: bigint({ mode: "number" }).notNull(),
    /** The last time all of it did, as a Version went live or its App migrations ran. */
    everything: bigint({ mode: "number" }).notNull().default(0),
    /** Each table and view that changed since, and when it last did. */
    tables: jsonb().$type<Record<string, number>>().notNull().default({}),
  },
  (t) => [index().on(t.orgId)],
);

/**
 * A person's download of all of an app's tables (ADR 0404 §12), or of its files (ADR 0415 §11): a zip a job writes, for them
 * alone. One of each a person and app, the last they asked for, and it goes a day after they did.
 */
export type WorkspaceAppDownloadWhat = "tables" | "files";
export const workspaceAppDownloads = pgTable(
  "workspace_app_downloads",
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
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    what: text().$type<WorkspaceAppDownloadWhat>().notNull().default("tables"),
    /** Of files, the one folder asked for, which ends in "/". Null: all of them. */
    folder: text(),
    /** Files that aren't in it: the storage had lost their bytes. */
    leftOut: integer().notNull().default(0),
    /** Null: platform storage, as on `artifact_versions`. */
    storageConfigId: uuid(),
    blobKey: text().notNull(),
    /** The store's upload while it is written, for another try to give up the parts of one that was cut short. */
    storeUploadId: text(),
    /** Null: being written, or `failedAt` says when that was given up. */
    readyAt: timestamp({ withTimezone: true }),
    failedAt: timestamp({ withTimezone: true }),
    /** Bytes of the zip, once ready. A copy on its way out: in no count of what the workspace stores. */
    size: bigint({ mode: "number" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.appId, t.userId, t.what), index().on(t.orgId), index().on(t.userId)],
);

/**
 * What went wrong in an app's page while someone had it open (ADR 0410 §3, ADR 0412 §7), for whoever builds the app: one
 * row per error of a Version, however often it came. Its words are the page's own, so outside text to an agent.
 */
export const workspaceAppPageErrors = pgTable(
  "workspace_app_page_errors",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid().notNull(),
    versionId: uuid().notNull(),
    /** Of what it says and where: the same one again is counted on its row. */
    digest: text().notNull(),
    kind: text().$type<WorkspaceAppPageErrorKind>().notNull(),
    message: text().notNull(),
    /** Its places in the page's script, as the browser wrote them. */
    stack: text(),
    /** Where in the app the last one came. */
    route: text().notNull(),
    times: integer().notNull().default(1),
    firstAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_page_errors_same").on(t.versionId, t.digest),
    index().on(t.appId, t.lastAt),
    index().on(t.orgId),
    index().on(t.lastAt),
    foreignKey({
      name: "workspace_app_page_errors_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_page_errors_version_fk",
      columns: [t.versionId],
      foreignColumns: [workspaceAppVersions.id],
    }).onDelete("cascade"),
  ],
);

/** `load`: its script failed before it drew. `draw`: it threw while drawing. `code`: anywhere else, a promise's among them. */
export type WorkspaceAppPageErrorKind = "load" | "draw" | "code";

/**
 * Where a person put a Workspace app in their sidebar (ADR 0260, addendum of 2026-12-21). An app with no row here takes
 * its place by the rule (`packages/engine/src/workspace-apps/list.ts`).
 */
export const workspaceAppPlaces = pgTable(
  "workspace_app_places",
  {
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    place: text().$type<WorkspaceAppPlace>().notNull(),
    /** Among all of the person's apps, whatever their place. */
    position: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.userId] }),
    // Whoever leaves the workspace takes their arrangement with them.
    foreignKey({
      name: "workspace_app_places_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
  ],
);

/** In sight, in "More apps", or only on the page that lists every app. */
export type WorkspaceAppPlace = "shown" | "more" | "hidden";

/** What someone in an app's audience may do (ADR 0401 §5): use it, or have it changed too. */
export type WorkspaceAppLevel = "use" | "edit";

/**
 * Who may use a Workspace app beside its owner, as someone who manages the workspace's apps approved it (ADR 0401 §3,
 * §5): a person, a role's holders, or everyone where a row names neither. No row: the app is a Draft.
 */
export const workspaceAppAudience = pgTable(
  "workspace_app_audience",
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
    userId: text(),
    roleId: uuid(),
    level: text().$type<WorkspaceAppLevel>().notNull(),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_audience_same").on(t.appId, t.userId, t.roleId).nullsNotDistinct(),
    // Whoever leaves the workspace, and a role that is deleted, take their place in it with them.
    foreignKey({
      name: "workspace_app_audience_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_audience_role_fk",
      columns: [t.orgId, t.roleId],
      foreignColumns: [orgRoles.orgId, orgRoles.id],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
    index().on(t.orgId, t.roleId),
  ],
);

/** The outside hosts an app may call, each approved by a person (ADR 0408 §4). The app's, whatever Version runs. */
export const workspaceAppHosts = pgTable(
  "workspace_app_hosts",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** As the app declares it: `api.example.com`, `api.example.com:8443` or `*.example.com`. `*` is any public site. */
    host: text().notNull(),
    /** A read may `POST` to it: it was approved as one whose `POST` only reads. */
    postReads: boolean().notNull().default(false),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.host] }), index().on(t.orgId)],
);

/**
 * What a person approved of an App account (ADR 0408 §7): the hosts its credential may go to and the fields the app's code
 * may read. The app's, whatever Version runs, and apart from whether anybody connected it.
 */
export const workspaceAppAccountReach = pgTable(
  "workspace_app_account_reach",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** As the app's code calls it. */
    account: text().notNull(),
    /** Each person's own, not one the workspace shares: approving one of the two approves nothing of the other. */
    own: boolean().notNull().default(false),
    /** Each as `workspace_app_hosts.host`. */
    hosts: text().array().notNull(),
    /** Its plain fields among them. */
    readable: text().array().notNull(),
    /** The ways to sign in at its service that were approved: a Version from before one changed may be gone back to. */
    signIns: jsonb().$type<AppSignIn[]>().notNull().default([]),
    /** The app's own code keeps the sign-in, and reads it (ADR 0408 §8): approved as that. */
    held: boolean().notNull().default(false),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.account, t.own] }), index().on(t.orgId)],
);

/** An App account somebody connected (ADR 0408 §1). No row: it isn't connected. */
export const workspaceAppAccounts = pgTable(
  "workspace_app_accounts",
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
    account: text().notNull(),
    /** The app's own key of one of a collection. Empty: there is no more than one. */
    key: text().notNull().default(""),
    /** Whose own it is (ADR 0408 §7): used for them alone, and gone as they leave. Null: the workspace shares it. */
    personUserId: text(),
    /** Of a person's own: they lent it "also when I'm away", not only while they are behind the call. */
    away: boolean().notNull().default(false),
    /** Of a person's own: the hosts they agreed to, each as `workspace_app_hosts.host`. It goes to no other. */
    agreedHosts: text().array().notNull().default(sql`'{}'::text[]`),
    /** Another each time it is connected or replaced: whoever acts on what they saw names it. */
    revision: uuid().notNull(),
    /** Who it is connected as, in the words of the app's check. Null: it has none, or it was left out. */
    connectedAs: text(),
    connectedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    connectedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Why it needs reconnecting, as a word of the list in `accounts/state.ts`. Null: it works. */
    broken: text(),
    brokenAt: timestamp({ withTimezone: true }),
    /** With `broken` the app's own doing: what its code said, masked. */
    brokenSaid: text(),
  },
  (t) => [
    unique("workspace_app_accounts_same").on(t.appId, t.account, t.key, t.personUserId).nullsNotDistinct(),
    foreignKey({
      name: "workspace_app_accounts_member_fk",
      columns: [t.orgId, t.personUserId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.personUserId),
  ],
);

/**
 * What an app asked one person to lend it and they answered (ADR 0409 §8): asked once, the card never comes back by itself.
 * Whether they lend it now is the account's own row.
 */
export const workspaceAppLending = pgTable(
  "workspace_app_lending",
  {
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    /** `account:<name>`, as a piece of the app's request names it. */
    what: text().notNull(),
    answeredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When they last took it back. Null: they didn't, or lent it again since. */
    takenBackAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.userId, t.what] }),
    foreignKey({
      name: "workspace_app_lending_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index().on(t.orgId, t.userId),
  ],
);

/**
 * One field of a connected App account: a value somebody typed, sealed (ADR 0007) and bound to its place, or a pointer to
 * an item the Vault keeps, never a copy (ADR 0408 §2). Neither: the item is gone.
 */
export const workspaceAppAccountFields = pgTable(
  "workspace_app_account_fields",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    accountId: uuid()
      .notNull()
      .references(() => workspaceAppAccounts.id, { onDelete: "cascade" }),
    field: text().notNull(),
    /** What the app's code holds in place of the value (ADR 0408 §3). It stays as the account is reconnected. */
    standIn: text().notNull(),
    secretCiphertext: text(),
    wrappedDataKey: text(),
    kekId: text(),
    vaultItemId: uuid().references(() => vaultItems.id, { onDelete: "set null" }),
    /** What of the item: `username`, or `secret`. */
    vaultPart: text(),
    /** Of a certificate, what may be read of it (ADR 0408 §5): its key is in what is sealed. Null: the field is no certificate. */
    certificate: jsonb().$type<{
      subject: string;
      issuer: string;
      taxId: string | null;
      from: string;
      to: string;
      fingerprint: string;
    }>(),
    /** Who pointed it there: it works for as long as they may use the item. */
    pointedByUserId: text().references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.field] }),
    index().on(t.orgId),
    index().on(t.vaultItemId).where(sql`${t.vaultItemId} is not null`),
  ],
);

/**
 * What an app's code asked of outside services (ADR 0405 §10, ADR 0408 §4), a row for each request: the facts of it, and
 * never its path, a header or a body.
 */
export const workspaceAppOutsideCalls = pgTable(
  "workspace_app_outside_calls",
  {
    /** In the order they ended. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** The Step it was made in (`workspace_app_execution_steps`), which may be gone before it. Null: an ordinary call. */
    stepId: uuid(),
    /** In a test of a Version, the run that made it (`workspace_app_test_records.run_id`). Null: the app's own call. */
    testRunId: uuid(),
    host: text().notNull(),
    /** A word of a list (`outbound.ts`): an app may ask for any. */
    method: text().notNull(),
    /** What the service answered. Null: nothing. */
    status: integer(),
    /** Why there was no answer, or no whole one: the platform's code for its refusal, or the system's. */
    error: text(),
    sentBytes: bigint({ mode: "number" }).notNull(),
    receivedBytes: bigint({ mode: "number" }).notNull(),
    ms: integer().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.appId, t.id),
    index("workspace_app_outside_calls_step").on(t.stepId, t.id).where(sql`${t.stepId} is not null`),
    index("workspace_app_outside_calls_test_run").on(t.testRunId, t.id).where(sql`${t.testRunId} is not null`),
    index().on(t.orgId),
    index().on(t.at),
  ],
);

/**
 * The WebSockets that an app's code opened to outside services (ADR 0408 §10), a row for each that opened: the facts of
 * it, and never what was said on it nor a service's own words.
 */
export const workspaceAppSockets = pgTable(
  "workspace_app_sockets",
  {
    /** In the order they opened. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    host: text().notNull(),
    /** What of the app's code opened it (`AppCallKind`), and that thing's name in its source. */
    openedIn: text().notNull(),
    openedBy: text().notNull(),
    /** The Step (`workspace_app_execution_steps`) or the Listener's key (`workspace_app_listeners`), gone before it maybe. */
    stepId: uuid(),
    listenerId: uuid(),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp({ withTimezone: true }),
    /** As the app's code read it, or as it said it. */
    code: integer(),
    /** A word of a list (`APP_SOCKET_REASONS`), where the server closed it. */
    reason: text(),
    closedBy: text().$type<"app" | "service" | "server">(),
    receivedMessages: bigint({ mode: "number" }).notNull().default(0),
    receivedBytes: bigint({ mode: "number" }).notNull().default(0),
    sentMessages: bigint({ mode: "number" }).notNull().default(0),
    sentBytes: bigint({ mode: "number" }).notNull().default(0),
    /** When the server that relays it last said so. */
    seenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.appId, t.id),
    index("workspace_app_sockets_open").on(t.appId, t.id).where(sql`${t.closedAt} is null`),
    index("workspace_app_sockets_step").on(t.stepId, t.id).where(sql`${t.stepId} is not null`),
    index("workspace_app_sockets_listener").on(t.listenerId, t.id).where(sql`${t.listenerId} is not null`),
    index().on(t.orgId),
    index().on(t.closedAt),
  ],
);

/**
 * `superseded`: another request took its place (`supersededBy`), as a later Version or its asker asks for something
 * else. `withdrawn`: nothing is asked any more.
 */
export type WorkspaceAppRequestStatus = "pending" | "approved" | "declined" | "superseded" | "withdrawn";

/** What an app asks to reach (ADR 0401 §4), for one Version of it. One stands open for an app at a time. */
export const workspaceAppRequests = pgTable(
  "workspace_app_requests",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid().notNull(),
    versionId: uuid().notNull(),
    /** Each widening, as it was asked. Its shape is `ReachPiece` (`packages/engine/src/workspace-apps/reach.ts`). */
    pieces: jsonb().$type<{ id: string; kind: string }[]>().notNull(),
    /** What it is for, in the asker's words. */
    why: text(),
    status: text().$type<WorkspaceAppRequestStatus>().notNull().default("pending"),
    supersededBy: uuid(),
    /** Who asked: a person, or an agent and the person it did it for. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    agentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    /** When it went to the inbox of whoever manages the workspace's apps. Null: it didn't. */
    sentAt: timestamp({ withTimezone: true }),
    decidedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    /** The ids of the pieces that were approved. */
    approved: jsonb().$type<string[]>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("workspace_app_requests_open").on(t.appId).where(sql`${t.status} = 'pending'`),
    index().on(t.appId, t.createdAt),
    index().on(t.orgId),
    foreignKey({
      name: "workspace_app_requests_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_requests_version_fk",
      columns: [t.versionId],
      foreignColumns: [workspaceAppVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_requests_superseded_fk",
      columns: [t.supersededBy],
      foreignColumns: [t.id],
    }).onDelete("set null"),
  ],
);
