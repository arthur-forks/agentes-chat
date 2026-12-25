/**
 * Listeners on a real PostgreSQL (ADR 0407 §3), where only a lease and a lock decide: keys that several servers want at once,
 * a server that is told to end, one that is lost and one that stood still longer than its lease as its copies ran, how soon
 * their keys start elsewhere, and what the leases of a workspace's most keys cost. Run by `scripts/app-database-test.sh`;
 * skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { createDatabase, type DatabaseHandle, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import { setAppsOn, submitAppVersion } from "../../src/index";
import { LISTENING, listen } from "./listening";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "listening_apps";
const { workspaceAppListeners: listeners, workspaceApps } = schema;
/** Of one app: the most it may keep running. */
const MANY = 50;

type App = { id: string; orgId: string };
type Server = Awaited<ReturnType<typeof listen>>;
let admin: DatabaseHandle;
let handles: DatabaseHandle[] = [];
const servers: Server[] = [];
const children = new Set<ReturnType<typeof Bun.spawn>>();
let url: string;
let orgId: string;
let userId: string;
const first = () => servers[0] as Server;
const db = () => (handles[0] as DatabaseHandle).db;

beforeAll(async () => {
  if (!SERVER) return;
  setAppsOn(true);
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  url = at.href;
  handles = [1, 2].map(() => createDatabase({ url, poolMax: 8 }));
  await handles[0]?.migrate();
  const [org] = await db().insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  userId = crypto.randomUUID();
  await db().insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await db().insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  for (const handle of handles) servers.push(await listen(handle, url));
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  for (const child of children) child.kill("SIGKILL");
  for (const { its, close } of servers) {
    its.vanish();
    await close();
  }
  for (const handle of handles) await handle.close();
  await admin?.close();
});

let made = 0;
/** An app that a person lets run, with so many keys that its code started. */
async function appOf(keys: number): Promise<App> {
  const handle = `listening-${++made}`;
  const [app] = await db()
    .insert(workspaceApps)
    .values({ orgId, handle, name: handle, ownerUserId: userId })
    .returning({ id: workspaceApps.id, orgId: workspaceApps.orgId });
  if (!app) throw new Error("no app");
  await db().insert(schema.workspaceAppListenerReach).values({ orgId, appId: app.id, name: "line" });
  const { blobs, databases, sandbox, door } = first();
  const its = { db: db(), blobs, appDatabases: databases, appSandbox: sandbox, rateLimiter: createMemoryRateLimiter() };
  const asked = { orgId, appId: app.id, base: null, files: source(LISTENING), message: "First", by: { userId } };
  const kept = await submitAppVersion(its, asked);
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  for (let i = 0; i < keys; i++) await door.start(app, { name: "line", key: `k${i}` });
  return app;
}
const over = (app: App) =>
  db().update(workspaceApps).set({ archivedAt: new Date() }).where(eq(workspaceApps.id, app.id));
const rowsIn = async <T>(app: App, text: string) =>
  JSON.parse(await first().databases.run(app, [{ text, values: [] }], { readOnly: true }))[0].rows as T[];
/** Every copy there was of each key, by when it began, with its first and last beat in ms and how often another came between. */
const copiesOf = async (app: App) => {
  // Both in one statement: a beat that comes between two would be in one alone.
  const rows = await rowsIn<[string, string, string, number, number, string]>(
    app,
    `select key, copy, min(reason) reason, (extract(epoch from min(at)) * 1000)::float8 began,
      (extract(epoch from max(at)) * 1000)::float8 ended,
      (select count(*)::int from (select copy, lag(copy) over (partition by key order by id) before from beats) b
        where before is distinct from copy) turns
      from beats group by key, copy order by key, min(id)`,
  );
  // One turn for each copy: none of a key's ever wrote again once another had.
  expect(Number(rows[0]?.[5] ?? 0)).toBe(rows.length);
  const byKey = new Map<string, typeof rows>();
  for (const row of rows) byKey.set(row[0], [...(byKey.get(row[0]) ?? []), row]);
  return byKey;
};
const rowsOfKeys = (app: App) => db().select().from(listeners).where(eq(listeners.appId, app.id));
async function until(what: () => Promise<boolean>, wanted: string, ms = 60_000) {
  for (const from = performance.now(); performance.now() - from < ms; await Bun.sleep(50)) if (await what()) return;
  throw new Error(`${wanted} never came`);
}
const allUp = (app: App, but?: string) =>
  until(async () => (await rowsOfKeys(app)).every(({ upAt, holder }) => upAt && holder !== but), "every key");

async function serverOf(leaseMs?: number) {
  const child = Bun.spawn(["bun", new URL("./listening-server.ts", import.meta.url).pathname], {
    env: { ...process.env, LISTENING_URL: url, ...(leaseMs ? { LEASE_MS: String(leaseMs) } : {}) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.add(child);
  const reader = child.stdout.getReader();
  const holder = new TextDecoder().decode((await reader.read()).value).trim();
  reader.releaseLock();
  return { child, holder };
}
const heldBy = async (app: App, holder: string) =>
  (await rowsOfKeys(app)).filter((row) => row.holder === holder).map(({ key }) => key);
/** How long nobody ran each of `keys`, between its last two copies: the longest, in seconds. */
function longest(copies: Awaited<ReturnType<typeof copiesOf>>, keys: string[]) {
  const gaps = keys.map((key) => {
    const [before, after] = (copies.get(key) ?? []).slice(-2);
    return ((after?.[3] ?? Number.NaN) - (before?.[4] ?? 0)) / 1000;
  });
  return Math.max(...gaps);
}

describe.if(SERVER !== undefined)("Listeners on several servers", () => {
  test("fifty keys that two servers want at the same moment run one copy each, and never five more of the app in a look", async () => {
    const app = await appOf(MANY);
    const looks = async () => {
      // As if each server had several workers.
      await Promise.all(Array.from({ length: 8 }, (_, i) => (servers[i % 2] as Server).its.tick()));
      return (await rowsOfKeys(app)).every(({ upAt }) => upAt);
    };
    await until(looks, "every key");
    await Bun.sleep(1000);
    const copies = await copiesOf(app);
    expect(copies.size).toBe(MANY);
    expect([...copies.values()].map((of) => of.length)).toEqual(Array(MANY).fill(1));
    const rows = await rowsOfKeys(app);
    expect(rows.every(({ generation }) => generation === 1)).toBe(true);
    expect(new Set(rows.map(({ holder }) => holder)).size).toBe(2);
    await over(app);
    for (const { its } of servers) await its.tick();
    for (const { its } of servers) await its.settled();
  }, 120_000);

  test("the ones of a server that is told to end are elsewhere at once, and of one that is lost once its lease is over", async () => {
    const app = await appOf(12);
    const [one, two, three] = await Promise.all([serverOf(), serverOf(), serverOf()]);
    await allUp(app);
    const told = await heldBy(app, one.holder);
    one.child.kill("SIGTERM");
    expect(await one.child.exited).toBe(0);
    await allUp(app, one.holder);
    await Bun.sleep(500);
    const soon = longest(await copiesOf(app), told);
    // The busier of the two that are left.
    const [lost] = await Promise.all(
      [two, three].map(async (of) => ({ ...of, keys: await heldBy(app, of.holder) })),
    ).then((left) => left.sort((a, b) => b.keys.length - a.keys.length));
    if (!lost) throw new Error("no server");
    lost.child.kill("SIGKILL");
    await allUp(app, lost.holder);
    await Bun.sleep(500);
    const late = longest(await copiesOf(app), lost.keys);
    console.info(
      `${told.length} keys of a server told to end: ${soon.toFixed(1)} s; ${lost.keys.length} of one that was lost: ${late.toFixed(1)} s`,
    );
    expect(told.length).toBeGreaterThan(0);
    expect(soon).toBeLessThan(6);
    expect(late).toBeWithin(10, 28);
    await over(app);
    for (const { child } of [two, three]) child.kill("SIGKILL");
  }, 120_000);

  test("a server that stood still longer than its lease, its copies with it, writes nothing for a key that is another's", async () => {
    const app = await appOf(8);
    const [one, two] = await Promise.all([serverOf(4000), serverOf(4000)]);
    await allUp(app);
    await until(async () => (await copiesOf(app)).size === 8, "a beat of every key");
    const [still, other] = (await heldBy(app, one.holder)).length > 0 ? [one, two] : [two, one];
    const its = await heldBy(app, still.holder);
    still.child.kill("SIGSTOP");
    await allUp(app, still.holder);
    // The other has every key as the first goes on where it stood.
    still.child.kill("SIGCONT");
    await Bun.sleep(3000);
    const copies = await copiesOf(app);
    expect(its.map((key) => copies.get(key)?.length)).toEqual(its.map(() => 2));
    expect(await heldBy(app, other.holder)).toHaveLength(8);
    await over(app);
    for (const { child } of [one, two]) child.kill("SIGKILL");
  }, 120_000);

  test("the leases of a workspace's most keys are renewed in one short statement", async () => {
    // Those of the servers above that were ended.
    await db().update(listeners).set({ holder: null, leaseUntil: null });
    const apps = await Promise.all(Array.from({ length: 4 }, () => appOf(MANY)));
    const { its } = first();
    await until(async () => {
      await its.tick();
      await its.renew();
      return (await Promise.all(apps.map(rowsOfKeys))).flat().every(({ holder }) => holder === first().door.holder);
    }, "two hundred keys");
    // What they write is no part of it.
    await db().execute(sql`vacuum analyze workspace_app_listeners`);
    const took = async (what: () => Promise<unknown>) => {
      const times: number[] = [];
      for (let i = 0; i < 40; i++) {
        const began = performance.now();
        await what();
        times.push(performance.now() - began);
      }
      return times.sort((a, b) => a - b)[20] as number;
    };
    const written = async () => {
      const [row] = rowsOf<Record<string, string>>(
        await db().execute(sql`select pg_stat_force_next_flush(), n_tup_upd as all_of, n_tup_hot_upd as hot
          from pg_stat_user_tables where relname = 'workspace_app_listeners'`),
      );
      return { all: Number(row?.all_of), hot: Number(row?.hot) };
    };
    await Bun.sleep(1000);
    const before = await written();
    const renewal = await took(() => its.renew());
    await Bun.sleep(1000);
    const after = await written();
    const look = await took(() => its.tick());
    const hot = (after.hot - before.hot) / (after.all - before.all);
    console.info(
      `200 leases: ${renewal.toFixed(1)} ms a renewal, ${(hot * 100).toFixed(0)}% with no index written; ${look.toFixed(1)} ms a look`,
    );
    expect(after.all - before.all).toBeGreaterThanOrEqual(40 * 200);
    expect(renewal).toBeLessThan(100);
    expect(look).toBeLessThan(200);
    its.vanish();
  }, 120_000);
});
