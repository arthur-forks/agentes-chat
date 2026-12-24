/**
 * App webhooks on a real PostgreSQL (ADR 0406), where only a lock decides: a delivery that comes many times at once, the
 * last places of what an app may keep, and calls judged, decided on and paused while more arrive, on two servers. Run by
 * `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, createDatabase, type DatabaseHandle, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  type AppWebhookDeps,
  appAccess,
  changeAppState,
  createAppAccounts,
  createAppWebhooks,
  createLocalKeyWrapper,
  decideCalls,
  decideReachRequest,
  processOutbox,
  resumeWebhook,
  setAppsOn,
  submitAppVersion,
  WEBHOOK_CALL_JOB,
  webhookAddress,
} from "../../src/index";
import { carry } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "called_apps";
const { workspaceAppWebhookBodies: bodies, workspaceAppWebhookCalls: calls } = schema;
const { workspaceAppWebhookRoom: room, workspaceAppWebhooks: webhooks, workspaceApps } = schema;

const CALLED = {
  "migrations/0001_heard.sql":
    "create table heard (id bigint generated always as identity primary key, what text not null);",
  "index.ts": `import { defineApp, none, webhook } from "@agenteschat/app";
const hears = () => webhook({ methods: ["POST"], signature: none(), deliveryId: { header: "X-Delivery" },
  handle: async (ctx, { path }) => {
    if (path === "fail") throw new Error("closed");
    await ctx.sql.exec("insert into heard (what) values ($1)", path);
  } });
export default defineApp({ name: "Called", description: "Hears", language: "en", tools: {},
  webhooks: { one: hears(), two: hears() } });
`,
};

type Carried = Awaited<ReturnType<typeof carry>>;
type App = { id: string; orgId: string };
let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
const servers: (Carried & { hooks: ReturnType<typeof createAppWebhooks>; deps: AppWebhookDeps })[] = [];
let orgId: string;
let userId: string;
const first = () => servers[0] as (typeof servers)[number];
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
    const keyWrappers = [createLocalKeyWrapper("the secret of a test's server, thirty-two or more")];
    const deps: AppWebhookDeps = {
      ...{
        db: handle.db,
        blobs: carried.blobs,
        appSandbox: carried.sandbox,
        appDatabases: carried.databases,
        keyWrappers,
      },
      accounts: createAppAccounts({ db: handle.db, keyWrappers }),
      executions: carried.executions.deps,
      webhooks: { db: handle.db, publicUrl: "https://chat.example.com", secret: "a stand-in for the server's secret" },
      // Each server's own, so that no rate decides for the database.
      rateLimiter: {
        ...createMemoryRateLimiter(),
        consume: async () => ({ allowed: true, count: 1, retryAfterMs: 0 }),
      } as never,
    };
    servers.push({ ...carried, deps, hooks: createAppWebhooks(deps) });
  }
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const server of servers) await server.close();
  for (const handle of handles) await handle.close();
  await admin?.close();
});

let made = 0;
/** An app with its webhooks approved, and what a service has of the first. */
async function appOf(): Promise<{ app: App; handle: string; send: (path: string, more?: Sent) => Promise<number> }> {
  const handle = `called-${++made}`;
  const [app] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  if (!app) throw new Error("no app");
  const { deps, sandbox } = first();
  const its = {
    db: db(),
    blobs: deps.blobs,
    appDatabases: first().databases,
    appSandbox: sandbox,
    rateLimiter: createMemoryRateLimiter(),
  };
  const files = source(CALLED);
  const kept = await submitAppVersion(its, {
    orgId,
    appId: app.id,
    base: null,
    files,
    message: "First",
    by: { userId },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const asking = { orgId, userId, app: app.id };
  const { request } = await appAccess(db(), asking);
  if (!request) throw new Error("nothing is asked");
  await decideReachRequest(its, { ...asking, request: request.id }, request.pieces);
  const tokens = new Map<string, string>();
  for (const webhook of ["one", "two"])
    tokens.set(webhook, (await webhookAddress(deps, { ...asking, webhook })).address.split("/").at(-1) as string);
  const send = async (path: string, { on = 0, webhook = "one", delivery, body = "" }: Sent = {}) => {
    const { status } = await (servers[on % servers.length] as (typeof servers)[number]).hooks.receive({
      ...{ token: tokens.get(webhook) as string, path, query: new URLSearchParams(), method: "POST", ip: "192.0.2.1" },
      headers: new Headers(delivery ? { "x-delivery": delivery } : {}),
      body: new Blob([body]).stream(),
    });
    return status;
  };
  return { app, handle, send };
}
interface Sent {
  /** Which of the servers it reaches. */
  on?: number;
  webhook?: string;
  delivery?: string;
  body?: string;
}
const askingFor = (app: App, webhook = "one") => ({ orgId, userId, app: app.id, webhook });
const heardOf = async (app: App) =>
  (
    JSON.parse(
      await first().databases.run(app, [{ text: "select what from heard order by id", values: [] }], {
        readOnly: true,
      }),
    )[0].rows as [string][]
  ).map(([what]) => what);
const roomOf = async (app: App) => {
  const [has] = await db().select().from(room).where(eq(room.appId, app.id));
  const [real] = await db()
    .select({ calls: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${calls.bytes}), 0)::int` })
    .from(bodies)
    .innerJoin(calls, eq(calls.id, bodies.callId))
    .where(eq(calls.appId, app.id));
  return { counted: { calls: has?.calls, bytes: has?.bytes }, real };
};
const many = <T>(n: number, each: (i: number) => Promise<T>) =>
  Promise.all(Array.from({ length: n }, (_, i) => each(i)));
/** Both servers' workers, until `isDone`. */
const work = (isDone: () => Promise<boolean>) =>
  Promise.all(
    servers.map(async ({ hooks }, i) => {
      while (!(await isDone())) {
        await hooks.tick();
        const handlers = { [WEBHOOK_CALL_JOB]: hooks.run };
        if ((await processOutbox(db(), handlers, { workerId: `server-${i}`, batchSize: 5 })) === 0) await Bun.sleep(5);
      }
    }),
  );
const openOf = (app: App) => db().$count(calls, and(eq(calls.appId, app.id), eq(calls.state, "kept")));

describe.if(SERVER !== undefined)("App webhooks on two servers", () => {
  test("a delivery that comes forty times at once is kept and handled once, and each hears 200", async () => {
    const { app, send } = await appOf();
    expect(new Set(await many(40, (on) => send("order", { on, delivery: "d-1" })))).toEqual(new Set([200]));
    expect(await db().$count(bodies, eq(bodies.orgId, orgId))).toBe(1);
    await work(async () => (await openOf(app)) === 0);
    expect(await heardOf(app)).toEqual(["order"]);
    await Promise.all(servers.map(({ hooks }) => hooks.settled()));
    const rows = await db().select().from(calls).where(eq(calls.appId, app.id));
    expect(rows.filter(({ state }) => state === "handled")).toHaveLength(1);
    const repeats = rows.filter(({ state }) => state === "repeat").reduce((sum, { times }) => sum + times, 0);
    expect(repeats).toBe(39);
  }, 60_000);

  test("sixty at once for an app's last ten places: ten are kept, and what is counted is what is there", async () => {
    const { app, send } = await appOf();
    await changeAppState({ db: db() }, askingFor(app), "pause");
    await send("first");
    // As if nearly all of its places were taken.
    await db().update(room).set({ calls: 9_990 }).where(eq(room.appId, app.id));
    const heard = await many(60, (on) => send(`order ${on}`, { on }));
    expect(heard.filter((status) => status === 200)).toHaveLength(10);
    expect(heard.filter((status) => status === 503)).toHaveLength(50);
    expect(await openOf(app)).toBe(11);
    expect(await roomOf(app)).toMatchObject({ counted: { calls: 10_000 }, real: { calls: 11 } });
  }, 60_000);

  test("five that fail at once pause their webhook once, whichever servers they fail on, and the other goes on", async () => {
    const { app, send } = await appOf();
    const last = sql`update workspace_app_webhook_calls set attempts = 4, due_at = now() where app_id = ${app.id} and state = 'kept'`;
    await many(12, (on) => send("fail", { on }));
    await db().execute(last);
    await many(20, (on) => send(`fine ${on}`, { on, webhook: "two" }));
    const isRest = async () => {
      // A try that began before was its first.
      await db().execute(sql`${last} and attempts > 0`);
      const [left] = await db()
        .select({ n: sql<number>`count(*)::int` })
        .from(calls)
        .innerJoin(webhooks, eq(webhooks.id, calls.webhookId))
        .where(
          and(
            eq(calls.appId, app.id),
            sql`(${calls.queuedAt} is not null or (${calls.state} = 'kept' and ${webhooks.pausedAt} is null))`,
          ),
        );
      return left?.n === 0;
    };
    await work(isRest);
    expect((await heardOf(app)).sort()).toEqual(Array.from({ length: 20 }, (_, i) => `fine ${i}`).sort());
    const its = await db().select().from(webhooks).where(eq(webhooks.appId, app.id)).orderBy(webhooks.name);
    expect(its).toMatchObject([
      { name: "one", pausedAt: expect.any(Date) },
      { name: "two", pausedAt: null, judged: 20 },
    ]);
    const { auditLog } = schema;
    const paused = and(eq(auditLog.targetId, app.id), eq(auditLog.action, "workspace_app.webhook_paused"));
    expect(await db().$count(auditLog, paused)).toBe(1);
    // Those that had begun by then still ended, and each has a place of its own in the count.
    const judged = await db()
      .select({ at: calls.judged })
      .from(calls)
      .where(and(eq(calls.webhookId, its[0]?.id as string), eq(calls.failed, true)));
    expect(new Set(judged.map(({ at }) => at)).size).toBe(judged.length);
    expect(judged.length).toBeGreaterThanOrEqual(5);
  }, 60_000);

  test("while calls arrive, are handled, fail, are discarded and paused at once, none is lost, done twice or left in the count", async () => {
    const { app, send } = await appOf();
    let isOver = false;
    const heard: number[] = [];
    const arrive = async () => {
      for (let i = 0; i < 40; i++)
        heard.push(
          ...(await many(5, (n) =>
            send(n === 4 ? "fail" : `order ${i}.${n}`, { on: n, delivery: `${i}.${n}`, body: "x".repeat(n) }),
          )),
        );
    };
    const decide = async () => {
      while (!isOver) {
        await db().execute(sql`update workspace_app_webhook_calls set attempts = 4, due_at = now()
          where app_id = ${app.id} and state = 'kept' and attempts > 0 and queued_at is null`);
        await decideCalls(first().deps, askingFor(app), { act: "discard" });
        await resumeWebhook(first().deps, askingFor(app));
        await changeAppState({ db: db() }, askingFor(app), "pause");
        await changeAppState({ db: db() }, askingFor(app), "resume");
        await first().hooks.goOn(app);
        await Bun.sleep(10);
      }
    };
    const arrived = arrive();
    const isDone = async () => {
      await arrived;
      isOver = (await openOf(app)) === 0;
      return isOver;
    };
    // The workers go on while they arrive.
    const working = work(async () => (heard.length < 200 ? false : isDone()));
    await Promise.all([arrived, working, decide()]);
    expect(heard).toEqual(Array(200).fill(200));
    const orders = (await heardOf(app)).sort();
    expect(orders).toHaveLength(160);
    expect(new Set(orders).size).toBe(160);
    await decideCalls(first().deps, askingFor(app), { act: "discard" });
    const states = rowsOf<{ state: string; n: number }>(
      await db().execute(
        sql`select state, count(*)::int as n from workspace_app_webhook_calls where app_id = ${app.id} group by 1 order by 1`,
      ),
    );
    expect(states).toEqual([
      { state: "discarded", n: 40 },
      { state: "handled", n: 160 },
    ]);
    expect(await roomOf(app)).toEqual({ counted: { calls: 0, bytes: 0 }, real: { calls: 0, bytes: 0 } });
  }, 120_000);
});
