/**
 * One execution of an app and one Step of it, as whoever looks after the app reads them (ADR 0405 §10, §11). What the app's
 * code wrote has its secrets taken out before it leaves, and is cut to a size a screen can hold.
 */
import {
  APP_EXECUTION_LOG_CHARS,
  APP_EXECUTION_TEXT_CHARS,
  APP_STEP_CALLS_SHOWN,
  APP_STEP_TRIES_KEPT,
  APP_STEPS_SHOWN,
} from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  schema,
  sql,
} from "@agenteschat/db";
import { listsAgentTo } from "../../audience";
import { UUID } from "../../authority";
import { NotFoundError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import { seenTasks } from "../../task-manager";
import { type AssignmentState, type AssignmentWhy, assignments } from "../assignments/state";
import type { TableChanges } from "../database";
import { executionAccounts } from "../executions/accounts";
import { type BrowserWait, stepWaitSql } from "../executions/away";
import { onlyCancels, versionsToGoOnWith } from "../executions/decide";
import type { AppHaltedWhy } from "../executions/halted";
import { type ExecutionStep, executions, steps, work } from "../executions/state";
import { handOffs } from "../hand-offs/state";
import { mayWatch, type OpenVisit, openVisitsOf } from "../hand-offs/watch";
import { type AppBuiltLine, linesBuiltAs } from "../in-source";
import type { Asking } from "../requests";
import { fitWords } from "../said";
import { firings, schedules } from "../schedules/state";
import { testsOf } from "../tests/end";
import { type AppTestRunPage, notReachedOf } from "../tests/ran";
import { type AppVersion, versionOf } from "../versions";
import { calls as webhookCalls, webhooks } from "../webhooks/state";
import { type AppActivityDeps, type AppExecutionLine, lineOf } from "./read";
import {
  type ActivityReader,
  type AppFailureShown,
  type AppVisitLine,
  activityReader,
  failureShown,
  testReader,
  visitsShown,
} from "./reader";

const {
  agents,
  workspaceApps,
  workspaceAppExecutionLogs: logs,
  workspaceAppOutsideCalls: outsideCalls,
  workspaceAppVersions,
} = schema;

/** What the app's code handed over or answered, as the JSON it was. `cut`: there is more of it. */
export interface AppText {
  text: string;
  cut: boolean;
}
/** Read past the cut, so that a secret it goes through is still known for one. */
const BEYOND_CHARS = 64 * 1024;
const startOf = (column: typeof executions.input | typeof executions.result | typeof steps.result) =>
  sql<string | null>`left(${column}, ${APP_EXECUTION_TEXT_CHARS + BEYOND_CHARS})`;
const textOf = (text: string | undefined): AppText | null =>
  text === undefined
    ? null
    : { text: text.slice(0, APP_EXECUTION_TEXT_CHARS), cut: text.length > APP_EXECUTION_TEXT_CHARS };

export interface AppLogShown {
  lines: AppBuiltLine[];
  /** Older lines, or other tries', took all the room there is. */
  cut: boolean;
}

export interface AppExecutionPage extends AppExecutionLine {
  app: { id: string; handle: string; name: string };
  readsAll: boolean;
  /** Of the test of its Version, on data of its own. Then nothing is decided on it here: whoever builds the app does. */
  isTest: boolean;
  /** In a test, what people would have got of it. */
  notReached: AppTestRunPage["notReached"];
  /** A path in the app's own page. */
  link: string | null;
  halted: {
    why: AppHaltedWhy;
    step: string | null;
    stepId: string | null;
    at: Date | null;
    failure: AppFailureShown | null;
  } | null;
  startedBy: {
    via: string;
    person: string | null;
    agent: string | null;
    webhook: string | null;
    schedule: string | null;
    /** The execution one of whose Steps started it. */
    execution: { id: string; function: string; title: string | null } | null;
  };
  /** The Version it goes on with from its next pass. */
  movesTo: number | null;
  /** It begins no sooner. */
  startsAt: Date;
  beganAt: Date | null;
  /** False: it ended so long ago that its input, result, Steps and log are gone. */
  detailed: boolean;
  input: AppText | null;
  result: AppText | null;
  /** What its body logged. */
  log: AppLogShown | null;
  steps: { count: number; notDone: number };
  /** The browsers it has open. `watch`: the reader may see what they show, and `held` who has one in place of its code. */
  browsers: OpenVisit[];
  watch: boolean;
  /** What may be decided on it now. `retry`: the Versions it can go on with. */
  acts: { cancel: boolean; retry: { same: number | null; current: number | null; before: number | null } };
}

const noExecution = () => new NotFoundError("The app has no such execution", "workspace_app.no_execution");

/** One execution of an app that the person looks after, or of a test they may read, with the Version it is on. */
async function found(db: Database, asking: Asking, id: string) {
  const ofTest = and(eq(executions.id, id), eq(executions.orgId, asking.orgId), isNotNull(workspaceApps.testOf));
  const isTest =
    UUID.test(id) &&
    (
      await db
        .select({ id: executions.id })
        .from(executions)
        .innerJoin(workspaceApps, eq(workspaceApps.id, executions.appId))
        .where(ofTest)
    ).length > 0;
  const reader = await (isTest ? testReader : activityReader)(db, asking);
  const its = db.select({ id: workspaceApps.id }).from(workspaceApps).where(testsOf(reader.app.id));
  const { input, result, ...columns } = executionColumns;
  const [row] = UUID.test(id)
    ? await db
        .select({ ...columns, input: startOf(input), result: startOf(result), version: workspaceAppVersions })
        .from(executions)
        .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, executions.versionId))
        .where(
          and(eq(executions.id, id), isTest ? inArray(executions.appId, its) : eq(executions.appId, reader.app.id)),
        )
    : [];
  if (!row) throw noExecution();
  const { version, ...ex } = row;
  return { ...reader, isTest, ex, version: versionOf(version) };
}
const { id, name, title, link, state, halt, haltedAt, startedBy, parentId, webhookCallId, firingId, versionId } =
  executions;
const { movesToId, movedFromId, createdAt, startsAt, beganAt, endedAt } = executions;
const executionColumns = {
  ...{ id, name, title, link, state, halt, haltedAt, startedBy, parentId, webhookCallId, firingId, versionId },
  ...{ movesToId, movedFromId, createdAt, startsAt, beganAt, endedAt },
  ...{ input: executions.input, result: executions.result },
};

/** What a Step that isn't plainly done is: it runs, waits, failed, was tried more than once, or was set aside. */
const notPlainlyDone = or(
  sql`${steps.state} <> 'done'`,
  sql`jsonb_array_length(${steps.tries}) > 1`,
  steps.aside,
) as SQL;

export async function appExecution(deps: AppActivityDeps, asking: Asking, which: string): Promise<AppExecutionPage> {
  const { db } = deps;
  const { app, readsAll, isTest, ex, version } = await found(db, asking, which);
  const member = requireActiveMembership(db, asking.userId, asking.orgId);
  const [[of], [parent], [webhook], [schedule], [body], acts, [movesTo], notReached, browsers, membership] =
    await Promise.all([
      db
        .select({
          count: sql<number>`count(*)::int`,
          notDone: sql<number>`(count(*) filter (where ${notPlainlyDone}))::int`,
        })
        .from(steps)
        .where(eq(steps.executionId, ex.id)),
      db
        .select({ id: executions.id, function: executions.name, title: executions.title })
        .from(executions)
        .where(ex.parentId ? eq(executions.id, ex.parentId) : sql`false`),
      db
        .select({ name: webhooks.name })
        .from(webhookCalls)
        .innerJoin(webhooks, eq(webhooks.id, webhookCalls.webhookId))
        .where(ex.webhookCallId ? eq(webhookCalls.id, ex.webhookCallId) : sql`false`),
      db
        .select({ name: schedules.name })
        .from(firings)
        .innerJoin(schedules, eq(schedules.id, firings.scheduleId))
        .where(ex.firingId ? eq(firings.id, ex.firingId) : sql`false`),
      db
        .select({ lines: logs.lines, versionId: logs.versionId })
        .from(logs)
        .where(readsAll ? eq(logs.id, ex.id) : sql`false`),
      isTest ? NO_ACTS : actsOn(db, app, ex, version),
      db
        .select({ number: workspaceAppVersions.number })
        .from(workspaceAppVersions)
        .where(ex.movesToId ? eq(workspaceAppVersions.id, ex.movesToId) : sql`false`),
      isTest ? notReachedOf(db, { app, readsAll }, ex.id) : [],
      member.then((its) => openVisitsOf(db, ex.id, (agent) => listsAgentTo(agent, asking.userId, its))),
      member,
    ]);
  const { input, result, halt } = ex;
  const [cleanInput, cleanResult] = readsAll
    ? await fitWords(deps, app, executionAccounts(version, ex), [input, result])
    : [];
  const line = lineOf({ ...ex, function: ex.name, version: version.number, startedAt: ex.createdAt }, readsAll);
  const { person, agent, via } = ex.startedBy;
  return {
    ...line,
    app: { id: app.id, handle: app.handle, name: app.name },
    ...{ readsAll, isTest, notReached },
    link: readsAll ? ex.link : null,
    halted: line.halted && {
      ...line.halted,
      stepId: halt?.step ?? null,
      at: ex.haltedAt,
      failure: halt?.error ? failureShown(halt.error, readsAll) : null,
    },
    startedBy: {
      via,
      person: person?.name ?? null,
      agent: agent?.name ?? null,
      webhook: webhook?.name ?? null,
      schedule: schedule?.name ?? null,
      execution: parent ? { ...parent, title: readsAll ? parent.title : null } : null,
    },
    movesTo: movesTo?.number ?? null,
    startsAt: ex.startsAt,
    beganAt: ex.beganAt,
    detailed: input !== null,
    input: textOf(cleanInput),
    result: textOf(cleanResult),
    log: body ? (withinRoom([linesBuiltAs(body)])[0] ?? null) : null,
    steps: of ?? { count: 0, notDone: 0 },
    browsers,
    watch: !isTest && mayWatch(membership, asking.userId, app.ownerUserId),
    acts,
  };
}

type Found = Awaited<ReturnType<typeof found>>;

const NO_ACTS: AppExecutionPage["acts"] = { cancel: false, retry: { same: null, current: null, before: null } };
async function actsOn(
  db: Database,
  app: ActivityReader["app"],
  ex: Found["ex"],
  version: AppVersion,
): Promise<AppExecutionPage["acts"]> {
  const { retry: none } = NO_ACTS;
  if (app.archivedAt) return NO_ACTS;
  const cancel = ex.endedAt === null && ex.state !== "cancelled";
  if (ex.state !== "halted" || !cancel || onlyCancels(ex)) return { cancel, retry: none };
  const numberOf = async (on?: "current" | "before") => {
    const to = await (await versionsToGoOnWith(db, app, on))(ex);
    if (!to) return null;
    if (to === ex.versionId) return on ? null : version.number;
    const [found] = await db
      .select({ number: workspaceAppVersions.number })
      .from(workspaceAppVersions)
      .where(eq(workspaceAppVersions.id, to));
    return found?.number ?? null;
  };
  const [same, current, before] = await Promise.all([numberOf(), numberOf("current"), numberOf("before")]);
  // The one it was on before may be the live one again.
  return { cancel, retry: { same, current, before: before === current ? null : before } };
}

/** The lines of each call, the newest call's first to be kept and in each the first said. */
function withinRoom(all: AppBuiltLine[][]): AppLogShown[] {
  let left = APP_EXECUTION_LOG_CHARS;
  return all.map((lines) => {
    const kept = lines.filter(({ text }) => {
      left -= text.length;
      return left >= 0;
    });
    return { lines: kept, cut: kept.length < lines.length };
  });
}

/**
 * Where a Step, a sleep or a wait stands, in the words people read. `queued`: it is to run, and waits for its turn. `again`:
 * it failed and is to be tried once more, from `dueAt` on. `browser`: it waits for a computer that is off, or for a free browser there.
 * `left`: the execution ended without it.
 */
export type AppStepState =
  | "running"
  | "queued"
  | "again"
  | "browser"
  | "sleeping"
  | "waiting"
  | "done"
  | "failed"
  | "left";
export interface AppStepLine {
  id: string;
  kind: ExecutionStep["kind"];
  /** What its code calls it. A wait's is the event's, or null for one that waits for an execution, an agent's work or a person. */
  name: string | null;
  /** How many of its name came before it. */
  nth: number;
  state: AppStepState;
  /** It waits for an agent's answer. */
  forAgent: boolean;
  /** It waits for a person to come to a page of its browser. */
  forPerson: boolean;
  /** A retry took back the failure that brought the body to it, which hasn't come to it again. */
  aside: boolean;
  tries: number;
  /** When it is tried again, or its sleep or wait is over at the latest. */
  dueAt: Date | null;
  startedAt: Date;
  endedAt: Date | null;
}
const stepColumns = () => ({
  ...{ id: steps.id, kind: steps.kind, name: steps.name, nth: steps.nth, state: steps.state, aside: steps.aside },
  ...{
    // A page that waits for a person has a time of its own.
    dueAt: sql<Date | null>`coalesce(${steps.dueAt}, (select h.due_at from ${handOffs} h
      where h.id = ${steps.waitsForHandOff}))`.mapWith(steps.dueAt),
    waitsFor: steps.waitsFor,
    awaits: steps.waitsForAssignment,
    handOff: steps.waitsForHandOff,
    createdAt: steps.createdAt,
    endedAt: steps.endedAt,
  },
  tries: sql<number>`jsonb_array_length(${steps.tries})`,
  runs: sql<boolean>`${work.claim} is not null`,
  failures: work.failures,
  nextAt: work.dueAt,
  browser: stepWaitSql(sql`${steps.id}`),
});
type StepRow = Pick<
  ExecutionStep,
  "id" | "kind" | "name" | "nth" | "state" | "aside" | "dueAt" | "waitsFor" | "createdAt" | "endedAt"
> & {
  awaits: string | null;
  handOff: string | null;
  tries: number;
  runs: boolean | null;
  failures: number | null;
  nextAt: Date | null;
  browser: BrowserWait | null;
};
function stepLine(row: StepRow, name: string | undefined, now: Date): AppStepLine {
  const { id, kind, nth, aside, tries, createdAt, endedAt } = row;
  const isWork = kind === "do" || kind === "cleanup";
  const again =
    isWork &&
    row.state === "open" &&
    !row.runs &&
    !row.browser &&
    !!row.failures &&
    row.nextAt !== null &&
    row.nextAt > now;
  const open: AppStepState = !isWork
    ? kind === "sleep"
      ? "sleeping"
      : "waiting"
    : row.browser
      ? "browser"
      : row.runs
        ? "running"
        : again
          ? "again"
          : "queued";
  return {
    ...{ id, kind, nth, aside, tries, endedAt },
    name: row.waitsFor || row.awaits || row.handOff ? null : (name ?? null),
    forAgent: row.awaits !== null,
    forPerson: row.handOff !== null,
    state: row.state === "open" ? open : row.state,
    dueAt: row.state !== "open" ? null : isWork ? (again ? row.nextAt : null) : row.dueAt,
    startedAt: createdAt,
  };
}

export interface AppStepsPage {
  steps: AppStepLine[];
  next: string | null;
}

/** An execution's Steps, sleeps and waits, in the order its body came to them. */
export async function appExecutionSteps(
  deps: AppActivityDeps,
  asking: Asking,
  which: string,
  { notDone, after }: { notDone?: boolean; after?: string },
): Promise<AppStepsPage> {
  const { db } = deps;
  const { app, ex, version } = await found(db, asking, which);
  const rows = await db
    .select(stepColumns())
    .from(steps)
    .leftJoin(work, eq(work.id, steps.id))
    .where(
      and(
        eq(steps.executionId, ex.id),
        notDone ? notPlainlyDone : undefined,
        after && UUID.test(after) ? gt(steps.id, after) : undefined,
      ),
    )
    .orderBy(steps.id)
    .limit(APP_STEPS_SHOWN + 1);
  const page = rows.slice(0, APP_STEPS_SHOWN);
  const names = await fitWords(
    deps,
    app,
    executionAccounts(version, ex),
    page.map(({ name }) => name),
  );
  const now = new Date();
  return {
    steps: page.map((row, i) => stepLine(row, names[i], now)),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}

/** One call of a Step. */
export interface AppStepTry {
  at: string;
  /** Null: it was cut off, by no fault of its own, and doesn't count. */
  ended: string | null;
  /** Null: it did what it had to. */
  failure: AppFailureShown | null;
  /** Whether it counts against the Step's retries. */
  counted: boolean;
  /** Null: for the reader to be let in first. */
  log: AppLogShown | null;
  /** Rows changed in each table of the App database. Null: some, and nothing counted them. */
  changes: TableChanges;
  /** What it did in a browser, a line for each command. The element's selector is null for the reader to be let in first. */
  visits: AppVisitLine[];
}
/** Work for an agent, as the Step that gave it says it. */
export interface AppStepWork {
  id: string;
  /** What the app calls the agent. */
  need: string;
  /** Null: gone, one that never took it, or a private one that the reader may not know of. */
  agent: string | null;
  state: AssignmentState;
  why: AssignmentWhy | null;
  /** The agent's task, for whoever may see it. */
  task: string | null;
}
export interface AppStepPage extends AppStepLine {
  readsAll: boolean;
  failure: AppFailureShown | null;
  result: AppText | null;
  /** How often it is tried again and how long one try may take, as its code asks. Null: a sleep or a wait. */
  options: schema.WorkspaceAppStepOptions | null;
  /** The execution whose end it waits for. */
  waitsFor: { id: string; function: string; title: string | null } | null;
  /** The work it gave agents (ADR 0409 §12), or the one whose answer it waits for. */
  work: AppStepWork[];
  /** The newest first. */
  calls: AppStepTry[];
  outside: {
    calls: { host: string; method: string; status: number | null; error: string | null; ms: number; at: Date }[];
    /** Whether there were more than are listed. */
    more: boolean;
  };
}

export async function appExecutionStep(
  deps: AppActivityDeps,
  asking: Asking,
  { execution, step: stepId }: { execution: string; step: string },
): Promise<AppStepPage> {
  const { db } = deps;
  const { app, readsAll, ex, version } = await found(db, asking, execution);
  const [row] = UUID.test(stepId)
    ? await db
        .select({
          ...stepColumns(),
          ...{ error: steps.error, options: steps.options, all: steps.tries, result: startOf(steps.result) },
        })
        .from(steps)
        .leftJoin(work, eq(work.id, steps.id))
        .where(and(eq(steps.id, stepId), eq(steps.executionId, ex.id)))
    : [];
  if (!row) throw new NotFoundError("The execution has no such Step", "workspace_app.no_step");
  const [said, outside, [awaited], given, [name, result]] = await Promise.all([
    db
      .select({ at: logs.at, versionId: logs.versionId, lines: logs.lines, changes: logs.changes, visits: logs.visits })
      .from(logs)
      .where(eq(logs.stepId, row.id))
      .orderBy(desc(logs.at))
      .limit(APP_STEP_TRIES_KEPT),
    db
      .select({
        ...{ host: outsideCalls.host, method: outsideCalls.method, status: outsideCalls.status },
        ...{ error: outsideCalls.error, ms: outsideCalls.ms, at: outsideCalls.at },
      })
      .from(outsideCalls)
      .where(eq(outsideCalls.stepId, row.id))
      .orderBy(desc(outsideCalls.id))
      .limit(APP_STEP_CALLS_SHOWN + 1),
    db
      .select({ id: executions.id, function: executions.name, title: executions.title })
      .from(executions)
      .where(row.waitsFor ? eq(executions.id, row.waitsFor) : sql`false`),
    workOf(db, asking, row.awaits ? eq(assignments.id, row.awaits) : eq(assignments.stepId, row.id)),
    fitWords(deps, app, executionAccounts(version, ex), [row.name, readsAll ? row.result : null]),
  ]);
  const { error, options } = row;
  return {
    ...stepLine(row, name, new Date()),
    readsAll,
    failure: error ? failureShown(error, readsAll) : null,
    result: textOf(result),
    options,
    waitsFor: awaited ? { ...awaited, title: readsAll ? awaited.title : null } : null,
    work: given,
    calls: triesOf(row.all, said, readsAll),
    outside: { calls: outside.slice(0, APP_STEP_CALLS_SHOWN), more: outside.length > APP_STEP_CALLS_SHOWN },
  };
}

async function workOf(db: Database, { orgId, userId }: Asking, which: SQL): Promise<AppStepWork[]> {
  const rows = await db
    .select({ work: assignments, agent: agents })
    .from(assignments)
    .leftJoin(agents, and(eq(agents.id, assignments.agentId), isNull(agents.deletedAt)))
    .where(which)
    .orderBy(assignments.id)
    .limit(APP_STEP_CALLS_SHOWN);
  if (rows.length === 0) return [];
  const [membership, seen] = await Promise.all([
    requireActiveMembership(db, userId, orgId),
    seenTasks(
      db,
      userId,
      orgId,
      rows.flatMap(({ work }) => work.runId ?? []),
    ),
  ]);
  return rows.map(({ work: { id, need, state, why, runId }, agent }) => {
    const task = runId && seen.has(runId) ? runId : null;
    return {
      ...{ id, need, state, why, task },
      agent: agent && (task || listsAgentTo(agent, userId, membership)) ? agent.name : null,
    };
  });
}

/** Its tries, each with what it logged and changed. One that was cut off by no fault of its own left only that. */
function triesOf(
  tries: schema.WorkspaceAppStepTry[],
  said: Pick<typeof logs.$inferSelect, "at" | "versionId" | "lines" | "changes" | "visits">[],
  readsAll: boolean,
): AppStepTry[] {
  const by = new Map(said.map((one) => [one.at.toISOString(), one]));
  const ended = new Map(tries.map((one) => [one.at, one]));
  const all = [...new Set([...by.keys(), ...ended.keys()])].sort().reverse().slice(0, APP_STEP_TRIES_KEPT);
  const shown = withinRoom(
    all.map((at) => {
      const row = by.get(at);
      return row ? linesBuiltAs(row) : [];
    }),
  );
  return all.map((at, i) => {
    const one = ended.get(at);
    return {
      at,
      ended: one?.ended ?? null,
      failure: one?.error ? failureShown(one.error, readsAll) : null,
      counted: one?.counted ?? false,
      log: readsAll ? (shown[i] ?? null) : null,
      changes: by.get(at)?.changes ?? {},
      visits: visitsShown(by.get(at)?.visits ?? [], readsAll),
    };
  });
}
