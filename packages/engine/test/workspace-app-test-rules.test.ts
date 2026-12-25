/** What holds a test of a Version (ADR 0412 §5 to §7, ADR 0413): its limits, its app's states, and who hears of it. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, isNotNull, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import {
  type AppVisits,
  appActivity,
  appExecutions,
  changeAppState,
  createAppHandOffs,
  deleteWorkspaceApp,
  drainOutbox,
  getOperatorApp,
  listOperatorApps,
  listWorkspaceApps,
  makeVersionLive,
  managedApps,
  sweepTests,
  type ToolSource,
} from "../src/index";
import { profileDigest } from "../src/workspace-apps/visits/profiles";
import { agentAtWork, handIn, use } from "./assignments-app";
import { workOffDeletion } from "./deletion-work";
import { DAY, executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { pageTools } from "./page-agents-app";
import { file as placed } from "./places-app";
import { answered, code, everything, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(60_000);
const { artifactVersions: versions, workspaceApps, workspaceAppDatabases, workspaceAppTestRecords } = schema;
const SIGNS_IN = code(
  `const { name } = await ctx.accounts.shop.get(); console.log("signed in as " + name); return { name }`,
);
const KEEPS = code(`await ctx.sql.exec("insert into notes (what) values ('x')"); await ctx.files.write("a.txt", "x");
    await ctx.needs.desk.post({ text: "x" }); await ctx.durable.sleeps.start({})`);
const KEEPS_OPEN = code(`const visit = await ctx.needs.site.open();
    await visit.goto("https://shop.example.com/orders"); return visit.keep()`);
const FAILS = code("throw new Error('no')");
const STARTS_LINE = code("await ctx.listeners.line.start()");
const RESTARTS_LINE = code("await ctx.listeners.line.stop(); await ctx.listeners.line.start()");

const sandbox = executionsSandbox();
const service = outsideService();
afterAll(async () => {
  await sandbox.close();
  await service.stop();
});
let t: TestedApp;
const briefs: string[] = [];
/** The page that the run of an Assignment was given, once a test says so. */
let pages: ToolSource | null = null;
const page: ToolSource = { name: "browser", tools: async (ctx, run) => (await pages?.tools(ctx, run)) ?? [] };
const atWork = agentAtWork((request) => {
  if (!request.tools?.some(({ name }) => name === "hand_in_answer")) return { chunks: ["Nothing to do."] };
  briefs.push(JSON.stringify(request));
  if (pages && briefs.length === 1) return use("browser_read", {});
  return handIn("Read it.");
});
beforeEach(async () => {
  briefs.length = 0;
  pages = null;
  t = await testedApp(sandbox, {
    outside: service.outside,
    workspace: { ...atWork.workspace, toolSources: [...atWork.workspace.toolSources, page] },
  });
});
afterEach(() => t.close());
/** Executions of the app or of a test that sleep since an hour ago. */
const sleeping = (of: { id: string; liveVersionId: string | null } | undefined, many: number) =>
  t.f.db.execute(sql`insert into workspace_app_executions
      (id, org_id, app_id, version_id, name, input, started_by, state, created_at, starts_at)
    select gen_random_uuid(), ${t.f.org.id}, ${of?.id}, ${of?.liveVersionId}, 'sleeps', '{}', '{"via":"page"}', 'sleeping',
      now() - interval '1 hour', now() + interval '1 day' from generate_series(1, ${many}::int)`);
const tests = () =>
  t.f.db
    .select()
    .from(workspaceApps)
    .where(and(isNotNull(workspaceApps.testOf), isNull(workspaceApps.deletedAt)));

test("a Version whose App migrations fail says why, and takes no other test's place", async () => {
  const good = await t.next();
  await t.test({ run: "tool", name: "notes" });
  await t.next(everything({ more: "broken" }), {
    "migrations/0002_broken.sql": "alter table nothing add column what text;",
  });
  const said = await t.test({ run: "tool", name: "notes" });
  expect(said).toMatchObject({ isError: true, data: { code: "workspace_app.test_not_made" } });
  expect(said.content).toContain("0002_broken.sql");
  expect((await tests()).map(({ liveVersionId }) => liveVersionId)).toEqual([good.id]);
});

test("an agent that a test gives work really does it, and is told that it is a test", async () => {
  const { jobs, share } = atWork.of(t.l);
  await share({ isOn: true });
  await t.next();
  const { id } = answered(
    await t.test({
      ...{ run: "tool", name: "start" },
      input: { name: "asks", input: "Read the lead." },
    }),
  );
  for (let i = 0; i < 8; i++) {
    await t.l.executions.tick();
    await drainOutbox(t.f.db, jobs, { now: new Date(Math.max(Date.now(), t.l.now().getTime()) + 1000) });
  }
  expect(briefs.join("\n")).toContain("# This is a test");
  expect(briefs.join("\n")).toContain("Read the lead.");
  expect((await t.test({ name: id })).content).toContain("Read it.");
  // What the agent made for it goes with the test, and what it only changed stays.
  const { db } = t.f;
  const [work] = await db.select().from(schema.workspaceAppAssignments);
  const runId = work?.runId as string;
  const file = async (runs: (string | null)[]) => {
    const { id: artifactId } = await placed(t.f, { folderId: null });
    await db.update(schema.artifacts).set({ inDrive: false }).where(eq(schema.artifacts.id, artifactId));
    const [first] = await db.select().from(versions).where(eq(versions.artifactId, artifactId));
    if (runs[0]) await db.update(versions).set({ runId: runs[0] }).where(eq(versions.artifactId, artifactId));
    if (runs[1]) await db.insert(versions).values({ ...first, id: undefined, version: 2, runId: runs[1] } as never);
    return artifactId;
  };
  const [made, changed] = [await file([runId]), await file([null, runId])];
  await t.test({ start_over: true });
  await db.update(workspaceApps).set({ eraseFrom: sql`now()` }).where(isNotNull(workspaceApps.deletedAt));
  await workOffDeletion({ ...t.f, appSandbox: t.l.appSandbox, blobs: t.deps.blobs }, 5 * MINUTE);
  const kept = await db.select().from(schema.artifacts).where(isNull(schema.artifacts.deletedAt));
  expect(kept.map((one) => one.id)).toContain(changed);
  expect(kept.map((one) => one.id)).not.toContain(made);
});

describe("a page of a test's browser that an agent is lent", () => {
  const HERE = "https://shop.example.com/orders";
  /** The agent does the app's work, with the browser tools it has. */
  const agent = async () => {
    const { jobs, share } = atWork.of(t.l);
    await share({ isOn: true });
    pages = await pageTools(t.f, (t.deps.appVisits as AppVisits).agents);
    t.computer.does = ({ verb }) => ({ value: verb === "text" ? "Orders" : null });
    t.computer.drives = () => ({ screen: { url: HERE, text: '- heading "Orders" [ref=e1]' } });
    return async () => {
      for (let i = 0; i < 12; i++) {
        await t.l.executions.tick();
        await drainOutbox(t.f.db, jobs, { now: new Date(Math.max(Date.now(), t.l.now().getTime()) + 1000) });
      }
    };
  };
  const { workspaceAppVisits: visits } = schema;

  test("is the test's own, at the approved sites, and the code goes on in it", async () => {
    const works = await agent();
    await t.next();
    const { id } = answered(
      await t.test({ run: "tool", name: "start", input: { name: "hands", input: { to: "helper" } } }),
    );
    await works();
    expect(briefs[0]).toContain("# This is a test");
    expect(briefs[0]).toContain("It goes to shop.example.com and nowhere else");
    expect(briefs[1]).toContain(HERE);
    expect((await t.test({ name: id })).content).toMatch(/"status":"answered".*"after":"Orders"/);
    const [its] = await tests();
    expect((await t.f.db.select().from(visits)).map(({ appId }) => appId)).toEqual([its?.id as string]);
    expect(t.computer.profiles).toEqual([profileDigest({ id: its?.id as string }, "client-1")]);
  });

  test("goes with a Step that failed, and the brief names the line of the source", async () => {
    const works = await agent();
    await t.next();
    const { id } = answered(await t.test({ run: "tool", name: "start", input: { name: "breaks", input: {} } }));
    await works();
    expect(briefs[0]).toContain("# This is a test");
    expect(briefs[0]).toMatch(/Error: the total moved.*[( ]index\.ts:\d+:\d+/);
    expect(briefs[0]).not.toContain("app.js:");
    expect((await t.test({ name: id })).content).toMatch(/"status":"answered".*"after":"Orders"/);
  });

  test("is never the live app's, and nobody watches a test's", async () => {
    await agent();
    const live = await t.l.start("steps", KEEPS_OPEN);
    await t.l.settle();
    expect(await t.l.states([live])).toEqual(["done"]);
    const [open] = await t.f.db.select().from(visits);
    await t.next();
    const ofTest = async (name: string, input: unknown) =>
      answered(await t.test({ run: "tool", name: "start", input: { name, input } })).id;
    const lends = await ofTest("hands", { to: "helper", visit: open?.id });
    const keeps = await ofTest("steps", KEEPS_OPEN);
    await t.l.settle();
    expect((await t.test({ name: lends })).content).toContain("visit_expired");
    expect(await t.f.db.$count(schema.workspaceAppAssignments)).toBe(0);
    const people = createAppHandOffs({
      ...t.l.executions.deps,
      pubsub: t.f.pubsub,
      machines: t.computer,
      now: t.l.now,
    });
    const [its] = await t.f.db.select().from(visits).where(eq(visits.executionId, keeps));
    expect(its?.endedAt).toBeNull();
    for (const app of [t.l.app.id, its?.appId as string])
      await expect(people.watch({ ...t.l.asking, app, visit: its?.id as string })).rejects.toThrow();
    // The app's own its owner may.
    expect(await people.watch({ ...t.l.asking, visit: open?.id as string })).toHaveProperty("look");
  });
});

test("while a person paused the app, a tool that only reads can be tried and nothing else", async () => {
  await t.next();
  await t.test({ run: "tool", name: "note", input: { what: "before" } });
  const sleeps = answered(await t.test({ run: "tool", name: "start", input: { name: "sleeps", input: {} } })).id;
  await t.l.settle();
  await changeAppState(t.deps as never, t.l.asking, "pause");
  expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual(["before"]);
  for (const run of [
    { run: "tool", name: "note", input: { what: "after" } },
    { run: "tool", name: "notes", as_agent: true },
    { run: "schedule", name: "nightly" },
    { run: "webhook", name: "hook", call: { method: "POST", body: "" } },
    { run: "message", name: "desk", message: { text: "" } },
    { run: "execution", name: sleeps, act: "wake" },
    { run: "tool", name: "notes", start_over: true },
    { start_over: true },
  ])
    expect([run, (await t.test(run)).content]).toEqual([run, expect.stringContaining("paused, person")]);
  expect((await t.query("insert into notes (what) values ('after')")).content).toContain("paused, person");
  await changeAppState(t.deps as never, t.l.asking, "resume");
  expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual(["before"]);
});

test("over 1 GiB its tables grow no more, and can be emptied or begun again", async () => {
  await t.next();
  await t.test({ run: "tool", name: "note", input: { what: "one" } });
  const [its] = await tests();
  const full = () =>
    t.f.db
      .update(workspaceAppDatabases)
      .set({ bytes: 1024 ** 3 })
      .where(eq(workspaceAppDatabases.appId, its?.id as string));
  await full();
  // The server has what it knew of them in mind for 5 seconds.
  await Bun.sleep(5100);
  const grown = await t.test({ run: "tool", name: "note", input: { what: "two" } });
  expect(grown.content).toContain("store_full");
  expect(grown.content).toContain("start_over");
  // The app's own has five times that, and room.
  await t.l.call("note", { what: "live" });
  expect((await t.query("delete from notes")).isError).toBeFalsy();
  expect((await t.test({ start_over: true, run: "tool", name: "note", input: { what: "new" } })).isError).toBeFalsy();
  expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual(["new"]);
});

test("what it did is kept for 7 days, with no value of an account in it", async () => {
  await t.next();
  await t.act(SIGNS_IN);
  const kept = JSON.stringify(await t.f.db.select().from(workspaceAppTestRecords));
  expect(kept).toContain("signed in as");
  expect(kept).not.toContain("our own name");
  await t.f.db.update(workspaceAppTestRecords).set({ createdAt: new Date(Date.now() - 7 * DAY - MINUTE) });
  await sweepTests(t.f.db);
  expect(await t.f.db.$count(workspaceAppTestRecords)).toBe(0);
  expect(await tests()).toHaveLength(1);
});

describe("to everybody else there is one app", () => {
  test("no list, count or notice of theirs has the test in it, and what it used counts as the app's", async () => {
    const { db } = t.f;
    const { orgId, userId } = { orgId: t.f.org.id, userId: t.f.owner.id };
    await t.next();
    await t.l.call("start", { name: "sleeps", input: {} });
    await t.l.settle();
    const seen = async () => ({
      list: await listWorkspaceApps(db, orgId, userId),
      managed: await managedApps(db, { orgId, userId }),
      activity: await appActivity({ db } as never, t.l.asking),
      executions: await appExecutions({ db } as never, { orgId, userId }, {}),
      // Its size and its use count the tests in.
      operator: (await listOperatorApps(db, orgId, { limit: 50 }))?.apps.map((one) => ({ ...one, bytes: null })),
      operatorApp: { ...(await getOperatorApp(db, orgId, t.l.app.id)), bytes: null, used: null },
      notices: await db.select().from(schema.notifications),
    });
    const before = await seen();
    const used = async () => (await getOperatorApp(db, orgId, t.l.app.id))?.used.executions ?? 0;
    const usedBefore = await used();
    await t.test({ run: "tool", name: "start", input: { name: "steps", input: FAILS } });
    await t.test({ run: "tool", name: "start", input: { name: "sleeps", input: {} } });
    await t.l.settle();
    expect((await t.test()).content).toContain("halted");
    await sleeping((await tests())[0], 200);
    await t.l.work();
    expect(await seen()).toEqual(before);
    expect(await used()).toBe(usedBefore + 2);
  });
});

test("as its app is deleted a test goes first, with all it kept", async () => {
  const { db } = t.f;
  await t.next();
  await t.act(KEEPS);
  await t.l.settle();
  await t.test({ run: "listener", name: "line", act: "start" });
  const [its] = await tests();
  const id = its?.id as string;
  const { store } = await t.f.artifactDeps.blobs.forOrg(t.f.org.id);
  const stored = async () => (await store.list("", 10_000)).filter((key) => key.includes(id));
  const left = async () => ({
    ...rowsOf<{ schemas: number; roles: number }>(
      await db.execute(sql`select (select count(*)::int from pg_namespace where nspname like 'app\\_%') as schemas,
        (select count(*)::int from pg_roles where rolname like 'app\\_%') as roles`),
    )[0],
    files: (await stored()).length,
    records: await db.$count(workspaceAppTestRecords),
    executions: await db.$count(schema.workspaceAppExecutions),
    keys: await db.$count(schema.workspaceAppListeners, eq(schema.workspaceAppListeners.appId, id)),
  });
  expect(await left()).toMatchObject({ schemas: 2, roles: 2, files: 1, executions: 1, keys: 1 });
  await deleteWorkspaceApp(t.deps as never, t.l.asking);
  expect(await tests()).toEqual([]);
  await workOffDeletion({ ...t.f, appSandbox: t.l.appSandbox, blobs: t.deps.blobs }, 5 * MINUTE);
  expect(await left()).toEqual({ schemas: 0, roles: 0, files: 0, records: 0, executions: 0, keys: 0 });
  expect(await db.$count(workspaceApps)).toBe(0);
});

describe("what others use is never what a test runs on", () => {
  /** Ada's app is Bia's too: no Draft any more. */
  const shared = async () => {
    const bia = await addMember(t.f.db, t.f.org.id, "member", "bia");
    const { id: userId } = bia;
    await t.f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: t.f.org.id, appId: t.l.app.id, userId, level: "use" });
  };
  const note = { run: "tool", name: "note", input: { what: "by the agent" } };

  test("on the live Version a tool that changes something asks a person first, and nothing but tools is driven", async () => {
    await shared();
    const why = "It checks that the note is kept as the page keeps it.";
    expect((await t.invoke("test_app", { ...note, why })).type).toBe("approval");
    expect(await t.l.notes()).toEqual([]);
    expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual([]);
    for (const run of [
      { run: "schedule", name: "nightly" },
      { run: "webhook", name: "hook", call: { method: "POST", body: "" } },
      { run: "message", name: "desk", message: { text: "" } },
      { run: "listener", name: "line", act: "stop" },
    ])
      expect(await t.test(run)).toMatchObject({ isError: true, data: { code: "workspace_app.is_live" } });
    expect(await t.l.notes()).toEqual([]);
  });

  test("a Version that goes live as it is tried runs nothing", async () => {
    await shared();
    const goesLive = (version: number) =>
      makeVersionLive(t.deps as never, t.l.asking, { version, live: version - 1 }).then(() => {});
    const { rateLimiter } = t.deps;
    const consume = rateLimiter.consume.bind(rateLimiter);
    const asItIsCounted = (run: () => Promise<void>) => {
      rateLimiter.consume = async (key, rule) => {
        if (!key.startsWith("workspace-app-test:")) return consume(key, rule);
        rateLimiter.consume = consume;
        await run();
        return consume(key, rule);
      };
    };
    const refused = { isError: true, data: { code: "workspace_app.is_live" } };
    const second = await t.next();
    asItIsCounted(() => goesLive(second.number));
    expect(await t.test(note)).toMatchObject(refused);
    const third = await t.next();
    asItIsCounted(() => goesLive(third.number));
    expect(await t.query("insert into notes (what) values ('x')")).toMatchObject(refused);
    // And between being told that nobody is asked and the run itself.
    const fourth = await t.next();
    const { tool, ctx } = await t.tool("test_app");
    const input = { app: "long-work", ...note };
    expect(await tool.asksWhen?.(input, ctx)).toBe("approved");
    await goesLive(fourth.number);
    expect(await tool.execute(input, ctx)).toMatchObject(refused);
    expect(await t.l.notes()).toEqual([]);
  });
});

test("a test's Listener has its 15 minutes, and its own code gets it no more of them", async () => {
  await t.next();
  const start = () => t.act(STARTS_LINE);
  const ofTest = async () => (await t.l.rows()).find(({ appId }) => appId !== t.l.app.id);
  await start();
  const { endsAt } = (await ofTest()) ?? {};
  await t.l.after(10 * MINUTE);
  await t.act(RESTARTS_LINE);
  expect(await ofTest()).toMatchObject({ stoppedAt: null, endsAt });
  await t.l.after(5 * MINUTE + 1000);
  await start();
  expect((await ofTest())?.stoppedAt).not.toBeNull();
  await t.test({ run: "listener", name: "line", act: "start" });
  expect((await ofTest())?.stoppedAt).toBeNull();
});

test("a test has no allowance of its own: what it has open and in flight is the app's", async () => {
  const { db } = t.f;
  await t.next();
  await t.test({ run: "tool", name: "notes" });
  const [its] = await tests();
  const orgId = t.f.org.id;
  const keys = Array.from({ length: 49 }, (_, i) => ({ orgId, appId: t.l.app.id, name: "line", key: `k${i}` }));
  await db.insert(schema.workspaceAppListeners).values(keys);
  const start = await t.test({ run: "listener", name: "line", act: "start" });
  expect(start).toMatchObject({ isError: true, data: { code: "limit_reached" } });
  await sleeping(its, 20_000);
  await expect(t.l.call("start", { name: "sleeps", input: {} })).rejects.toThrow("limit_reached");
});
