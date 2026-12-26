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
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";
import { workspaceApps, workspaceAppVersions } from "./workspace-apps";

/*
 * A Workspace app's Durable executions (ADR 0405). What an app's code hands over (inputs, results, events) is kept as the
 * JSON text it was: `jsonb` takes no NUL and rounds numbers, and nothing here looks inside.
 */

/**
 * Where an execution stands, in the words people read. `done` and `cancelled` are its ends. One that is `cancelled` with no
 * `endedAt` yet still has a Step that is being stopped, or its clean-up to run.
 */
export type WorkspaceAppExecutionState = "running" | "sleeping" | "waiting" | "halted" | "done" | "cancelled";

/**
 * Why an execution stopped until a person decides. `step_failed`: `op` names the Step, and `step` is its id. `another_path`: its body went
 * another way than the one recorded, and never came to `op`. `body_failed`: the body itself, as `code` says. `too_many_steps`
 * and `too_old`: it would stop again at once. `restored`: it was in flight as its app was archived. `files_lost`: the storage lost the code
 * of the Version it is on, and it can't be built again.
 */
export interface WorkspaceAppExecutionHalt {
  why: "step_failed" | "another_path" | "body_failed" | "too_many_steps" | "too_old" | "restored" | "files_lost";
  op?: string;
  step?: string;
  error?: WorkspaceAppStepError;
}
/** The platform's code for what went wrong, and the app's own words where it had any. */
export interface WorkspaceAppStepError {
  code: string;
  what?: string;
  reason?: string;
  appCode?: string;
  message?: string;
  /** The work of an agent that goes on in the page the Step failed on, and that page's handle (ADR 0411 §10). */
  handedTo?: { assignment: string; visit: string };
  /** The Version whose code threw it: `message` names places of what was built of it, until somebody reads it. */
  builtAs?: string;
}

/** Who or what started one: the call its start was made in. */
export interface WorkspaceAppExecutionStarter {
  via: string;
  agent?: { id: string; name: string };
  person?: { id: string; name: string };
  /** The Test run that did, or the execution of a test. */
  run?: string;
}

/** One call of a Durable function (ADR 0405 §1), which the platform carries through restarts, retries and waits. */
export const workspaceAppExecutions = pgTable(
  "workspace_app_executions",
  {
    /** In the order they were started: a UUIDv7. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid().notNull(),
    /** The Version it runs on: the live one as it was started, or the one it moved to. */
    versionId: uuid().notNull(),
    /** The Version it is to go on with from its next pass, as decided when that went live. */
    movesToId: uuid(),
    /** The Version it was on before it moved, which a person may put it back on. */
    movedFromId: uuid(),
    /** The Durable function's name in the app. */
    name: text().notNull(),
    /** Its start key: a second start with it does nothing, for as long as this row is kept. Null: it was given none. */
    key: text(),
    title: text(),
    /** A path inside the app. */
    link: text(),
    /** Null: it ended 30 days ago, and its detail was dropped (ADR 0405 §10). */
    input: text(),
    startedBy: jsonb().$type<WorkspaceAppExecutionStarter>().notNull(),
    /** The execution one of whose Steps started it. */
    parentId: uuid().references((): AnyPgColumn => workspaceAppExecutions.id, { onDelete: "set null" }),
    /**
     * The call to an App webhook whose handler started it (`workspace_app_webhook_calls`), which may be gone before it: how
     * the executions of a call end says how the call did.
     */
    webhookCallId: uuid(),
    /** The same of the firing of a schedule whose handler started it (`workspace_app_schedule_firings`). */
    firingId: uuid(),
    /** It goes on when the one that started it is cancelled. */
    alone: boolean().notNull().default(false),
    /** How many of its function run at once, as declared when it was started. Null: any number. */
    atOnce: integer(),
    /** The app's own key of which one runs at a time. Null: none. */
    per: text(),
    state: text().$type<WorkspaceAppExecutionState>().notNull(),
    halt: jsonb().$type<WorkspaceAppExecutionHalt>(),
    /** Since when it waits for a person, and when they were reminded of it. */
    haltedAt: timestamp({ withTimezone: true }),
    remindedAt: timestamp({ withTimezone: true }),
    result: text(),
    /** How many Steps, sleeps and waits ended so far: the last one's `seq`. */
    seq: integer().notNull().default(0),
    /** How many its body came to so far. */
    steps: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Not before then. */
    startsAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Null: its time or its turn (`atOnce`, `per`) hasn't come. */
    beganAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_executions_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_executions_version_fk",
      columns: [t.versionId],
      foreignColumns: [workspaceAppVersions.id],
    }).onDelete("cascade"),
    unique("workspace_app_executions_key").on(t.appId, t.name, t.key),
    index("workspace_app_executions_started").on(t.appId, t.createdAt),
    index("workspace_app_executions_listed").on(t.appId, t.name, t.id),
    index("workspace_app_executions_newest").on(t.appId, t.id),
    index("workspace_app_executions_by_state").on(t.appId, t.state, t.id),
    index("workspace_app_executions_org_by_state").on(t.orgId, t.state, t.id),
    // What is forgotten next: first their detail, then the rows.
    index("workspace_app_executions_detailed")
      .on(t.endedAt)
      .where(sql`${t.endedAt} is not null and ${t.input} is not null`),
    index("workspace_app_executions_ended").on(t.endedAt).where(sql`${t.endedAt} is not null`),
    index("workspace_app_executions_in_flight").on(t.appId).where(sql`${t.endedAt} is null`),
    // The two sides of a turn: who holds one, and who stands in line for it or for its time.
    index("workspace_app_executions_begun")
      .on(t.appId, t.name, t.per)
      .where(sql`${t.beganAt} is not null and ${t.endedAt} is null and ${t.state} <> 'halted'`),
    index("workspace_app_executions_to_begin")
      .on(t.startsAt, t.id)
      .where(sql`${t.beganAt} is null and ${t.endedAt} is null`),
    index("workspace_app_executions_line")
      .on(t.appId, t.name, t.per, t.startsAt, t.id)
      .where(sql`${t.beganAt} is null and ${t.endedAt} is null`),
    index("workspace_app_executions_oldest").on(t.startsAt).where(sql`${t.endedAt} is null and ${t.state} <> 'halted'`),
    index("workspace_app_executions_version").on(t.versionId),
    index("workspace_app_executions_moves_to").on(t.movesToId).where(sql`${t.movesToId} is not null`),
    index("workspace_app_executions_moved_from").on(t.movedFromId).where(sql`${t.movedFromId} is not null`),
    index("workspace_app_executions_halted")
      .on(t.appId, t.name)
      .where(sql`${t.state} = 'halted' and ${t.endedAt} is null`),
    index("workspace_app_executions_halted_since")
      .on(t.haltedAt)
      .where(sql`${t.state} = 'halted' and ${t.endedAt} is null`),
    index("workspace_app_executions_parent").on(t.parentId),
    index("workspace_app_executions_webhook_call").on(t.webhookCallId).where(sql`${t.webhookCallId} is not null`),
    index("workspace_app_executions_firing").on(t.firingId, t.id).where(sql`${t.firingId} is not null`),
    index("workspace_app_executions_org").on(t.orgId, t.id),
  ],
);

/**
 * What a body asks the platform for: work of its own, time, or something to come. `cleanup` is the one its function has run
 * after a cancel, which no body asks for.
 */
export type WorkspaceAppStepKind = "do" | "sleep" | "wait" | "cleanup";
/** `left`: its execution ended without it. */
export type WorkspaceAppStepState = "open" | "done" | "failed" | "left";

/** What a Step asked for itself, its times in milliseconds. */
export interface WorkspaceAppStepOptions {
  retries: { limit: number; delayMs: number; backoff: "constant" | "linear" | "exponential" };
  timeoutMs: number;
  /** The Need of the agent that the page it fails on goes to, and what the Step does there, in the app's words. */
  failure?: { to: string; doing: string };
}
/** One try of a Step: how it ended, and whether it counts against its retries. */
export interface WorkspaceAppStepTry {
  at: string;
  ended: string;
  error?: WorkspaceAppStepError;
  counted?: boolean;
}

/**
 * What an execution's body came to: a Step (`do`), a sleep or a wait. Which one it is, is its kind, its name and how many
 * of that name came before it, so a later pass of the body finds it again.
 */
export const workspaceAppExecutionSteps = pgTable(
  "workspace_app_execution_steps",
  {
    /** The stable key an outside service is given, the same on every try. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    executionId: uuid().notNull(),
    kind: text().$type<WorkspaceAppStepKind>().notNull(),
    /** A wait's is the event's name. */
    name: text().notNull(),
    nth: integer().notNull(),
    state: text().$type<WorkspaceAppStepState>().notNull().default("open"),
    /** Its place among what ended, in the order a later pass is told of it. */
    seq: integer(),
    /** How many had ended, of those the pass that came to it was told of. */
    cameAfter: integer().notNull().default(0),
    /**
     * Only the failure that a retry took back brought the body to it. It keeps how it ended and has no place among the rest
     * until the body comes to it again.
     */
    aside: boolean().notNull().default(false),
    options: jsonb().$type<WorkspaceAppStepOptions>(),
    /** When a sleep or a wait is over. Null: a wait with no time of its own. */
    dueAt: timestamp({ withTimezone: true }),
    /** The execution of the same app whose end it waits for. */
    waitsFor: uuid(),
    /** The work an agent was given, whose answer it waits for (`workspace_app_assignments`). */
    waitsForAssignment: uuid(),
    /** The person asked to come to a browser of its, how that ends (`workspace_app_hand_offs`). */
    waitsForHandOff: uuid(),
    /** A Step's result, or what a wait was sent. */
    result: text(),
    error: jsonb().$type<WorkspaceAppStepError>(),
    /** Its last tries, the newest last. */
    tries: jsonb().$type<WorkspaceAppStepTry[]>().notNull().default([]),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_execution_steps_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_steps_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    unique("workspace_app_execution_steps_which").on(t.executionId, t.kind, t.name, t.nth),
    index("workspace_app_execution_steps_seq").on(t.executionId, t.seq),
    index("workspace_app_execution_steps_listed").on(t.executionId, t.id),
    index("workspace_app_execution_steps_due").on(t.dueAt).where(sql`${t.state} = 'open' and ${t.dueAt} is not null`),
    index("workspace_app_execution_steps_waits_for")
      .on(t.waitsFor)
      .where(sql`${t.state} = 'open' and ${t.waitsFor} is not null`),
    index("workspace_app_execution_steps_waits_for_assignment")
      .on(t.waitsForAssignment)
      .where(sql`${t.state} = 'open' and ${t.waitsForAssignment} is not null`),
    index("workspace_app_execution_steps_waits_for_hand_off")
      .on(t.waitsForHandOff)
      .where(sql`${t.state} = 'open' and ${t.waitsForHandOff} is not null`),
    index("workspace_app_execution_steps_org").on(t.orgId),
  ],
);

/** A line that an app's code logged, with its app's secrets taken out. */
export interface WorkspaceAppLogLine {
  level: string;
  text: string;
  at: string;
}

/**
 * One command of a Visit, as its app's log tells it (ADR 0411 §13): never what was typed, nor anything of the page. `target`:
 * the element, which its code named and may carry a client's name.
 */
export interface WorkspaceAppVisitLine {
  at: string;
  ms: number;
  verb: string;
  target?: string;
  /** The code of what it failed with. */
  error?: string;
}

/**
 * What one call of an execution logged and changed (ADR 0405 §10): a try of a Step, or the newest pass of the body, which
 * says again all that the ones before it did. It is written beside the work and never holds it up, so a server that ends
 * may leave one out.
 */
export const workspaceAppExecutionLogs = pgTable(
  "workspace_app_execution_logs",
  {
    /** The body's is its execution's: there is one. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    executionId: uuid().notNull(),
    /** Null: the body. */
    stepId: uuid(),
    /** The Version that ran: its lines name places of what was built of it. */
    versionId: uuid(),
    /** When the call began: the `at` of a Step's try. */
    at: timestamp({ withTimezone: true }).notNull(),
    lines: jsonb().$type<WorkspaceAppLogLine[]>().notNull(),
    /** How many rows it changed in each table of the App database. Null: it changed some, and nothing counted them. */
    changes: jsonb().$type<Record<string, number | null>>().notNull(),
    /** What it did in a browser. */
    visits: jsonb().$type<WorkspaceAppVisitLine[]>().notNull().default([]),
    /** What it takes, for an app to keep no more than its share. */
    bytes: integer().notNull(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_execution_logs_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_logs_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_logs_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_logs_step_fk",
      columns: [t.stepId],
      foreignColumns: [workspaceAppExecutionSteps.id],
    }).onDelete("cascade"),
    index("workspace_app_execution_logs_step").on(t.stepId, t.at),
    index("workspace_app_execution_logs_execution").on(t.executionId),
    // With what each takes, to find from where on an app has more than its share.
    index("workspace_app_execution_logs_share").on(t.appId, t.at, t.bytes),
    index("workspace_app_execution_logs_org").on(t.orgId),
  ],
);

/** An event sent to an execution that wasn't waiting for it yet. It goes once a wait takes it, or the execution ends. */
export const workspaceAppExecutionEvents = pgTable(
  "workspace_app_execution_events",
  {
    /** In the order they came: each is written under its execution's lock. */
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid().notNull(),
    executionId: uuid().notNull(),
    name: text().notNull(),
    payload: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_execution_events_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_events_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    index("workspace_app_execution_events_name").on(t.executionId, t.name, t.id),
    index("workspace_app_execution_events_org").on(t.orgId),
  ],
);

/**
 * An app's own line of work (ADR 0405 §5): a pass of a body or a try of a Step that is still to be made. At most
 * `APP_STEPS_AT_ONCE` of an app have a job in the outbox (`queuedAt`); the rest wait here, where no lane counts them.
 */
export const workspaceAppExecutionWork = pgTable(
  "workspace_app_execution_work",
  {
    /** The Step's id, or for a pass its execution's: there is one of each at most. */
    id: uuid().primaryKey(),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    executionId: uuid().notNull(),
    /** Null: a pass of the body. */
    stepId: uuid(),
    dueAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** It has a job in the outbox since then. */
    queuedAt: timestamp({ withTimezone: true }),
    /**
     * Whose try it is now: made anew each time a worker takes it, and known to the server alone. What an older try still
     * does is refused by it, a write to the App database too.
     */
    claim: uuid(),
    claimedAt: timestamp({ withTimezone: true }),
    /** The app's process ended under it, so it runs with no other work of the app's beside it. */
    solo: boolean().notNull().default(false),
    /** How often it was begun, and how many of those count against its retries. */
    begun: integer().notNull().default(0),
    failures: integer().notNull().default(0),
    /** Its computer is away, or others go before it now that it is back: it is in no line until it is called (ADR 0411 §12). */
    waitsForComputer: boolean().notNull().default(false),
    /** Since when it waits for that computer, also once it was called, until a try of it comes to something. */
    waitedSince: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_execution_work_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_work_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_work_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_execution_work_step_fk",
      columns: [t.stepId],
      foreignColumns: [workspaceAppExecutionSteps.id],
    }).onDelete("cascade"),
    index("workspace_app_execution_work_line")
      .on(t.appId, t.executionId, t.dueAt)
      .where(sql`${t.queuedAt} is null and not ${t.waitsForComputer}`),
    index("workspace_app_execution_work_due")
      .on(t.appId, t.dueAt)
      .where(sql`${t.queuedAt} is null and not ${t.waitsForComputer}`),
    index("workspace_app_execution_work_away").on(t.appId, t.executionId).where(sql`${t.waitsForComputer}`),
    index("workspace_app_execution_work_back")
      .on(t.appId)
      .where(sql`${t.waitedSince} is not null and not ${t.waitsForComputer}`),
    index("workspace_app_execution_work_queued").on(t.appId, t.queuedAt).where(sql`${t.queuedAt} is not null`),
    index("workspace_app_execution_work_solo").on(t.appId).where(sql`${t.solo}`),
    index("workspace_app_execution_work_execution").on(t.executionId),
    index("workspace_app_execution_work_step").on(t.stepId),
    index("workspace_app_execution_work_org").on(t.orgId),
  ],
);

/**
 * What a Step has already done that must not be done twice (ADR 0405 §2): a write to the App database, kept in the same
 * transaction as the write, or a start or an event of the platform's. A Step that runs again gets the answer kept here.
 * They go once the Step has its result.
 */
export const workspaceAppStepReceipts = pgTable(
  "workspace_app_step_receipts",
  {
    stepId: uuid().notNull(),
    /** What was asked and how many of the same came before it, as a digest. */
    what: uuid().notNull(),
    orgId: uuid().notNull(),
    answer: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.stepId, t.what] }),
    foreignKey({
      name: "workspace_app_step_receipts_step_fk",
      columns: [t.stepId],
      foreignColumns: [workspaceAppExecutionSteps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_step_receipts_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("workspace_app_step_receipts_org").on(t.orgId),
  ],
);
