/**
 * The Test runs of an app as people read them (ADR 0412 §10): what was tried of which Version, what of it would have reached
 * people and didn't, and what really happened. Apart from the app's own activity, and counted in none of it.
 */
import { APP_LISTENER_KEYS, APP_TEST_RECORDS_SHOWN } from "@agenteschat/adapters";
import { and, asc, type Database, desc, eq, inArray, lt, ne, type SQL, schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { NotFoundError } from "../../errors";
import {
  type ActivityReader,
  type AppFailureShown,
  type AppVisitLine,
  activityReader,
  failureShown,
  testReader,
  visitsShown,
} from "../activity/reader";
import { type AppBuiltLine, linesBuiltAs } from "../in-source";
import { logs as listenerLogs, listeners } from "../listeners/state";
import type { Makes } from "../made/approved";
import type { Asking } from "../requests";
import { type AppVersion, versionOf } from "../versions";
import { testsOf } from "./end";
import type { RealCall } from "./look";
import { RECORDED, type Recorded, type RecordedSaid, type RunSaid, type TestRunDoes } from "./records";

const {
  agents,
  users,
  workspaceApps: tests,
  workspaceAppExecutionLogs: executionLogs,
  workspaceAppExecutions: executions,
  workspaceAppOutsideCalls: outsideCalls,
  workspaceAppTestRecords: records,
  workspaceAppVersions: versions,
} = schema;

export const TEST_NOT_REACHED = RECORDED;

export interface AppTestRunLine {
  id: string;
  version: number;
  does: TestRunDoes;
  /** Which one, as the app's code calls it. Null: a page, or nothing that has a name. */
  name: string | null;
  at: Date;
  /** Null: a page, which is open for as long as somebody looks. */
  ms: number | null;
  /** Who it was for. Null: their account is gone. */
  person: string | null;
  /** The agent that did it. Null: the person themselves. */
  agent: string | null;
  failure: AppFailureShown | null;
  notDelivered: number;
  realCalls: number;
}
export interface AppTestRunsPage {
  app: { id: string; handle: string; name: string };
  /** False: the facts alone. */
  readsAll: boolean;
  runs: AppTestRunLine[];
  /** What keeps running of a test, after whatever started it: what it did is its own. With the first of the runs alone. */
  listeners: AppTestRunLine[];
  next: string | null;
}
/** What a test would have given people, as they would have had it (ADR 0412 §10). */
export interface AppNotReached {
  what: Recorded;
  at: Date;
  /** Of something it would have made or changed. */
  kind: Makes | null;
  /** The place it was for, in the words of the app's own Need. Null: none, or for a reader of the facts. */
  place: string | null;
  /** Whom it was for by what they may do with the app. Null: people by name, or nobody in particular. */
  to: "audience" | "use" | "edit" | null;
  /** Their names: whom it tells, who has the task, whom it is shared with. */
  people: string[];
  /** What the app's code wrote. Null: the facts alone are read. */
  said: AppNotReachedSaid | null;
}
/** Each where it had one. */
export interface AppNotReachedSaid {
  title?: string;
  text?: string;
  /** A path of the app's page. */
  link?: string;
  /** A notice that waits for whoever it tells. */
  waits?: boolean;
  files?: { name: string; size: number | null }[];
  folder?: string;
  labels?: string[];
  due?: string;
  priority?: string;
  status?: string;
}
/** With what it was given and answered, cut as it was kept. What the app's code wrote is null for a reader of the facts. */
export interface AppTestRunPage extends AppTestRunLine {
  app: AppTestRunsPage["app"];
  readsAll: boolean;
  given: string | null;
  answered: string | null;
  lines: AppBuiltLine[] | null;
  /** In the order it happened, with what each would have said. */
  notReached: AppNotReached[];
  calls: RealCall[];
  /** What the executions it started did in a browser, a line for each command: it really happened too. */
  visits: AppVisitLine[];
}

const SHOWN = 30;
/** Of a Listener, the rows of its log that are read, the newest: each holds what it said in a moment. */
const LISTENER_LOGS = 20;

const saidOf = (what: string) => sql`${records.said}->'by'->>${sql.raw(`'${what}'`)}`;
/** By whole names: inside a query of one table a column is written without its own. */
const RUN = {
  id: records.id,
  said: records.said,
  at: records.createdAt,
  version: versions.number,
  versionId: versions.id,
  person: sql<string | null>`(select u.name from ${users} u where u.id = ${saidOf("userId")})`,
  agent: sql<string | null>`(select a.name from ${agents} a where a.id::text = ${saidOf("agentId")})`,
  notDelivered: sql<number>`(select count(*)::int from workspace_app_test_records r
    where r.app_id = workspace_app_test_records.app_id and r.run_id = workspace_app_test_records.id and r.what <> 'run')`,
  realCalls: sql<number>`(select count(*)::int from workspace_app_outside_calls c
    where c.test_run_id = workspace_app_test_records.id)`,
};
type Row = Omit<AppTestRunLine, "does" | "name" | "ms" | "failure"> & {
  said: Record<string, unknown>;
  versionId: string;
};
const runsWhere = (db: Database, which: SQL | undefined) =>
  db
    .select(RUN)
    .from(records)
    .innerJoin(tests, eq(tests.id, records.appId))
    .innerJoin(versions, eq(versions.id, tests.liveVersionId))
    .where(and(which, eq(records.what, "run")));

/** A Listener's copy says and calls under its key's own id, so that id stands for its run. */
async function listenersOf(db: Database, which: SQL | undefined): Promise<AppTestRunLine[]> {
  const { id, name, createdAt: at } = listeners;
  const rows = await db
    .select({
      ...{ id, name, at, version: versions.number, person: users.name },
      notDelivered: sql<number>`(select count(*)::int from workspace_app_test_records r
        where r.app_id = workspace_app_listeners.app_id and r.run_id = workspace_app_listeners.id)`,
      realCalls: sql<number>`(select count(*)::int from workspace_app_outside_calls c
        where c.test_run_id = workspace_app_listeners.id)`,
    })
    .from(listeners)
    .innerJoin(tests, eq(tests.id, listeners.appId))
    .innerJoin(versions, eq(versions.id, tests.liveVersionId))
    .leftJoin(users, eq(users.id, listeners.startedByUserId))
    .where(which)
    .orderBy(desc(listeners.id))
    .limit(APP_LISTENER_KEYS);
  return rows.map((row) => ({ ...row, does: "listener", ms: null, agent: null, failure: null }));
}

function lineOf({ said, versionId: _, ...row }: Row, readsAll: boolean): AppTestRunLine {
  const { does = "tool", name = null, ms = null, error } = said as RunSaid;
  return { ...row, does, name, ms, failure: error ? failureShown(error, readsAll) : null };
}
const appOf = ({ app: { id, handle, name } }: ActivityReader) => ({ id, handle, name });

/** The newest first. `version`: of that one's test alone, which is all that somebody with no more than the edit level reads. */
export async function appTestRuns(
  db: Database,
  asking: Asking,
  { version, before }: { version?: number; before?: string } = {},
): Promise<AppTestRunsPage> {
  const reader = await (version === undefined ? activityReader : testReader)(db, asking);
  const ofTests = and(testsOf(reader.app.id), version === undefined ? undefined : eq(versions.number, version));
  const rows = await runsWhere(db, and(ofTests, before && UUID.test(before) ? lt(records.id, before) : undefined))
    .orderBy(desc(records.id))
    .limit(SHOWN + 1);
  const page = rows.slice(0, SHOWN);
  return {
    ...{ app: appOf(reader), readsAll: reader.readsAll },
    runs: page.map((row) => lineOf(row, reader.readsAll)),
    listeners: before ? [] : await listenersOf(db, ofTests),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function appTestRun(db: Database, asking: Asking, id: string): Promise<AppTestRunPage> {
  const reader = await testReader(db, asking);
  const { readsAll } = reader;
  const its = testsOf(reader.app.id);
  const [row] = UUID.test(id) ? await runsWhere(db, and(its, eq(records.id, id))) : [];
  const [listener] = row || !UUID.test(id) ? [] : await listenersOf(db, and(its, eq(listeners.id, id)));
  const line = row ? lineOf(row, readsAll) : listener;
  if (!line) throw new NotFoundError("The app has no such Test run", "workspace_app.no_test_run");
  const said = (row?.said ?? {}) as RunSaid;
  const { host, method, status, error, at } = outsideCalls;
  const [notReached, calls, visits] = await Promise.all([
    notReachedOf(db, reader, id),
    db
      .select({ host, method, status, error, at })
      .from(outsideCalls)
      .where(eq(outsideCalls.testRunId, id))
      .orderBy(asc(outsideCalls.id))
      .limit(APP_TEST_RECORDS_SHOWN),
    visitsOfRun(db, reader.app.id, id),
  ]);
  const own = <T>(what: T | undefined): T | null => (readsAll ? (what ?? null) : null);
  const lines = listener
    ? await linesOfListener(db, id)
    : linesBuiltAs({ lines: linesOf(said.logs), versionId: row?.versionId ?? null });
  return {
    ...line,
    ...{ app: appOf(reader), readsAll },
    ...{ given: own(said.did), answered: own(said.value), lines: own(lines) },
    ...{ notReached, calls, visits: visitsShown(visits, readsAll) },
  };
}

async function visitsOfRun(db: Database, appId: string, run: string) {
  const { executionId, at, visits } = executionLogs;
  const rows = await db
    .select({ visits })
    .from(executionLogs)
    .innerJoin(executions, eq(executions.id, executionId))
    .innerJoin(tests, eq(tests.id, executions.appId))
    .where(and(testsOf(appId), sql`${executions.startedBy}->>'run' = ${run}`, sql`${visits} <> '[]'::jsonb`))
    .orderBy(desc(at))
    .limit(APP_TEST_RECORDS_SHOWN);
  return rows.reverse().flatMap((row) => row.visits);
}

/** What a run of a test, or an execution of it, would have given people. */
export async function notReachedOf(
  db: Database,
  { app, readsAll }: Pick<ActivityReader, "app" | "readsAll">,
  run: string,
): Promise<AppNotReached[]> {
  const rows = await db
    .select({ what: records.what, said: records.said, at: records.createdAt, version: versions })
    .from(records)
    .innerJoin(tests, eq(tests.id, records.appId))
    .innerJoin(versions, eq(versions.id, tests.liveVersionId))
    .where(and(eq(records.runId, run), ne(records.what, "run"), testsOf(app.id)))
    .orderBy(asc(records.id))
    .limit(APP_TEST_RECORDS_SHOWN);
  const told = rows.map(({ said, ...row }) => ({
    ...row,
    said: said as RecordedSaid,
    for: peopleIn(said as RecordedSaid),
  }));
  const ids = [...new Set(told.flatMap((row) => row.for))];
  const named = ids.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))
    : [];
  const names = new Map(named.map(({ id, name }) => [id, name]));
  return told.map(({ what, said, at, version, for: its }) => ({
    ...{ what: what as Recorded, at, kind: said.kind ?? null },
    place: readsAll && said.in ? placeLabel(versionOf(version).declaration, said.in) : null,
    to:
      said.to && typeof said.to === "object" && "level" in said.to
        ? said.to.level
        : said.to === "audience"
          ? "audience"
          : null,
    people: its.flatMap((id) => names.get(id) ?? []),
    said: readsAll ? wordsOf(said) : null,
  }));
}

const peopleIn = ({ to, for: taker, sharedWith = [] }: RecordedSaid): string[] => [
  ...(to && typeof to === "object" && "person" in to ? [to.person] : []),
  ...(taker ? [taker] : []),
  ...sharedWith,
];
const placeLabel = ({ needs }: AppVersion["declaration"], need: string): string =>
  (Object.hasOwn(needs, need) ? needs[need]?.label : undefined) ?? need;
function wordsOf({ title, name, text, line, description, files, ...said }: RecordedSaid): AppNotReachedSaid {
  const { link, waits, folder, labels, due, priority, status } = said;
  return {
    ...{ link: link ?? undefined, waits, folder, labels, status },
    ...{ due: due ?? undefined, priority: priority ?? undefined },
    title: title ?? name,
    text: text ?? line ?? description,
    files: files?.map(({ path, size }) => ({ name: path.slice(path.lastIndexOf("/") + 1), size })),
  };
}

async function linesOfListener(db: Database, id: string): Promise<NonNullable<AppTestRunPage["lines"]>> {
  const newest = await db
    .select({ lines: listenerLogs.lines, versionId: listenerLogs.versionId })
    .from(listenerLogs)
    .where(eq(listenerLogs.listenerId, id))
    .orderBy(desc(listenerLogs.id))
    .limit(LISTENER_LOGS);
  return newest.reverse().flatMap(linesBuiltAs);
}
/** They were kept as JSON, cut where there were too many: then they are one line, as they stand. */
function linesOf(logs: string | undefined): AppBuiltLine[] {
  if (logs === undefined) return [];
  try {
    return JSON.parse(logs);
  } catch {
    return [{ level: "info", text: logs, at: "" }];
  }
}
