/**
 * The Test runs of an app as people read them (ADR 0412 §10): what was tried of which Version, what of it would have reached
 * people and didn't, and what really happened. Apart from the app's own activity, and counted in none of it.
 */
import { APP_TEST_RECORDS_SHOWN } from "@agenteschat/adapters";
import { and, asc, type Database, desc, eq, inArray, lt, ne, type SQL, schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { NotFoundError } from "../../errors";
import {
  type ActivityReader,
  type AppFailureShown,
  activityReader,
  failureShown,
  testReader,
} from "../activity/reader";
import type { Asking } from "../requests";
import { testsOf } from "./end";
import type { NotDelivered, RealCall } from "./look";
import type { Recorded } from "./records";

const {
  agents,
  users,
  workspaceApps: tests,
  workspaceAppOutsideCalls: outsideCalls,
  workspaceAppTestRecords: records,
  workspaceAppVersions: versions,
} = schema;

/** What was tried: a page, or a piece of the code by hand (`runs.ts`). */
export const TEST_RUN_DOES = ["page", "tool", "schedule", "webhook", "message", "listener", "execution"] as const;
export type TestRunDoes = (typeof TEST_RUN_DOES)[number];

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
  next: string | null;
}
/** With what it was given and answered, cut as it was kept. What the app's code wrote is null for a reader of the facts. */
export interface AppTestRunPage extends AppTestRunLine {
  app: AppTestRunsPage["app"];
  readsAll: boolean;
  /** What the platform did or answered in the code's place. */
  note: string | null;
  given: string | null;
  answered: string | null;
  lines: { level: string; text: string; at: string }[] | null;
  /** In the order it happened, with what each would have said. */
  notReached: (Omit<NotDelivered, "said"> & { said: NotDelivered["said"] | null })[];
  calls: RealCall[];
}

const SHOWN = 30;

/** As `runs.ts` and `page.ts` write one down. */
interface Said {
  does?: TestRunDoes;
  name?: string | null;
  did?: string;
  by?: { userId?: string; agentId?: string | null };
  note?: string;
  ms?: number;
  value?: string;
  error?: schema.WorkspaceAppStepError;
  logs?: string;
}

const saidOf = (what: string) => sql`${records.said}->'by'->>${sql.raw(`'${what}'`)}`;
/** By whole names: inside a query of one table a column is written without its own. */
const RUN = {
  id: records.id,
  said: records.said,
  at: records.createdAt,
  version: versions.number,
  person: sql<string | null>`(select u.name from ${users} u where u.id = ${saidOf("userId")})`,
  agent: sql<string | null>`(select a.name from ${agents} a where a.id::text = ${saidOf("agentId")})`,
  notDelivered: sql<number>`(select count(*)::int from workspace_app_test_records r
    where r.app_id = workspace_app_test_records.app_id and r.run_id = workspace_app_test_records.id and r.what <> 'run')`,
  realCalls: sql<number>`(select count(*)::int from workspace_app_outside_calls c
    where c.test_run_id = workspace_app_test_records.id)`,
};
type Row = Omit<AppTestRunLine, "does" | "name" | "ms" | "failure"> & { said: Record<string, unknown> };
const runsWhere = (db: Database, which: SQL | undefined) =>
  db
    .select(RUN)
    .from(records)
    .innerJoin(tests, eq(tests.id, records.appId))
    .innerJoin(versions, eq(versions.id, tests.liveVersionId))
    .where(and(which, eq(records.what, "run")));

function lineOf({ said, ...row }: Row, readsAll: boolean): AppTestRunLine {
  const { does = "tool", name = null, ms = null, error } = said as Said;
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
  const rows = await runsWhere(
    db,
    and(
      testsOf(reader.app.id),
      version === undefined ? undefined : eq(versions.number, version),
      before && UUID.test(before) ? lt(records.id, before) : undefined,
    ),
  )
    .orderBy(desc(records.id))
    .limit(SHOWN + 1);
  const page = rows.slice(0, SHOWN);
  return {
    ...{ app: appOf(reader), readsAll: reader.readsAll },
    runs: page.map((row) => lineOf(row, reader.readsAll)),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function appTestRun(db: Database, asking: Asking, id: string): Promise<AppTestRunPage> {
  const reader = await testReader(db, asking);
  const { readsAll } = reader;
  const [row] = UUID.test(id) ? await runsWhere(db, and(testsOf(reader.app.id), eq(records.id, id))) : [];
  if (!row) throw new NotFoundError("The app has no such Test run", "workspace_app.no_test_run");
  const said = row.said as Said;
  const { host, method, status, error, at } = outsideCalls;
  const [notReached, calls] = await Promise.all([
    notReachedOf(db, reader, id),
    db
      .select({ host, method, status, error, at })
      .from(outsideCalls)
      .where(eq(outsideCalls.testRunId, id))
      .orderBy(asc(outsideCalls.id))
      .limit(APP_TEST_RECORDS_SHOWN),
  ]);
  const own = <T>(what: T | undefined): T | null => (readsAll ? (what ?? null) : null);
  return {
    ...lineOf(row, readsAll),
    ...{ app: appOf(reader), readsAll, note: said.note ?? null },
    ...{ given: own(said.did), answered: own(said.value), lines: own(linesOf(said.logs)) },
    ...{ notReached, calls },
  };
}

/** What a run of a test, or an execution of it, would have given people. */
export async function notReachedOf(
  db: Database,
  { app, readsAll }: Pick<ActivityReader, "app" | "readsAll">,
  run: string,
): Promise<AppTestRunPage["notReached"]> {
  const ofTests = db.select({ id: tests.id }).from(tests).where(testsOf(app.id));
  const rows = await db
    .select()
    .from(records)
    .where(and(eq(records.runId, run), ne(records.what, "run"), inArray(records.appId, ofTests)))
    .orderBy(asc(records.id))
    .limit(APP_TEST_RECORDS_SHOWN);
  return rows.map(({ what, thing, said, createdAt }) => ({
    ...{ what: what as Recorded, thing: readsAll ? thing : null, said: readsAll ? said : null, at: createdAt },
  }));
}

/** They were kept as JSON, cut where there were too many: then they are one line, as they stand. */
function linesOf(logs: string | undefined): AppTestRunPage["lines"] {
  if (logs === undefined) return [];
  try {
    return JSON.parse(logs);
  } catch {
    return [{ level: "info", text: logs, at: "" }];
  }
}
