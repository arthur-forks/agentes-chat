import { foreignKey, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";
import { workspaceApps } from "./workspace-apps";

/**
 * What a test of a Version did (ADR 0412 §6, §7), each time a row: the run itself, with what it answered and logged, and
 * what its code would have posted, told people or made, which nobody was given. Kept 7 days, and no longer than the test.
 */
export const workspaceAppTestRecords = pgTable(
  "workspace_app_test_records",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    /** The test's own row of `workspace_apps`. */
    appId: uuid().notNull(),
    /** What was done: `run`, or a word of `RECORDED` in `workspace-apps/tests/records.ts`. */
    what: text().notNull(),
    /** The run that did it: a record of this table, an execution or a Listener's key, by its id. */
    runId: uuid(),
    /** What it was done to: the id the code was given of what it posted or made, or a notice's key, hashed. */
    thing: text(),
    /** With the content, as the code gave it, no secret of an account in it. */
    said: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_test_records_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_test_records_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    index("workspace_app_test_records_org").on(t.orgId),
    index("workspace_app_test_records_app").on(t.appId, t.id),
    index("workspace_app_test_records_thing").on(t.appId, t.thing),
  ],
);
