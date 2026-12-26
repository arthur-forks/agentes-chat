/**
 * What a test did and how it stands, for whoever builds the app (ADR 0412 §6, §7): what people would have got of it, which
 * hosts it really called, and what of it runs by itself. The live app's is read elsewhere, and neither is in the other.
 */
import { APP_TEST_RECORDS_SHOWN } from "@agenteschat/adapters";
import { and, asc, type Database, desc, eq, inArray, isNull, ne, schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import type { AppRef } from "../database/records";
import { type BrowserWait, stepWaitSql } from "../executions/away";
import { executions, steps } from "../executions/state";
import { type AppBuiltLine, linesBuiltAs } from "../in-source";
import { type AppListenerLine, listenersOfApp } from "../listeners/read";
import { logs as listenerLogs } from "../listeners/state";
import { stateColumns, stateOf } from "../standing";
import type { Recorded } from "./records";

const {
  organizations,
  workspaceApps,
  workspaceAppExecutionLogs: executionLogs,
  workspaceAppOutsideCalls: outsideCalls,
  workspaceAppSockets: sockets,
  workspaceAppTestRecords: records,
} = schema;

/** What would have gone to people, and wasn't delivered. */
export interface NotDelivered {
  what: Recorded;
  /** What it was done to, as the code was told of it. */
  thing: string | null;
  said: Record<string, unknown>;
  at: Date;
}
/** One call to an outside service, which really happened. */
export type RealCall = Pick<typeof outsideCalls.$inferSelect, "host" | "method" | "status" | "error" | "at">;

type Execution = typeof executions.$inferSelect;
type Step = typeof steps.$inferSelect;
export interface TestExecution
  extends Pick<Execution, "id" | "name" | "key" | "title" | "state" | "halt" | "startsAt"> {
  /** What its body waits for now. */
  open: (Pick<Step, "kind" | "name" | "dueAt"> & { browser: BrowserWait | null })[];
}
export interface TestListener extends AppListenerLine {
  lines: AppBuiltLine[];
  open: Pick<typeof sockets.$inferSelect, "host" | "openedAt" | "sentBytes" | "receivedBytes">[];
}
export interface TestLook {
  notDelivered: NotDelivered[];
  realCalls: RealCall[];
  executions: TestExecution[];
  listeners: TestListener[];
}

const EXECUTIONS_SHOWN = 20;
const LISTENERS_SHOWN = 20;
const LOG_ROWS_SHOWN = 20;

/** The newest of each. `run`: of what is written down, only what that run did there and then, not what it started. */
export async function lookAtTest(db: Database, test: AppRef, { run }: { run?: string } = {}): Promise<TestLook> {
  const notDelivered = (
    await db
      .select()
      .from(records)
      .where(and(eq(records.appId, test.id), ne(records.what, "run"), run ? eq(records.runId, run) : undefined))
      .orderBy(desc(records.id))
      .limit(APP_TEST_RECORDS_SHOWN)
  ).map(({ what, thing, said, createdAt }) => ({ what: what as Recorded, thing, said, at: createdAt }));
  const { host, method, status, error, at } = outsideCalls;
  const realCalls = await db
    .select({ host, method, status, error, at })
    .from(outsideCalls)
    .where(eq(outsideCalls.appId, test.id))
    .orderBy(desc(outsideCalls.id))
    .limit(APP_TEST_RECORDS_SHOWN);
  return { notDelivered, realCalls, executions: await executionsOf(db, test), listeners: await listenersOf(db, test) };
}

async function executionsOf(db: Database, test: AppRef): Promise<TestExecution[]> {
  const { id, name, key, title, state, halt, startsAt } = executions;
  const found = await db
    .select({ id, name, key, title, state, halt, startsAt })
    .from(executions)
    .where(eq(executions.appId, test.id))
    .orderBy(desc(executions.id))
    .limit(EXECUTIONS_SHOWN);
  if (found.length === 0) return [];
  const those = inArray(
    steps.executionId,
    found.map((one) => one.id),
  );
  const open = await db
    .select({
      ...{ of: steps.executionId, kind: steps.kind, name: steps.name, dueAt: steps.dueAt },
      browser: stepWaitSql(sql`${steps.id}`),
    })
    .from(steps)
    .where(and(those, eq(steps.state, "open")))
    .orderBy(asc(steps.id));
  return found.map((one) => ({
    ...one,
    open: open.flatMap(({ of, ...step }) => (of === one.id ? [step] : [])),
  }));
}

async function listenersOf(db: Database, test: AppRef): Promise<TestListener[]> {
  const [row] = await db
    .select(stateColumns())
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(eq(workspaceApps.id, test.id));
  if (!row) return [];
  const found = (await listenersOfApp(db, test.id, { app: stateOf(row), readsAll: true })).slice(0, LISTENERS_SHOWN);
  const { host, openedAt, sentBytes, receivedBytes } = sockets;
  return Promise.all(
    found.map(async (one) => {
      const said = await db
        .select({ lines: listenerLogs.lines, versionId: listenerLogs.versionId })
        .from(listenerLogs)
        .where(eq(listenerLogs.listenerId, one.id))
        .orderBy(desc(listenerLogs.id))
        .limit(LOG_ROWS_SHOWN);
      const open = await db
        .select({ host, openedAt, sentBytes, receivedBytes })
        .from(sockets)
        .where(and(eq(sockets.appId, test.id), eq(sockets.listenerId, one.id), isNull(sockets.closedAt)))
        .orderBy(asc(sockets.id));
      return { ...one, lines: said.reverse().flatMap(linesBuiltAs), open };
    }),
  );
}

export interface TestExecutionDetail extends TestExecution {
  /** As JSON, and null until it is done. */
  result: string | null;
  steps: Pick<Step, "kind" | "name" | "nth" | "state" | "dueAt" | "result" | "error">[];
  lines: AppBuiltLine[];
  /** What its Steps did in a browser. */
  visits: schema.WorkspaceAppVisitLine[];
}
/** One of a test's executions, with what came of each of its Steps and what they logged. Null: the test has no such one. */
export async function testExecution(db: Database, test: AppRef, id: string): Promise<TestExecutionDetail | null> {
  if (!UUID.test(id)) return null;
  const [found] = await db
    .select()
    .from(executions)
    .where(and(eq(executions.id, id), eq(executions.appId, test.id)));
  if (!found) return null;
  const { kind, name, nth, state, dueAt, result, error } = steps;
  const its = await db
    .select({ kind, name, nth, state, dueAt, result, error, browser: stepWaitSql(sql`${steps.id}`) })
    .from(steps)
    .where(eq(steps.executionId, id))
    .orderBy(desc(steps.id))
    .limit(APP_TEST_RECORDS_SHOWN);
  its.reverse();
  const said = await db
    .select({ lines: executionLogs.lines, versionId: executionLogs.versionId, visits: executionLogs.visits })
    .from(executionLogs)
    .where(eq(executionLogs.executionId, id))
    .orderBy(desc(sql`${executionLogs.at}`))
    .limit(LOG_ROWS_SHOWN);
  return {
    ...{ id, name: found.name, key: found.key, title: found.title, state: found.state, halt: found.halt },
    ...{ startsAt: found.startsAt, result: found.result, steps: its },
    open: its.filter((one) => one.state === "open"),
    lines: said.reverse().flatMap(linesBuiltAs),
    visits: said.flatMap(({ visits }) => visits),
  };
}
