import { sql } from "drizzle-orm";
import { foreignKey, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { organizations } from "./tenancy";
import type { WorkspaceAppLogLine, WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/**
 * A call of one of an app's tools, from its page or by an agent, with what its code logged (ADR 0412 §7): for whoever builds
 * the app. Never who called, what was asked or what came back. Kept 30 days, and 7 of a test's.
 */
export const workspaceAppCalls = pgTable(
  "workspace_app_calls",
  {
    /** In the order they ended. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    /** Of a test of a Version, the test's own row. */
    appId: uuid().notNull(),
    /** The Version that ran: its lines name places of what was built of it. */
    versionId: uuid().notNull(),
    /** The tool, as its code names it. */
    name: text().notNull(),
    kind: text().$type<"read" | "change" | "approval">().notNull(),
    via: text().$type<"page" | "agent">().notNull(),
    /** In a test, the Test run it was made in. */
    testRunId: uuid(),
    /** When it began. */
    at: timestamp({ withTimezone: true }).notNull(),
    ms: integer().notNull(),
    error: jsonb().$type<WorkspaceAppStepError>(),
    lines: jsonb().$type<WorkspaceAppLogLine[]>().notNull(),
    /** What it takes, for an app to keep no more than its share. */
    bytes: integer().notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_calls_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_calls_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    // With what each takes, to find from where on an app has more than its share.
    index("workspace_app_calls_share").on(t.appId, t.id, t.bytes),
    index("workspace_app_calls_failed").on(t.appId, t.id).where(sql`${t.error} is not null`),
    index("workspace_app_calls_at").on(t.at),
    index("workspace_app_calls_org").on(t.orgId),
  ],
);

/** A fault that the page told of, as it was looked at. */
export interface WorkspaceAppLookFault {
  message: string;
  stack?: string;
}
/**
 * An agent's look at an app's page (ADR 0412 §11), as the person it works for: what the one-time address and then the key
 * that its browser holds are known by. Neither is kept, only its digest, and both end with the look.
 */
export const workspaceAppLooks = pgTable(
  "workspace_app_looks",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    /** The app, or the test of a Version. */
    appId: uuid().notNull(),
    /** Who it is a look of. */
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** The Test run it is, of a Version that isn't live. Null: of the live one, where nothing is changed. */
    testRunId: uuid(),
    /** Of the address until it is opened, and of the key from then on. */
    digest: text().notNull().unique("workspace_app_looks_digest"),
    openedAt: timestamp({ withTimezone: true }),
    /** Nothing is answered after it. */
    endsAt: timestamp({ withTimezone: true }).notNull(),
    /** Tools the page called that change something, and so weren't run. */
    refused: jsonb().$type<string[]>().notNull().default([]),
    faults: jsonb().$type<WorkspaceAppLookFault[]>().notNull().default([]),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_looks_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_looks_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    index("workspace_app_looks_org").on(t.orgId),
    index("workspace_app_looks_app").on(t.appId),
    index("workspace_app_looks_user").on(t.userId),
    index("workspace_app_looks_agent").on(t.agentId),
    index("workspace_app_looks_ends").on(t.endsAt),
  ],
);
