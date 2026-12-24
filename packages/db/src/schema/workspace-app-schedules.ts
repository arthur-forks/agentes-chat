import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";
import type { WorkspaceAppStepError } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/*
 * A Workspace app's schedules (ADR 0406 §2): when each one comes next, and what became of the times it came.
 */

/** Every so many milliseconds from the epoch on, or by a cron in a zone. */
export type WorkspaceAppTiming = { every: number } | { cron: string; timezone: string };

/**
 * One schedule of an app, by the name its code gives it, from when a Version with it was first live. A Version that doesn't
 * declare it leaves it here, with whether a person switched it off.
 */
export const workspaceAppSchedules = pgTable(
  "workspace_app_schedules",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    name: text().notNull(),
    /** As the live Version declares it. Null: it doesn't. */
    timing: jsonb().$type<WorkspaceAppTiming>(),
    /** Its next slot, or the first of those nothing fired for yet. Null: switched off, or not declared. */
    nextAt: timestamp({ withTimezone: true }),
    /** For how long after a slot it fires: chosen once, so that an hour's schedules don't all start at once. */
    offsetMs: integer().notNull(),
    /**
     * When `next_at` is looked at. Null while nothing fires for it: it is paused, its app does nothing, or a firing goes on
     * that began before a stop.
     */
    dueAt: timestamp({ withTimezone: true }),
    /** A person switched it off then. */
    offAt: timestamp({ withTimezone: true }),
    /** Its firings kept failing: none starts until a person resumes it. */
    pausedAt: timestamp({ withTimezone: true }),
    /** How many of its firings failed since one went well or it was resumed, and when the last of them did. */
    failedInARow: integer().notNull().default(0),
    failedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_schedules_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_schedules_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    unique("workspace_app_schedules_name").on(t.appId, t.name),
    index("workspace_app_schedules_due").on(t.dueAt).where(sql`${t.dueAt} is not null`),
    // What is to be looked at again once its app acts.
    index("workspace_app_schedules_owed")
      .on(t.appId)
      .where(sql`${t.nextAt} is not null and ${t.dueAt} is null and ${t.pausedAt} is null`),
    index("workspace_app_schedules_failing").on(t.appId).where(sql`${t.failedAt} is not null`),
    index("workspace_app_schedules_org").on(t.orgId),
  ],
);

/** `going`: it runs, or waits for its next try. `left`: it was given up, for nothing would run it any more. */
export type WorkspaceAppFiringState = "going" | "done" | "failed" | "left";

/** One firing of a schedule: the slot it stands for and what became of it. */
export const workspaceAppScheduleFirings = pgTable(
  "workspace_app_schedule_firings",
  {
    /** In the order they were taken: a UUIDv7. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    scheduleId: uuid().notNull(),
    /** The moment its timing names, whenever it ran. */
    slot: timestamp({ withTimezone: true }).notNull(),
    /** Slots before that one that nothing fired for. */
    missed: integer().notNull(),
    /** Slots that came while it was going, and were passed over. */
    skipped: integer().notNull().default(0),
    state: text().$type<WorkspaceAppFiringState>().notNull(),
    /** Why it was given up, as a word of a list in the code. */
    why: text(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
    /** How long the app's code took with it, its last try. */
    ms: integer(),
    /** What its handler last failed with, masked. */
    error: jsonb().$type<WorkspaceAppStepError>(),
    /** Tries that failed. */
    attempts: integer().notNull().default(0),
    /** Not before then. */
    dueAt: timestamp({ withTimezone: true }),
    /** Since when it has one of the app's places, and which try of it runs. */
    queuedAt: timestamp({ withTimezone: true }),
    claim: uuid(),
    /** Whether it failed, or all it started Halted: null while that isn't known. */
    failed: boolean(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_schedule_firings_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_schedule_firings_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_schedule_firings_schedule_fk",
      columns: [t.scheduleId],
      foreignColumns: [workspaceAppSchedules.id],
    }).onDelete("cascade"),
    unique("workspace_app_schedule_firings_slot").on(t.scheduleId, t.slot),
    // One at a time.
    uniqueIndex("workspace_app_schedule_firings_going").on(t.scheduleId).where(sql`${t.state} = 'going'`),
    index("workspace_app_schedule_firings_listed").on(t.scheduleId, t.id),
    index("workspace_app_schedule_firings_places").on(t.appId).where(sql`${t.queuedAt} is not null`),
    index("workspace_app_schedule_firings_due").on(t.dueAt).where(sql`${t.state} = 'going' and ${t.queuedAt} is null`),
    index("workspace_app_schedule_firings_unjudged").on(t.id).where(sql`${t.state} = 'done' and ${t.failed} is null`),
    index("workspace_app_schedule_firings_ended").on(t.endedAt),
    index("workspace_app_schedule_firings_app").on(t.appId),
    index("workspace_app_schedule_firings_org").on(t.orgId),
  ],
);
