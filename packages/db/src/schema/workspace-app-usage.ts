import { bigint, date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";

/** What is counted of an app (ADR 0413 §3). `word` says which, where there are several kinds: a way in, a reason. */
export type WorkspaceAppMeasure =
  | "calls"
  | "cpu_ms"
  | "outside"
  | "executions"
  | "assignments"
  | "visits"
  | "browser_ms"
  | "recordings"
  | "builds"
  | "starts"
  | "kills"
  | "refusals"
  /** Not a sum: what it kept as it was last read that day. */
  | "bytes"
  /** Not a sum either: the most memory, in bytes, that one process of its code held that day. */
  | "memory";

/**
 * What each app used in a day (UTC), a row for each count that isn't zero: numbers, and words of lists in the code, never
 * content or a host's name. The rows outlive their app, whose use the workspace's day still holds, and go with the workspace
 * or after 400 days.
 */
export const workspaceAppUsageDays = pgTable(
  "workspace_app_usage_days",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** No key to the app: see above. */
    appId: uuid().notNull(),
    day: date({ mode: "string" }).notNull(),
    measure: text().$type<WorkspaceAppMeasure>().notNull(),
    word: text().notNull().default(""),
    amount: bigint({ mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.day, t.measure, t.word] }),
    index().on(t.orgId, t.day, t.measure),
    index().on(t.day),
  ],
);

/**
 * The last batch of counts kept from each start of an App sandbox (ADR 0413 §3): with it in the same transaction as the
 * counts, a batch that two servers read, or one server twice, is added once. Of the installation, and of no workspace.
 */
export const appSandboxBatches = pgTable(
  "app_sandbox_batches",
  {
    /** The name the App sandbox gave this start of itself. */
    boot: text().primaryKey(),
    batch: integer().notNull(),
    keptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.keptAt)],
);
