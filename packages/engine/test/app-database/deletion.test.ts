/**
 * An app deleted on a real PostgreSQL (ADR 0414 §6, ADR 0404 §13): one of many tables, rows and Step receipts goes in batches
 * while another app is answered, a deletion and a backup take turns, two servers do it at once, and what the app does as
 * it goes ends in words of the platform's. Run by `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APP_DROP_LOCKS, createMemoryPubSub, createMemoryRateLimiter } from "@agenteschat/adapters";
import { createDatabase, type DatabaseHandle, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  askAppDownload,
  BusyJobError,
  deleteWorkspaceApp,
  EXECUTION_JOB,
  processOutbox,
  runAppDeletion,
  setAppsOn,
  startExecutions,
  submitAppVersion,
  writeAppDownload,
} from "../../src/index";
import { BACKUP_LOCK } from "../../src/workspace-apps/database/shape";
import { carry, LASTING } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "deleted_apps";
type Carried = Awaited<ReturnType<typeof carry>>;
type App = { id: string; orgId: string };
let handle: DatabaseHandle;
let second: DatabaseHandle;
let admin: DatabaseHandle;
let one: Carried;
let orgId: string;
const userId = crypto.randomUUID();
const pubsub = createMemoryPubSub();

let built: ReturnType<Carried["sandbox"]["build"]> | undefined;
let made = 0;
const deps = () => ({
  db: handle.db,
  pubsub,
  blobs: one.blobs,
  appDatabases: one.databases,
  rateLimiter: createMemoryRateLimiter(),
  executions: one.executions.deps,
  appSandbox: {
    ...one.appSandbox,
    build: (build: Parameters<typeof one.sandbox.build>[0]) => (built ??= one.sandbox.build(build)),
  },
});
async function appOf(): Promise<App> {
  const at = `gone-${++made}`;
  const [app] = await handle.db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: at, name: at, ownerUserId: userId })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  if (!app) throw new Error("no app");
  const change = { orgId, appId: app.id, base: null, files: source(LASTING), message: "Mine", by: { userId } };
  const kept = await submitAppVersion(deps() as never, change);
  if (!kept.ok || !kept.live) throw new Error(JSON.stringify(kept));
  return app;
}
const remove = (app: App) => deleteWorkspaceApp(deps() as never, { orgId, userId, app: app.id });
const start = (app: App, name: string, many = 1) =>
  startExecutions(one.executions.deps, app, {
    ...{ name, by: { via: "page" } },
    starts: Array.from({ length: many }, (_, i) => ({ input: String(i) })),
  });
const nameOf = async (app: App) => {
  const { id, appId } = schema.workspaceAppDatabases;
  const [row] = await handle.db.select({ id }).from(schema.workspaceAppDatabases).where(eq(appId, app.id));
  return `app_${row?.id.replaceAll("-", "")}`;
};
const answered = (app: App) =>
  one.databases.run(
    app,
    [{ text: "insert into notes (execution, what) values (gen_random_uuid(), 'x')", values: [] }],
    {
      readOnly: false,
    },
  );
/** What is there of it: its schema and role by the name it had, its row, its executions and their receipts. */
async function leftOf(app: App, name: string) {
  const [left] = rowsOf<Record<string, number>>(
    await handle.db.execute(sql`select (select count(*) from pg_namespace where nspname = ${name})::int as schemas,
      (select count(*) from pg_roles where rolname = ${name})::int as roles,
      (select count(*) from workspace_apps where id = ${app.id})::int as apps,
      (select count(*) from workspace_app_executions where app_id = ${app.id})::int as executions,
      (select count(*) from outbox where payload::text like ${`%${app.id}%`})::int as jobs`),
  );
  return left;
}
const NOTHING = { schemas: 0, roles: 0, apps: 0, executions: 0, jobs: 0 };

beforeAll(async () => {
  if (!SERVER) return;
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handle = createDatabase({ url: at.href, poolMax: 12 });
  second = createDatabase({ url: at.href, poolMax: 4 });
  await handle.migrate();
  const [org] = await handle.db.insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  await handle.db.insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await handle.db.insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  one = await carry(handle, at.href);
  setAppsOn(true);
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  await one?.close();
  await second?.close();
  await handle?.close();
  // All of the tests' data is in memory, and this one's is large.
  await admin?.db.execute(sql.raw(`drop database if exists ${NAME} with (force)`));
  await admin?.close();
});

const TABLES = 350;
const ROWS = 300_000;
const RECEIPTS = 300_000;

describe.if(SERVER !== undefined)("an app of many tables, rows and Step receipts", () => {
  test("goes in batches: no lock is held for long, and another app is answered meanwhile", async () => {
    const [large, beside] = [await appOf(), await appOf()];
    const name = await nameOf(large);
    await handle.db.transaction(async (tx) => {
      const run = (text: string) => tx.execute(sql.raw(text));
      await run(`set local role ${name}`);
      for (let i = 0; i < TABLES; i++)
        await run(`create table ${name}.t${i} (id bigint generated always as identity primary key,
          name text not null unique, at timestamptz not null default now(), of bigint references ${name}.notes (id))`);
      await run("reset role");
    });
    await handle.db.execute(
      sql.raw(`insert into ${name}.t0 (name) select 'row ' || i from generate_series(1, ${ROWS}) i`),
    );
    const [execution] = await start(large, "small");
    for (let i = 0; i < 5; i++) await start(large, "small", 1000);
    await handle.db.execute(sql`
      with steps as (
        insert into workspace_app_execution_steps (id, org_id, execution_id, seq, kind, name, nth, state)
        select gen_random_uuid(), ${orgId}, ${execution?.id}, 100 + i, 'do', 'many ' || i, 0, 'done' from generate_series(1, 30) i returning id)
      insert into workspace_app_step_receipts (step_id, what, org_id, answer)
        select id, gen_random_uuid(), ${orgId}, '[]' from steps, generate_series(1, ${RECEIPTS / 30})`);

    let isOver = false;
    const slowest = { call: 0, start: 0 };
    const timed = async (what: keyof typeof slowest, work: () => Promise<unknown>) => {
      while (!isOver) {
        const from = performance.now();
        await work();
        slowest[what] = Math.max(slowest[what], performance.now() - from);
        await Bun.sleep(5);
      }
    };
    const most = { locks: 0, ms: 0 };
    const look = async () => {
      while (!isOver) {
        const [row] = rowsOf<{ locks: number; ms: number }>(
          await second.db.execute(sql`select
            coalesce((select max(n) from (select count(*)::int as n from pg_locks group by pid) l), 0) as locks,
            coalesce((select max(extract(epoch from clock_timestamp() - xact_start) * 1000)
              from pg_stat_activity where datname = ${NAME} and pid <> pg_backend_pid()), 0)::float8 as ms`),
        );
        most.locks = Math.max(most.locks, row?.locks ?? 0);
        most.ms = Math.max(most.ms, row?.ms ?? 0);
        await Bun.sleep(10);
      }
    };
    const others = [timed("call", () => answered(beside)), timed("start", () => start(beside, "small")), look()];
    await remove(large);
    await runAppDeletion({ db: handle.db }, large);
    isOver = true;
    await Promise.all(others);
    expect(await leftOf(large, name)).toEqual(NOTHING);
    // `notes`, which every table names, goes first and alone.
    expect(most.locks).toBeLessThan(APP_DROP_LOCKS * 1.2);
    expect(most.ms).toBeLessThan(2000);
    expect(slowest.call).toBeLessThan(2000);
    expect(slowest.start).toBeLessThan(2000);
  }, 120_000);
});

describe.if(SERVER !== undefined)("a deletion", () => {
  test("that meets a backup hands its job back with every table whole, and goes on after it", async () => {
    const app = await appOf();
    const name = await nameOf(app);
    await remove(app);
    await second.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${sql.raw(String(BACKUP_LOCK))})`);
      await expect(runAppDeletion({ db: handle.db }, app)).rejects.toBeInstanceOf(BusyJobError);
      expect(await leftOf(app, name)).toMatchObject({ schemas: 1, roles: 1, apps: 1 });
    });
    await runAppDeletion({ db: handle.db }, app);
    expect(await leftOf(app, name)).toEqual(NOTHING);
  }, 60_000);

  test("is done by two servers at once, and by one that comes after them", async () => {
    const app = await appOf();
    const name = await nameOf(app);
    for (let i = 0; i < 3; i++) await start(app, "small", 1000);
    await remove(app);
    await Promise.all([handle, second, handle].map(({ db }) => runAppDeletion({ db }, app)));
    expect(await leftOf(app, name)).toEqual(NOTHING);
    await runAppDeletion({ db: second.db }, app);
  }, 60_000);

  test("waits for no download of its tables, which ends as the app goes", async () => {
    const app = await appOf();
    const name = await nameOf(app);
    // Three parts of the zip and more, of what no zip makes smaller.
    await handle.db.execute(
      sql.raw(`insert into ${name}.notes (execution, what) select gen_random_uuid(),
        (select string_agg(md5(random()::text || i || n), '') from generate_series(1, 32) n) from generate_series(1, 60000) i`),
    );
    const downloads = { db: handle.db, blobs: one.blobs };
    const { id } = await askAppDownload(downloads, { orgId, userId, appId: app.id });
    const { parts } = (await one.blobs.forOrg(orgId)).store;
    const put = parts.put;
    let sent = 0;
    const { promise: isWriting, resolve: begun } = Promise.withResolvers<void>();
    parts.put = async (...asked) => {
      sent++;
      begun();
      await Bun.sleep(1500);
      return put(...asked);
    };
    const written = writeAppDownload(downloads, id, { finalAttempt: true }).then(
      () => "written",
      () => "given up",
    );
    await isWriting;
    await remove(app);
    await runAppDeletion({ db: handle.db }, app);
    expect(await leftOf(app, name)).toEqual(NOTHING);
    expect(await written).toBe("given up");
    expect(sent).toBeLessThan(3);
    parts.put = put;
  }, 60_000);

  test("takes what the app writes, starts and runs that very moment, which all end in words of the platform's", async () => {
    const app = await appOf();
    const name = await nameOf(app);
    let isOver = false;
    const ends: unknown[] = [];
    const going = (work: () => Promise<unknown>) =>
      (async () => {
        while (!isOver)
          await work().catch((error) => {
            ends.push(error);
            return Bun.sleep(20);
          });
      })();
    const run = { [EXECUTION_JOB]: one.executions.run };
    const doing = [
      going(() => answered(app)),
      going(() => answered(app)),
      going(() => start(app, "writes", 5)),
      going(() => processOutbox(handle.db, run, { workerId: "one" })),
    ];
    await Bun.sleep(1000);
    expect(ends).toEqual([]);
    await remove(app);
    await runAppDeletion({ db: handle.db }, app);
    await Bun.sleep(200);
    isOver = true;
    await Promise.all(doing);
    expect(await leftOf(app, name)).toEqual(NOTHING);
    const words = new Set(
      ends.map((error) => {
        const { code, failure } = error as { code?: string; failure?: { code: string } };
        return failure?.code ?? code ?? String(error);
      }),
    );
    // Refused as an app that is gone, or whose tables are going: never a raw word of the database's.
    const known = ["paused", "sql_error", "workspace_app.not_found"];
    expect([...words].filter((word) => !known.includes(word))).toEqual([]);
    expect(words.size).toBeGreaterThan(0);
  }, 60_000);
});
