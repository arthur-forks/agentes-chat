/**
 * Schedules on a real PostgreSQL (ADR 0406 §2), where only a lock decides: a slot that two servers take at once, one that a
 * server took as it ended, one switched off as it comes due, and what a look costs with many apps. Run by
 * `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  type AppScheduleDeps,
  createAppSchedules,
  FIRING_JOB,
  processOutbox,
  setAppsOn,
  submitAppVersion,
} from "../../src/index";
import { carry } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "fired_apps";
const { workspaceAppSchedules: schedules, workspaceAppScheduleFirings: firings, workspaceApps } = schema;
const MINUTE = 60_000;
/** Of one app: the most it may declare. */
const MANY = 50;

const FIRED = {
  "migrations/0001_fired.sql":
    "create table fired (id bigint generated always as identity primary key, name text not null, slot text not null, missed int not null);",
  "index.ts": `import { defineApp, schedule } from "@agenteschat/app";
const names = Array.from({ length: ${MANY} }, (_, i) => \`s\${i}\`);
export default defineApp({ name: "Fired", description: "Runs", language: "en", tools: {},
  schedules: Object.fromEntries(names.map((name) => [name, schedule({ every: "10 minutes" }, async (ctx, { slot, missed }) => {
    await ctx.sql.exec("insert into fired (name, slot, missed) values ($1, $2, $3)", name, slot, missed);
  })])) });
`,
};

type App = { id: string; orgId: string };
let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
type Server = Awaited<ReturnType<typeof carry>> & { its: ReturnType<typeof createAppSchedules>; deps: AppScheduleDeps };
const servers: Server[] = [];
let orgId: string;
let userId: string;
const now = () => new Date();
const first = () => servers[0] as Server;
const db = () => (handles[0] as DatabaseHandle).db;

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  handles = [1, 2].map(() => createDatabase({ url: at.href, poolMax: 12 }));
  await handles[0]?.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  userId = crypto.randomUUID();
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  for (const handle of handles) {
    const carried = await carry(handle, at.href);
    const deps: AppScheduleDeps = {
      ...{ db: handle.db, blobs: carried.blobs, appSandbox: carried.sandbox, appDatabases: carried.databases },
      ...{ executions: carried.executions.deps, now },
    };
    servers.push({ ...carried, deps, its: createAppSchedules(deps) });
  }
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const server of servers) await server.close();
  for (const handle of handles) await handle.close();
  await admin?.close();
});

let made = 0;
/** An app whose schedules all have the same slot, due now, and nothing else. */
async function appOf(): Promise<App> {
  const handle = `fired-${++made}`;
  const [app] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  if (!app) throw new Error("no app");
  const { deps, sandbox, databases } = first();
  const its = {
    ...{ db: db(), blobs: deps.blobs, appDatabases: databases, appSandbox: sandbox },
    rateLimiter: createMemoryRateLimiter(),
  };
  const files = source(FIRED);
  const kept = await submitAppVersion(its, {
    orgId,
    appId: app.id,
    base: null,
    files,
    message: "First",
    by: { userId },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  return app;
}
/** The last slot of ten minutes there was. */
const lastSlot = () => new Date(Math.floor(now().getTime() / (10 * MINUTE)) * 10 * MINUTE);
/** It is theirs to fire for now. */
async function due(app: App): Promise<string> {
  const slot = lastSlot();
  await db().update(schedules).set({ nextAt: slot, dueAt: slot, offsetMs: 0 }).where(eq(schedules.appId, app.id));
  return slot.toISOString();
}
const firedOf = async (app: App) =>
  JSON.parse(
    await first().databases.run(app, [{ text: "select name, slot, missed from fired order by id", values: [] }], {
      readOnly: true,
    }),
  )[0].rows as [string, string, number][];
const goingOf = (app: App) => db().$count(firings, and(eq(firings.appId, app.id), eq(firings.state, "going")));
/** Both servers' workers, until all that was taken is over. */
const work = (app: App) =>
  Promise.all(
    servers.map(async ({ its }, i) => {
      do {
        await its.tick();
        const handlers = { [FIRING_JOB]: its.run };
        if ((await processOutbox(db(), handlers, { workerId: `server-${i}`, batchSize: 5 })) === 0) await Bun.sleep(5);
      } while ((await goingOf(app)) > 0);
    }),
  );

describe.if(SERVER !== undefined)("schedules on two servers", () => {
  test("fifty slots that both take at once fire once each, never more than ten of the app at a time", async () => {
    const app = await appOf();
    const slot = await due(app);
    let most = 0;
    const looking = setInterval(async () => {
      const inside = await db().$count(firings, and(eq(firings.appId, app.id), sql`${firings.queuedAt} is not null`));
      most = Math.max(most, inside);
    }, 5);
    // Many looks at the same moment, as if each server had several.
    await Promise.all(Array.from({ length: 12 }, (_, i) => (servers[i % 2] as Server).its.tick()));
    await work(app);
    clearInterval(looking);
    const fired = await firedOf(app);
    expect(fired).toHaveLength(MANY);
    expect(new Set(fired.map(([name]) => name)).size).toBe(MANY);
    expect(new Set(fired.map(([, slot, missed]) => `${slot} ${missed}`))).toEqual(new Set([`${slot} 0`]));
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(10);
  }, 120_000);

  test("one that a server took and never ran is run by another, once", async () => {
    const app = await appOf();
    await due(app);
    const [one, other] = servers as [Server, Server];
    await one.its.tick();
    // It ends: its jobs are lost with it, as after their last try, and some of its firings held by a try that is no more.
    await db().execute(sql`delete from outbox where kind = ${FIRING_JOB}`);
    await db().execute(sql`update workspace_app_schedule_firings set claim = gen_random_uuid(),
      queued_at = queued_at - interval '5 minutes' where app_id = ${app.id} and queued_at is not null`);
    await other.its.sweep();
    await work(app);
    const fired = await firedOf(app);
    expect(fired).toHaveLength(MANY);
    expect(new Set(fired.map(([name]) => name)).size).toBe(MANY);
  }, 120_000);

  test("switched off and on as they come due, each fires at most once and is left as the last click says", async () => {
    const app = await appOf();
    await due(app);
    const asking = (i: number) => ({ orgId, userId, app: app.id, schedule: `s${i}` });
    await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => (servers[i % 2] as Server).its.tick()),
      ...Array.from({ length: 20 }, async (_, i) => {
        const { its } = servers[i % 2] as Server;
        await its.change(asking(i), "switch_off");
        if (i % 2 === 0) await its.change(asking(i), "switch_on");
      }),
    ]);
    await work(app);
    const names = (await firedOf(app)).map(([name]) => name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => Number(name.slice(1)) >= 20)).toHaveLength(MANY - 20);
    const rows = await db().select().from(schedules).where(eq(schedules.appId, app.id));
    for (const { name, offAt, nextAt } of rows) {
      const i = Number(name.slice(1));
      expect([name, offAt === null, nextAt === null]).toEqual([name, i >= 20 || i % 2 === 0, i < 20 && i % 2 === 1]);
    }
  }, 120_000);

  test("given up as the line is filled, a firing keeps no place in it", async () => {
    const app = await appOf();
    const slot = new Date(await due(app));
    const its = await db().select({ id: schedules.id }).from(schedules).where(eq(schedules.appId, app.id));
    await db()
      .insert(firings)
      .values(
        its.map(({ id }) => ({
          orgId,
          appId: app.id,
          scheduleId: id,
          slot,
          missed: 0,
          state: "going" as const,
          startedAt: slot,
          dueAt: slot,
        })),
      );
    let filled: Promise<void> | undefined;
    await db().transaction(async (tx) => {
      await tx.update(firings).set({ state: "left", dueAt: null }).where(eq(firings.appId, app.id));
      filled = (servers[1] as Server).its.tick();
      await Bun.sleep(300);
    });
    await filled;
    expect(await db().$count(firings, and(eq(firings.appId, app.id), sql`${firings.queuedAt} is not null`))).toBe(0);
  }, 60_000);

  test("with a thousand apps of fifty each a look with nothing due is an index's, and one with a tenth due is short", async () => {
    await db().execute(sql`with made as (
        insert into workspace_apps (id, org_id, handle, name, owner_user_id)
        select gen_random_uuid(), ${orgId}::uuid, 'idle-' || n, 'Idle', ${userId} from generate_series(1, 1000) n returning id)
      insert into workspace_app_schedules (id, org_id, app_id, name, timing, next_at, due_at, offset_ms)
      select gen_random_uuid(), ${orgId}::uuid, made.id, 's' || n, '{"every": 600000}', now() + interval '1 day',
        now() + interval '1 day', 0 from made, generate_series(1, ${MANY}) n`);
    await db().execute(sql`analyze workspace_app_schedules`);
    const { its } = first();
    const took = async (what: () => Promise<unknown>) => {
      const began = performance.now();
      await what();
      return performance.now() - began;
    };
    await its.tick();
    const idle = await took(() => its.tick());
    const plan = rowsOf<Record<string, string>>(
      await db().execute(sql`explain select app_id from workspace_app_schedules where due_at <= now()`),
    );
    expect(JSON.stringify(plan)).toContain("workspace_app_schedules_due");
    await db().execute(sql`update workspace_app_schedules s set next_at = ${lastSlot().toISOString()}::timestamptz, due_at = now()
      from workspace_apps a where a.id = s.app_id and a.handle ~ '^idle-[0-9]*0$'`);
    const tenth = await took(() => its.tick());
    const taken = await db()
      .select({ id: firings.id })
      .from(firings)
      .innerJoin(workspaceApps, eq(workspaceApps.id, firings.appId))
      .where(sql`${workspaceApps.handle} like 'idle-%'`);
    expect(taken).toHaveLength(5_000);
    console.info(`a look: ${idle.toFixed(1)} ms with nothing due, ${tenth.toFixed(0)} ms with 5,000 of 100 apps`);
    expect(idle).toBeLessThan(100);
    expect(tenth).toBeLessThan(5_000);
  }, 120_000);
});
