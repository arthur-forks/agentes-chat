import { sql } from "drizzle-orm";
import { bigint, foreignKey, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";
import type { WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/** What became of an App account, as its app's code reads it (`AccountState` of the Authoring package). */
export type WorkspaceAppAccountState = "connected" | "replaced" | "disconnected" | "removed" | "needs_reconnect";

/**
 * A change of an App account that its app's `onChange` is yet to be told of (ADR 0408 §7), written with the change itself.
 * It goes once the code took it well, or once there is a later one of the same key to tell and it was tried.
 */
export const workspaceAppAccountChanges = pgTable(
  "workspace_app_account_changes",
  {
    /** In the order they came about: whoever changes a key's account holds it. */
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    account: text().notNull(),
    /** As its code knows it: the app's own key, the id of whoever's own it is, or empty for the one the workspace shares. */
    key: text().notNull(),
    state: text().$type<WorkspaceAppAccountState>().notNull(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    attempts: integer().notNull().default(0),
    /** Not tried again before. */
    dueAt: timestamp({ withTimezone: true }),
    /** It has a job in the outbox since then, and which try holds it. */
    queuedAt: timestamp({ withTimezone: true }),
    claim: uuid(),
    error: jsonb().$type<WorkspaceAppStepError>(),
    /** Its tries ran out then, and its owner was reminded. */
    haltedAt: timestamp({ withTimezone: true }),
    remindedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_account_changes_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_account_changes_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    index("workspace_app_account_changes_key").on(t.appId, t.account, t.key, t.id),
    index("workspace_app_account_changes_halted").on(t.haltedAt).where(sql`${t.haltedAt} is not null`),
    index("workspace_app_account_changes_org").on(t.orgId),
  ],
);
