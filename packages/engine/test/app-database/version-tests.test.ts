/**
 * Tests of a Version on a real PostgreSQL (ADR 0412 §5, ADR 0404 §8): what the server itself refuses a test's role, a test that
 * two servers begin at once, one that ends while a backup is made and while its code writes, and `EXPLAIN` of what isn't run.
 * Run by `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryPubSub, createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, isNotNull, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import { BusyJobError, makeVersionLive, openTest, runAppDeletion, setAppsOn, submitAppVersion } from "../../src/index";
import { BACKUP_LOCK, FUNCTIONS_SCHEMA, namesOf } from "../../src/workspace-apps/database/shape";
import { runOnTest } from "../../src/workspace-apps/tests/data";
import { type AppVersion, refOf } from "../../src/workspace-apps/versions";
import { carry, LASTING } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "tested_apps";
const { workspaceApps, workspaceAppDatabases } = schema;
type Carried = Awaited<ReturnType<typeof carry>>;
let admin: DatabaseHandle;
const handles: DatabaseHandle[] = [];
const servers: Carried[] = [];
let orgId: string;
const userId = crypto.randomUUID();
const db = (at = 0) => (handles[at] as DatabaseHandle).db;
const databases = (at = 0) => (servers[at] as Carried).databases;

let built: ReturnType<Carried["sandbox"]["build"]> | undefined;
const deps = (at = 0) => {
  const one = servers[at] as Carried;
  return {
    ...{ db: db(at), pubsub: createMemoryPubSub(), blobs: one.blobs, appDatabases: one.databases },
    ...{ rateLimiter: createMemoryRateLimiter(), executions: one.executions.deps },
    appSandbox: {
      ...one.appSandbox,
      build: (build: Parameters<typeof one.sandbox.build>[0]) => (built ??= one.sandbox.build(build)),
    },
  };
};
let made = 0;
/** An app whose Version 1 is live with a note in it, and `more` Versions that aren't. */
async function appOf(more: number) {
  const at = `tested-${++made}`;
  const [app] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle: at, name: at, ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  if (!app) throw new Error("no app");
  const versions: AppVersion[] = [];
  for (let base = 0; base <= more; base++) {
    const files = source({ ...LASTING, "README.md": `Version ${base + 1}` });
    const change = { orgId, appId: app.id, base: base || null, files, message: "Mine", by: { userId } };
    const kept = await submitAppVersion(deps() as never, { ...change, held: base > 0 });
    if (!kept.ok) throw new Error(JSON.stringify(kept));
    versions.push(kept.version);
  }
  await write(0, app, "the app's");
  return { app, versions };
}
const write = (at: number, app: { id: string; orgId: string }, what: string) =>
  databases(at).run(
    app,
    [{ text: "insert into notes (execution, what) values (gen_random_uuid(), $1)", values: [what] }],
    { readOnly: false },
  );
const open = (version: AppVersion, at = 0) => openTest(deps(at) as never, version).then((one) => one.version);
const names = async (appId: string) => {
  const [row] = await db().select().from(workspaceAppDatabases).where(eq(workspaceAppDatabases.appId, appId));
  return namesOf(row?.id as string);
};
const notesOf = async (appId: string) =>
  rowsOf<{ what: string }>(
    await db().execute(sql.raw(`select what from ${(await names(appId)).schema}.notes order by id`)),
  ).map(({ what }) => what);
const schemas = async (name: string) =>
  rowsOf(await db().execute(sql`select from pg_namespace where nspname = ${name}`)).length;
const testsOf = (appId: string) =>
  db()
    .select()
    .from(workspaceApps)
    .where(and(eq(workspaceApps.testOf, appId), isNull(workspaceApps.deletedAt)));

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  for (let i = 0; i < 2; i++) handles.push(createDatabase({ url: at.href, poolMax: 8 }));
  await handles[0]?.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  for (const handle of handles) servers.push(await carry(handle, at.href));
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const one of servers) await one.close();
  for (const handle of handles) await handle.close();
  await admin?.close();
});

describe.skipIf(!SERVER)("a test of a Version", () => {
  test("may not touch its app's tables or functions, nor the app its test's, whatever the statement", async () => {
    const { app, versions } = await appOf(1);
    const its = refOf(await open(versions[1] as AppVersion));
    await write(0, its, "the test's");
    const [live, tested] = [await names(app.id), await names(its.id)];
    const as = (role: string, text: string) =>
      db()
        .transaction(async (tx) => {
          await tx.execute(sql.raw(`set local role ${role}`));
          await tx.execute(sql.raw(text));
        })
        .then(
          () => "done",
          (error) => String(error.cause?.code ?? error.code),
        );
    for (const [one, other] of [
      [tested, live],
      [live, tested],
    ] as const) {
      expect(await as(one.schema, `select * from ${one.schema}.notes`)).toBe("done");
      for (const text of [
        `select * from ${other.schema}.notes`,
        `insert into ${other.schema}.notes (execution, what) values (gen_random_uuid(), 'mine')`,
        `drop table ${other.schema}.notes`,
        `create table ${other.schema}.mine (id int)`,
        `drop schema ${other.schema} cascade`,
        `select ${FUNCTIONS_SCHEMA}.${other.run}('delete from ${other.schema}.notes')`,
        `select ${FUNCTIONS_SCHEMA}.${other.plan}('select 1')`,
        "select * from public.workspace_app_test_records",
      ])
        expect([text, await as(one.schema, text)]).toEqual([text, "42501"]);
    }
    expect(await notesOf(app.id)).toEqual(["the app's"]);
    expect(await notesOf(its.id)).toEqual(["the test's"]);
    // The server's own check finds nothing amiss with a test beside its app.
    await databases().check();
    expect(await db().$count(workspaceAppDatabases, isNotNull(workspaceAppDatabases.broken))).toBe(0);
  }, 60_000);

  test("is one, whichever servers begin it at once, and four begun at once leave three", async () => {
    const { app, versions } = await appOf(4);
    const second = versions[1] as AppVersion;
    const opened = await Promise.all([0, 1, 0, 1, 0, 1].map((at) => open(second, at)));
    expect(new Set(opened.map((one) => refOf(one).id)).size).toBe(1);
    const its = refOf(opened[0] as AppVersion);
    await Promise.all([0, 1, 0, 1].map((at) => write(at, its, "x")));
    expect(await notesOf(its.id)).toHaveLength(4);
    await Promise.allSettled(versions.slice(1).map((one, i) => open(one, i % 2)));
    expect(await testsOf(app.id)).toHaveLength(3);
    expect(await notesOf(app.id)).toEqual(["the app's"]);
  }, 60_000);

  test("ends at once while a backup is made, and its tables go once that is over", async () => {
    const { app, versions } = await appOf(1);
    const its = refOf(await open(versions[1] as AppVersion));
    const { schema: name } = await names(its.id);
    await db(1).transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${sql.raw(String(BACKUP_LOCK))})`);
      await makeVersionLive(deps() as never, { orgId, userId, app: app.id }, { version: 2, live: 1 });
      expect(await testsOf(app.id)).toEqual([]);
      await expect(runAppDeletion({ db: db() }, its)).rejects.toBeInstanceOf(BusyJobError);
      expect(await schemas(name)).toBe(1);
    });
    await db().update(workspaceApps).set({ eraseFrom: sql`now()` }).where(eq(workspaceApps.id, its.id));
    await runAppDeletion({ db: db() }, its);
    expect(await schemas(name)).toBe(0);
    expect(await notesOf(app.id)).toEqual(["the app's"]);
  }, 60_000);

  test("that ends as its code writes takes all of it away, and the app goes on", async () => {
    const { app, versions } = await appOf(1);
    const its = refOf(await open(versions[1] as AppVersion));
    const { schema: name } = await names(its.id);
    let isOver = false;
    let wrote = 0;
    const writers = [0, 1, 0, 1].map(async (at) => {
      while (!isOver)
        await write(at, its, "still").then(
          () => wrote++,
          () => Bun.sleep(5),
        );
    });
    while (wrote < 20) await Bun.sleep(5);
    await makeVersionLive(deps() as never, { orgId, userId, app: app.id }, { version: 2, live: 1 });
    await db().update(workspaceApps).set({ eraseFrom: sql`now()` }).where(eq(workspaceApps.id, its.id));
    for (;;) {
      const busy = await runAppDeletion({ db: db() }, its).then(
        () => null,
        (error) => error,
      );
      if (busy === null) break;
      if (!(busy instanceof BusyJobError)) throw busy;
      await Bun.sleep(50);
    }
    isOver = true;
    await Promise.all(writers);
    expect(await schemas(name)).toBe(0);
    expect(await db().$count(workspaceApps, eq(workspaceApps.id, its.id))).toBe(0);
    await write(1, app, "after");
    expect(await notesOf(app.id)).toEqual(["the app's", "after"]);
  }, 60_000);

  test("says how a statement would run, and runs none of it", async () => {
    const { versions } = await appOf(1);
    const its = refOf(await open(versions[1] as AppVersion));
    await write(0, its, "one");
    const plan = await runOnTest(databases(), its, "explain delete from notes where id > 0");
    expect(JSON.stringify(plan)).toContain("Delete on");
    expect(await notesOf(its.id)).toEqual(["one"]);
    for (const text of ["explain analyze delete from notes", "explain (analyze) delete from notes"])
      await expect(runOnTest(databases(), its, text)).rejects.toMatchObject({ failure: { code: "sql_refused" } });
    expect(await notesOf(its.id)).toEqual(["one"]);
  }, 60_000);
});
