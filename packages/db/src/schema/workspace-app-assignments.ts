import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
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
import { workspaceAppExecutionSteps, workspaceAppExecutions } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/** What an agent may do in the work an app gives it (ADR 0409 §12): "Only look and tell", or "May act". */
export type WorkspaceAppAgentLevel = "look" | "act";

/**
 * The agent that a Need of an app stands for here (ADR 0409 §12): whoever manages the workspace's apps chose it, and how far
 * it may go. No work is given yet: the agent's own manager switches the app on (`workspace_app_agent_shares`).
 */
export const workspaceAppAgents = pgTable(
  "workspace_app_agents",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** The Need's name in the app's source. */
    need: text().notNull(),
    agentId: uuid().notNull(),
    level: text().$type<WorkspaceAppAgentLevel>().notNull(),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_agents_need").on(t.appId, t.need),
    foreignKey({
      name: "workspace_app_agents_agent_fk",
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete("cascade"),
    index("workspace_app_agents_agent").on(t.orgId, t.agentId),
  ],
);

/**
 * What whoever manages an agent says of one app that may give it work: whether it does, the share of the agent's month it may
 * spend, and how far the agent may go, never further than was approved. No row: it wasn't switched on yet.
 */
export const workspaceAppAgentShares = pgTable(
  "workspace_app_agent_shares",
  {
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    agentId: uuid().notNull(),
    orgId: uuid().notNull(),
    isOn: boolean().notNull(),
    /** Of a hundred. */
    share: integer().notNull(),
    level: text().$type<WorkspaceAppAgentLevel>().notNull(),
    changedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    changedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.agentId] }),
    foreignKey({
      name: "workspace_app_agent_shares_agent_fk",
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete("cascade"),
    index("workspace_app_agent_shares_agent").on(t.orgId, t.agentId),
  ],
);

/**
 * What the work of one app cost one agent in a calendar month (UTC). The Model Gateway adds to it as it settles a call, and
 * reads it before the next one with the row of the agent's month held (`agent_budget_periods`), so that two at once never
 * pass the share together.
 */
export const workspaceAppAgentSpends = pgTable(
  "workspace_app_agent_spends",
  {
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    agentId: uuid().notNull(),
    orgId: uuid().notNull(),
    periodStart: date({ mode: "string" }).notNull(),
    spentNanoUsd: bigint({ mode: "number" }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.appId, t.agentId, t.periodStart] }),
    foreignKey({
      name: "workspace_app_agent_spends_agent_fk",
      columns: [t.orgId, t.agentId],
      foreignColumns: [agents.orgId, agents.id],
    }).onDelete("cascade"),
    index("workspace_app_agent_spends_agent").on(t.orgId, t.agentId, t.periodStart),
  ],
);

/** `waiting`: in line. `running`: an agent works on it. The rest are its ends, as the app's code hears them. */
export type WorkspaceAppAssignmentState =
  | "waiting"
  | "running"
  | "answered"
  | "failed"
  | "stopped"
  | "out_of_budget"
  | "unavailable";
/** Why one `failed`, or who or what stopped one. */
export type WorkspaceAppAssignmentWhy =
  | "answer_does_not_fit"
  | "no_answer"
  | "run_failed"
  | "confidential"
  /** The browser it was given to work in closed before it began. */
  | "visit_expired"
  | "person"
  | "timed_out"
  | "cancelled"
  | "ended"
  | "archived";

/** A file it was lent, or an answer's. */
export interface WorkspaceAppAssignmentFile {
  /** Of one it was lent: the file it reads, which goes with the Assignment. */
  id?: string;
  /** Among the app's own files. */
  path: string;
  name: string;
  type: string;
  size: number;
  sha256: string;
  width?: number;
  height?: number;
}

/**
 * Work an app gives an agent (ADR 0409 §12), made by one Step of a Durable execution, whose body waits for how it ends. The
 * brief is kept here alone: no message holds it, so nothing that reads messages ever learns from it. The row goes with its
 * Step, 30 days after the execution ended.
 */
export const workspaceAppAssignments = pgTable(
  "workspace_app_assignments",
  {
    /** In the order they were given: a UUIDv7. */
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    executionId: uuid().notNull(),
    /** The Step that made it. */
    stepId: uuid().notNull(),
    need: text().notNull(),
    /** Null: its Need stood for nobody as it was given, or the agent is gone. */
    agentId: uuid(),
    /** Who was behind the execution. Null: nobody. */
    personUserId: text().references(() => users.id, { onDelete: "set null" }),
    brief: text().notNull(),
    /** The Visit it was given, which its agent alone drives until this is over (ADR 0411 §10). */
    visitId: uuid(),
    files: jsonb().$type<WorkspaceAppAssignmentFile[]>().notNull().default([]),
    /** The JSON Schema of its answer, as JSON. Null: the answer is text. */
    answerSchema: text(),
    /** The most it may cost, of its own. */
    capNanoUsd: bigint({ mode: "number" }),
    spentNanoUsd: bigint({ mode: "number" }).notNull().default(0),
    state: text().$type<WorkspaceAppAssignmentState>().notNull(),
    why: text().$type<WorkspaceAppAssignmentWhy>(),
    /** As JSON. */
    answer: text(),
    answerFiles: jsonb().$type<WorkspaceAppAssignmentFile[]>().notNull().default([]),
    /** How many answers didn't fit its schema. */
    misfits: integer().notNull().default(0),
    /** How often its agent began, and the run that works on it now or did last. */
    begun: integer().notNull().default(0),
    runId: uuid(),
    /** Since when its workspace is stopped, and it with it: it is given again once that ends. */
    cutAt: timestamp({ withTimezone: true }),
    /** How long its execution waits for it, from when it was given: it starts over as it is given again. */
    waitMs: bigint({ mode: "number" }),
    /** It ended, and the files it was lent or its agent made for it are gone. */
    isCleared: boolean().notNull().default(false),
    stoppedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp({ withTimezone: true }),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_assignments_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_assignments_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_assignments_step_fk",
      columns: [t.stepId],
      foreignColumns: [workspaceAppExecutionSteps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_assignments_agent_fk",
      columns: [t.agentId],
      foreignColumns: [agents.id],
    }).onDelete("set null"),
    index("workspace_app_assignments_line")
      .on(t.appId, t.agentId, t.id)
      .where(sql`${t.state} in ('waiting', 'running')`),
    index("workspace_app_assignments_to_clear")
      .on(t.appId)
      .where(sql`${t.state} not in ('waiting', 'running') and not ${t.isCleared}`),
    index("workspace_app_assignments_run").on(t.runId).where(sql`${t.runId} is not null`),
    index("workspace_app_assignments_visit").on(t.visitId).where(sql`${t.visitId} is not null`),
    index("workspace_app_assignments_execution").on(t.executionId),
    index("workspace_app_assignments_step").on(t.stepId),
    index("workspace_app_assignments_agent").on(t.agentId),
    index("workspace_app_assignments_org").on(t.orgId),
  ],
);
