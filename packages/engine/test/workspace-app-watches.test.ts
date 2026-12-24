/** Which of a page's Watches run again, and when (ADR 0404 §9, ADR 0410 §4). Each test is two server processes. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_WATCHES_AT_ONCE,
  APP_WATCHES_TOLD_A_SECOND,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  listenResumedTopic,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppPageDeps,
  type AppVersionDeps,
  type AppWatchers,
  type AudienceChange,
  appPageNow,
  callFromPage,
  changeAppAccess,
  createAppAgentToolSource,
  createAppDatabases,
  createAppWatchers,
  createRole,
  decideReachRequest,
  deleteRole,
  drainOutbox,
  openAppPage,
  type ReachSubject,
  removeWorkspaceApp,
  setAppsOn,
  setMemberRoles,
  submitAppVersion,
  type ToolContext,
} from "../src/index";
import { addMember, type Fixture, setup } from "./fixtures";

const NAME = "input: z.object({ name: z.string() })";
const list = (table: string) =>
  `query({ description: "Lists", input: z.object({}), output: z.array(z.string()) },
    async (ctx) => (await ctx.sql.exec<{ name: string }>("select name from ${table}")).rows.map(({ name }) => name))`;
const add = (table: string) =>
  `mutation({ description: "Adds", ${NAME} }, async (ctx, { name }) => { await ctx.sql.exec("insert into ${table} (name) values ($1)", name); })`;
const INDEX = `import { defineApp, mutation, query, z } from "@agenteschat/app";
let kept = 0;
export default defineApp({ name: "Front desk", description: "Who came", language: "en", tools: {
  visits: ${list("visits")},
  orders: ${list("orders")},
  held: query({ description: "What the code holds", input: z.object({}), output: z.number() }, async () => kept),
  broken: query({ description: "Fails", input: z.object({}), output: z.number() }, async (ctx) => {
    await ctx.sql.exec("select name from visits");
    throw new Error("no");
  }),
  level: query({ description: "What the caller may do", input: z.object({}), output: z.any() }, async (ctx) => ctx.caller.person?.level),
  visit: ${add("visits")},
  order: ${add("orders")},
  hold: mutation({ description: "Counts", input: z.object({}) }, async () => { kept++; }),
  wait: query({ description: "Takes long", input: z.object({}), output: z.any() },
    async () => { await new Promise((done) => setTimeout(done, 20_000)); }),
} });
`;

const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let pubsub: Fixture["pubsub"];
let app: { id: string; orgId: string };
/** One is where the page's calls go, and the other holds its connection. */
let here: AppPageDeps & AppVersionDeps;
let there: AppPageDeps & { watchers: AppWatchers };
const closing: (() => unknown)[] = [];
async function process() {
  const appDatabases = createAppDatabases({
    db: f.db,
    connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    login: null,
    pubsub,
  });
  await appDatabases.start();
  const watchers = createAppWatchers({ db: f.db, pubsub, masterSecret: "a stand-in for the server's key" });
  closing.push(watchers.close, appDatabases.close);
  return {
    db: f.db,
    blobs,
    appSandbox: { ...sandbox, build: (build: Parameters<typeof sandbox.build>[0]) => (built ??= sandbox.build(build)) },
    appDatabases,
    rateLimiter: createMemoryRateLimiter(),
    watchers,
  };
}
const blobs = singleStoreResolver(createMemoryBlobStore());
const submit = (base: number | null) =>
  submitAppVersion(here, {
    orgId: f.org.id,
    appId: app.id,
    base,
    files: source({ "index.ts": INDEX }),
    message: "One",
    by: { userId: f.owner.id },
  });
beforeEach(async () => {
  f = await setup();
  pubsub = f.pubsub;
  [here, there] = [await process(), await process()];
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "desk", name: "Front desk", ownerUserId: f.owner.id })
    .returning();
  app = row as typeof app;
  expect(await submit(null)).toMatchObject({ ok: true });
  await here.appDatabases?.written(app.id);
  await (here.appDatabases as ReturnType<typeof createAppDatabases>).changeTables(app, [
    "create table visits (name text)",
    "create table orders (name text)",
  ]);
  await here.appDatabases?.written(app.id);
});
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  await f.close();
});

const asking = (userId = f.owner.id) => ({ orgId: f.org.id, userId, app: "desk" });
const reader = (userId = f.owner.id) => ({ orgId: f.org.id, userId, appId: app.id });
const act = (tool: string, held: { id: number; seen: string }[] = []) =>
  callFromPage(here, asking(), { tool, input: tool === "hold" ? {} : { name: "Ana" }, watch: false, held });
/** Runs a Watch and answers what its host holds. */
const watch = async (id: number, tool: string, userId?: string) => ({
  id,
  seen: (await callFromPage(here, asking(userId), { tool, input: {}, watch: true })).seen as string,
});
/** A page whose connection is with the other process. */
function follow(userId?: string) {
  const told: number[][] = [];
  const page = there.watchers.follow(reader(userId), (ids) => void told.push(ids));
  closing.push(page.close);
  return { ...page, told };
}
const until = async (what: () => boolean) => {
  for (const end = Date.now() + 10_000; !what(); await Bun.sleep(10))
    if (Date.now() > end) throw new Error("it never came");
};
/** Long enough for what would have been told to have come: whoever waits for this waits for nothing. */
const settled = () => Bun.sleep(300);

describe("a Watch is out of date", () => {
  test("when a table it read changes, whoever changed it, and for no other table", async () => {
    const page = follow();
    page.hold([await watch(1, "visits"), await watch(2, "orders")]);
    await act("visit");
    await until(() => page.told.length > 0);
    await settled();
    expect(page.told).toEqual([[1]]);
    // Told once: it is the host's to run it, and to hold it again.
    await act("visit");
    await settled();
    expect(page.told).toEqual([[1]]);
    page.hold([await watch(1, "visits")]);
    page.drop([2]);
    await act("order");
    await settled();
    expect(page.told).toEqual([[1]]);
  });

  test("when an agent's call wrote the table", async () => {
    const [orgId, agentId] = [f.org.id, f.agent.id];
    await f.db.insert(schema.agentScopes).values({ orgId, agentId, connectionId: app.id, scope: "connector:*" });
    const offered = { orgId, appId: app.id, tool: "visit", kind: "internal", approval: "never" } as const;
    await f.db.insert(schema.workspaceAppTools).values(offered);
    const ctx = { db: f.db, orgId, agentId, runId: "", triggerMessageId: null } as unknown as ToolContext;
    setAppsOn(true);
    try {
      const page = follow();
      page.hold([await watch(1, "visits"), await watch(2, "orders")]);
      const [tool] = await createAppAgentToolSource(here).tools(ctx);
      expect(await tool?.execute({ name: "Ana" }, ctx)).not.toMatchObject({ isError: true });
      await until(() => page.told.length > 0);
      await settled();
      expect(page.told).toEqual([[1]]);
    } finally {
      setAppsOn(false);
    }
  });

  test("the moment it is held again, if it changed while nobody was connected", async () => {
    const held = [await watch(1, "visits"), await watch(2, "orders")];
    await act("order");
    const page = follow();
    page.hold(held);
    await until(() => page.told.length > 0);
    await settled();
    expect(page.told).toEqual([[2]]);
  });

  test("when the server missed what the others told it", async () => {
    const page = follow();
    page.hold([await watch(1, "visits")]);
    await settled();
    await f.db
      .insert(schema.workspaceAppRevisions)
      .values({ appId: app.id, orgId: app.orgId, revision: 99, everything: 99 })
      .onConflictDoUpdate({ target: schema.workspaceAppRevisions.appId, set: { revision: 99, everything: 99 } });
    await settled();
    expect(page.told).toEqual([]);
    await pubsub.publish(listenResumedTopic, { type: listenResumedTopic });
    await until(() => page.told.length > 0);
  });

  test("after any change, if it failed or read no table", async () => {
    const page = follow();
    page.hold([await watch(1, "broken"), await watch(2, "held"), await watch(3, "visits")]);
    await act("order");
    await until(() => page.told.length > 0);
    await settled();
    expect(page.told.flat()).toEqual([1, 2]);
  });

  test("when a Version goes live, and then the page itself is told which", async () => {
    const opened = await openAppPage(here, asking());
    const page = follow();
    page.hold([{ id: 0, seen: opened.seen }, await watch(1, "visits")]);
    await act("visit");
    await until(() => page.told.length > 0);
    expect(page.told.splice(0)).toEqual([[1]]);

    expect(await submit(1)).toMatchObject({ ok: true });
    await drainOutbox(f.db, f.handlers);
    await until(() => page.told.length > 0);
    expect(page.told).toEqual([[0]]);
    const now = await appPageNow(here, asking());
    expect(now).toMatchObject({ version: 2, standing: { state: "live" } });
    page.hold([{ id: 0, seen: now.seen }]);
    await settled();
    expect(page.told).toEqual([[0]]);
  });

  test("if what is held for it is somebody else's, or nothing of the server's", async () => {
    const page = follow();
    const theirs = there.watchers.seal({ ...reader(), userId: "someone-else" }, { revision: 99, tables: ["visits"] });
    page.hold([
      { id: 4, seen: theirs },
      { id: 5, seen: "v1.a.b.c" },
    ]);
    expect(page.told).toEqual([[4, 5]]);
  });
});

describe("who may use the app changes while its page is open", () => {
  let caio: string;
  const person = (): ReachSubject => ({ type: "person", id: caio });
  const change = (changes: AudienceChange[]) => changeAppAccess(here, asking(), { changes });
  /** Opens the app to them, or raises what they may do, as its owner who manages the workspace's apps too. */
  const open = async (changes: AudienceChange[]) => {
    const { request } = await change(changes);
    if (!request) throw new Error("nothing was asked");
    const chosen = request.pieces.map(({ id }) => ({ id }));
    await decideReachRequest(here, { orgId: f.org.id, userId: f.owner.id, request: request.id }, chosen);
    await drainOutbox(f.db, f.handlers);
  };
  /** Their page, with the Watches it holds: the page itself is 0. */
  const theirs = async () => {
    const opened = await openAppPage(here, asking(caio));
    const page = follow(caio);
    page.hold([{ id: 0, seen: opened.seen }, await watch(1, "visits", caio), await watch(2, "level", caio)]);
    await settled();
    expect(page.told).toEqual([]);
    return page;
  };
  const told = async (page: { told: number[][] }) => {
    await drainOutbox(f.db, f.handlers);
    await until(() => page.told.length > 0);
    return page.told.splice(0).flat().sort();
  };
  const run = (tool: string) => callFromPage(here, asking(caio), { tool, input: {}, watch: true });
  const closed = async (page: { told: number[][] }) => {
    expect(await told(page)).toEqual([0, 1, 2]);
    for (const tool of ["visits", "level"])
      await expect(run(tool)).rejects.toMatchObject({ code: "workspace_app.not_open" });
    await expect(appPageNow(here, asking(caio))).rejects.toMatchObject({ code: "workspace_app.not_open" });
    // Whatever changes from here on is no news of theirs.
    await act("visit");
    await settled();
    expect(page.told).toEqual([]);
  };
  beforeEach(async () => {
    setAppsOn(true);
    caio = (await addMember(f.db, f.org.id, "member", "Caio")).id;
  });
  afterEach(() => setAppsOn(false));

  test("taken away by name: every Watch of theirs is out of date, and none is answered again", async () => {
    await open([{ who: person(), level: "use" }]);
    const page = await theirs();
    await change([{ who: person(), level: null }]);
    await closed(page);
  });

  test("taken away while a call of theirs runs: it ends there, without an answer", async () => {
    await open([{ who: person(), level: "use" }]);
    const waits = callFromPage(here, asking(caio), { tool: "wait", input: {}, watch: false });
    const mine = callFromPage(here, asking(), {
      tool: "wait",
      input: {},
      watch: false,
      signal: AbortSignal.timeout(4000),
    });
    await Bun.sleep(100);
    await change([{ who: person(), level: null }]);
    await expect(waits).rejects.toMatchObject({ code: "workspace_app.not_open" });
    // Somebody else's goes on, until its own page gives it up.
    await expect(mine).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("taken away with a role of theirs, or with the role itself", async () => {
    const make = (name: string) => createRole(f.db, f.owner.id, f.org.id, { name, permissions: [] });
    const [desk, other] = [await make("Desk"), await make("Other")];
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [desk.id, other.id]);
    await open([{ who: { type: "role", id: desk.id }, level: "use" }]);
    const page = await theirs();
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [desk.id]);
    await drainOutbox(f.db, f.handlers);
    await settled();
    // A role the app isn't open to changes nothing of it.
    expect(page.told).toEqual([]);
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, []);
    await closed(page);

    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [desk.id]);
    await drainOutbox(f.db, f.handlers);
    const again = await theirs();
    await deleteRole(f.db, f.owner.id, f.org.id, desk.id);
    await closed(again);
  });

  test("at another level: what they run is answered at the one they have now, up and down", async () => {
    await open([{ who: person(), level: "edit" }]);
    const page = await theirs();
    expect(await run("level")).toMatchObject({ ok: true, value: "edit" });
    await change([{ who: person(), level: "use" }]);
    expect(await told(page)).toEqual([0, 1, 2]);
    expect(await run("level")).toMatchObject({ ok: true, value: "use" });
    const now = await appPageNow(here, asking(caio));
    expect(now).toMatchObject({ viewer: { id: caio, level: "use" }, manages: false });
    page.hold([{ id: 0, seen: now.seen }, await watch(2, "level", caio)]);
    await open([{ who: person(), level: "edit" }]);
    expect(await told(page)).toEqual([0, 2]);
    expect(await run("level")).toMatchObject({ ok: true, value: "edit" });
  });

  test("the app is deleted: its open pages hear it, and find it gone", async () => {
    await open([{ who: person(), level: "use" }]);
    const page = await theirs();
    await removeWorkspaceApp(here, app);
    expect(await told(page)).toEqual([0, 1, 2]);
    await expect(run("visits")).rejects.toMatchObject({ code: "workspace_app.not_found" });
  });
});

describe("a page's own call", () => {
  test("says which of its Watches to run again, by then and not by what its connection says", async () => {
    const held = [await watch(1, "visits"), await watch(2, "orders"), await watch(3, "held")];
    expect(await act("visit", held)).toMatchObject({ ok: true, stale: [1, 3] });
    // It changed what only the code holds: no table says so.
    expect((await act("hold", [await watch(1, "visits"), await watch(3, "held")])).stale).toEqual([3]);
    expect(
      (await callFromPage(here, asking(), { tool: "visits", input: {}, watch: false, held })).stale,
    ).toBeUndefined();
  });
});

describe("many Watches of one app", () => {
  test("run a few at a time, first what somebody waits for, and one that waited too long is told so", async () => {
    let [going, most] = [0, 0];
    const order: number[] = [];
    const run = (n: number, first = false) =>
      here.watchers.inLine(app.id, { first }, async (waited) => {
        most = Math.max(most, ++going);
        order.push(n);
        await Bun.sleep(5);
        going--;
        return waited;
      });
    const waited = await Promise.all(Array.from({ length: 10 }, (_, n) => run(n, n >= 8)));
    expect(most).toBe(APP_WATCHES_AT_ONCE);
    expect(order).toEqual([0, 1, 2, 8, 9, 3, 4, 5, 6, 7]);
    expect(waited.map(Boolean).indexOf(true)).toBe(APP_WATCHES_AT_ONCE);
    // Whoever left gives nobody's place away.
    const gone = AbortSignal.abort();
    const three = [run(1), run(2), run(3)];
    expect(await here.watchers.inLine(app.id, { signal: gone }, async () => true)).toBeNull();
    await Promise.all(three);
    expect(await run(4)).toBe(false);
  });

  test("hear of a change so many a second, everyone in the end", async () => {
    const pages = 3 * APP_WATCHES_TOLD_A_SECOND;
    const told: number[] = [];
    const { seen } = await watch(1, "visits");
    const started = performance.now();
    for (let n = 0; n < pages; n++) {
      const page = there.watchers.follow(reader(), () => void told.push(performance.now() - started));
      closing.push(page.close);
      page.hold([{ id: 1, seen }]);
    }
    await act("visit");
    await until(() => told.length === pages);
    const within = (ms: number) => told.filter((at) => at - (told[0] ?? 0) < ms).length;
    expect(within(900)).toBeLessThanOrEqual(2 * APP_WATCHES_TOLD_A_SECOND);
    expect((told.at(-1) ?? 0) - (told[0] ?? 0)).toBeGreaterThan(1500);
  });
});
