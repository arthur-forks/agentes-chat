/**
 * A test of a Version (ADR 0412 §5, ADR 0404 §8): its code on data of its own. A Version that isn't live gets a row of
 * `workspace_apps` that names the app it is of (`test_of`), and all that code keeps hangs on that row as an app's does on
 * its: a schema, a role and functions of PostgreSQL's, files, executions, Listeners' keys. So nothing here tells a test's
 * data from the app's by looking at it: a call is the one or the other from its start (`testedAs`).
 *
 * What it reaches is the app's own and approved for that (`appItself`, `reach.ts`), and what people would get of it is
 * written down in its place (`records.ts`). It ends in `end.ts`.
 */
import {
  APP_MIGRATION_LOCK_MS,
  APP_TEST_RECORD_DAYS,
  APP_TEST_RECORDS,
  APP_TEST_RUNS_AN_HOUR,
  APP_TEST_UNUSED_MS,
  APP_TESTS,
  APP_UPDATING_LOOK_MS,
  type AppSandbox,
  limitHit,
  type RateLimiter,
} from "@agenteschat/adapters";
import { and, asc, type Database, eq, inArray, lt, schema, sql } from "@agenteschat/db";
import { ConflictError, TooManyError, UnavailableError } from "../../errors";
import { ensureBuilt, noSuchApp } from "../builds";
import type { AppDatabases } from "../database";
import { refusal } from "../database/answers";
import type { AppRef } from "../database/records";
import { migrationProblem } from "../live";
import { type AppMigration, settleShape, versionMigrations } from "../migrations";
import { appArchived } from "../requests";
import { assertAppCanWork, pauseReason, stateColumns, stateOf } from "../standing";
import { type AppVersion, type AppVersionDeps, refOf, testedAs } from "../versions";
import { endTests, testsOf } from "./end";

const { organizations, workspaceApps, workspaceAppTestRecords: records } = schema;

export interface AppTestingDeps extends Pick<AppVersionDeps, "db" | "blobs"> {
  appSandbox: Pick<AppSandbox, "build">;
  /** Null, or left out: this server's database keeps no apps' data, so nothing of a test's either. */
  appDatabases?: Pick<AppDatabases, "migrate"> | null;
  rateLimiter: RateLimiter;
}

/** Counts one against the app's hour, whichever of its Versions is tried and whoever tries it. */
export async function consumeTestRun(limiter: RateLimiter, appId: string): Promise<void> {
  const rule = { limit: APP_TEST_RUNS_AN_HOUR, windowMs: 60 * 60_000 };
  const { allowed, resetAt } = await limiter.consume(`workspace-app-test:${appId}`, rule);
  if (allowed) return;
  const { words, retryAfter } = limitHit(rule, resetAt);
  throw new TooManyError(`Too many Test runs of this app: at most ${words}`, "rate_limited", { retryAfter, words });
}

/** The test a Version has now, as its code runs in it. Null: it has none. */
export async function testOf(db: Database, version: AppVersion, run?: string): Promise<AppVersion | null> {
  const its = and(testsOf(version.appId), eq(workspaceApps.liveVersionId, version.id));
  const [row] = await db.select({ id: workspaceApps.id }).from(workspaceApps).where(its);
  return row ? testedAs(version, row.id, run) : null;
}

/** Refuses what a Paused app doesn't do in a test either: all but a person's read (ADR 0412 §5). */
export async function requireRunning(db: Database, app: Pick<AppRef, "id">): Promise<void> {
  const [row] = await db
    .select(stateColumns())
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(eq(workspaceApps.id, app.id));
  const pause = row && pauseReason(stateOf(row));
  if (pause) throw refusal("paused", { reason: pause });
}

export interface OpenedTest {
  /** With `test`: on data of its own. Without: it is the live one, and trying it is using the app. */
  version: AppVersion;
  /** It began now, with nothing in it. */
  isNew: boolean;
}

/**
 * The Version as whoever tries it runs it, with its Test database made where it has none yet. An app has `APP_TESTS` at
 * most: a new one takes the place of the one unused for longest. `anew`: what the test had goes first. `run`: what the
 * test's record names for what its code does.
 */
export async function openTest(
  deps: AppTestingDeps,
  version: AppVersion,
  { run, anew, signal }: { run?: string; anew?: boolean; signal?: AbortSignal } = {},
): Promise<OpenedTest> {
  const { db } = deps;
  const app = { id: version.appId, orgId: version.orgId };
  await assertAppCanWork(db, app);
  if (anew) await requireRunning(db, app);
  await ensureBuilt({ ...deps, appSandbox: deps.appSandbox }, version, { signal });
  const migrations = await versionMigrations(deps, version);
  const { id, isNew } = await db.transaction(async (tx) => {
    const [its] = await tx
      .select()
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)))
      .for("no key update");
    if (!its || its.deletedAt) throw noSuchApp();
    if (its.archivedAt) throw appArchived();
    if (its.liveVersionId === version.id) return { id: app.id, isNew: false };
    const tests = await tx
      .select({ id: workspaceApps.id, versionId: workspaceApps.liveVersionId })
      .from(workspaceApps)
      .where(testsOf(app.id))
      .orderBy(asc(workspaceApps.testUsedAt), asc(workspaceApps.id));
    const there = tests.find(({ versionId }) => versionId === version.id);
    if (there && !anew) {
      await tx.update(workspaceApps).set({ testUsedAt: sql`now()` }).where(eq(workspaceApps.id, there.id));
      return { id: there.id, isNew: false };
    }
    const others = tests.filter((one) => one !== there);
    const over = [...(there ? [there] : []), ...others.slice(0, Math.max(0, others.length + 1 - APP_TESTS))];
    if (over.length > 0)
      await endTests(
        tx,
        inArray(
          workspaceApps.id,
          over.map((one) => one.id),
        ),
      );
    const id = Bun.randomUUIDv7();
    await tx.insert(workspaceApps).values({
      ...{ id, orgId: app.orgId, testOf: app.id, liveVersionId: version.id, testUsedAt: sql`now()` },
      // No handle an app may have, and nobody reads it.
      ...{ handle: `test-${id}`, name: its.name },
    });
    return { id, isNew: true };
  });
  const opened = { version: testedAs(version, id, run), isNew };
  if (opened.version.test && migrations.length > 0) await makeTables(deps, opened.version, migrations, signal);
  return opened;
}

/** How often one that others got ahead of looks again: for as long as one waits for a lock. */
const LOOKS = APP_MIGRATION_LOCK_MS / APP_UPDATING_LOOK_MS;

/** Runs all of a Version's App migrations, from the first on, where the test's tables aren't its own yet. */
async function makeTables(
  { db, appDatabases }: AppTestingDeps,
  version: AppVersion,
  migrations: readonly AppMigration[],
  signal?: AbortSignal,
): Promise<void> {
  const test = refOf(version);
  for (let looks = 0; looks < LOOKS; looks++) {
    const { mark, versionId } = await settleShape(db, test);
    if (versionId === version.id) return;
    if (!appDatabases) break;
    const answer = await appDatabases.migrate(test, migrations, {
      ...{ mark, versionId: version.id, over: version.id, signal },
    });
    if (answer === null) continue;
    if (answer !== "moved") {
      const { failure } = answer;
      const { text } = migrationProblem(answer);
      if (failure.code === "sql_error" || failure.code === "sql_refused" || failure.code === "store_full") {
        // A Version's App migrations never change: a test of it never comes to run, and takes nobody's place.
        await db.transaction((tx) => endTests(tx, eq(workspaceApps.id, test.id)));
        throw new ConflictError(
          `The test has no data to run on, for the App migrations of Version ${version.number} failed. ${text}`,
          "workspace_app.test_not_made",
        );
      }
      if (!failure.retryable) break;
    }
    signal?.throwIfAborted();
    await Bun.sleep(APP_UPDATING_LOOK_MS);
  }
  throw new UnavailableError(
    "The server's database isn't making a test's tables right now. Nothing is wrong with the app: try again later.",
    "workspace_app.test_not_made",
  );
}

/** Every minute: the tests nobody used for 7 days end, and what one did is kept as long, and no more of it than is read. */
export async function sweepTests(db: Database, now = new Date()): Promise<void> {
  const unused = lt(workspaceApps.testUsedAt, new Date(now.getTime() - APP_TEST_UNUSED_MS));
  await db.transaction((tx) => endTests(tx, unused));
  await db.delete(records).where(lt(records.createdAt, new Date(now.getTime() - APP_TEST_RECORD_DAYS * 86_400_000)));
  await db.execute(sql`
    delete from workspace_app_test_records r using (
      select id, row_number() over (partition by app_id order by id desc) as nth from workspace_app_test_records
    ) o where o.id = r.id and o.nth > ${APP_TEST_RECORDS}`);
}
