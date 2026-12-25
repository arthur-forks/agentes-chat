/** What holds a test of a Version (ADR 0412 §5 to §7, ADR 0413): its limits, its app's states, and who hears of it. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, isNotNull, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import {
  appActivity,
  appExecutions,
  changeAppState,
  deleteWorkspaceApp,
  drainOutbox,
  getOperatorApp,
  listOperatorApps,
  listWorkspaceApps,
  managedApps,
  sweepTests,
} from "../src/index";
import { agentAtWork, handIn } from "./assignments-app";
import { workOffDeletion } from "./deletion-work";
import { DAY, executionsSandbox, MINUTE } from "./executions-app";
import { answered, everything, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(60_000);
const { workspaceApps, workspaceAppDatabases, workspaceAppTestRecords } = schema;
const sandbox = executionsSandbox();
const service = outsideService();
afterAll(async () => {
  await sandbox.close();
  await service.stop();
});
let t: TestedApp;
const briefs: string[] = [];
const atWork = agentAtWork((request) => {
  if (!request.tools?.some(({ name }) => name === "hand_in_answer")) return { chunks: ["Nothing to do."] };
  briefs.push(JSON.stringify(request));
  return handIn("Read it.");
});
beforeEach(async () => {
  briefs.length = 0;
  t = await testedApp(sandbox, { outside: service.outside, workspace: atWork.workspace });
});
afterEach(() => t.close());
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
  const { assignments, jobs, share } = atWork.of(t.l);
  t.l.executions.deps.assignments = assignments as never;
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
});

test("while a person paused the app, a tool that only reads can be tried and nothing else", async () => {
  await t.next();
  await t.test({ run: "tool", name: "note", input: { what: "before" } });
  await changeAppState(t.deps as never, t.l.asking, "pause");
  expect(answered(await t.test({ run: "tool", name: "notes" }))).toEqual(["before"]);
  for (const run of [
    { run: "tool", name: "note", input: { what: "after" } },
    { run: "tool", name: "notes", as_agent: true },
    { run: "schedule", name: "nightly" },
    { run: "webhook", name: "hook", call: { method: "POST", body: "" } },
    { run: "message", name: "desk", message: { text: "" } },
  ])
    expect([run, (await t.test(run)).content]).toEqual([run, expect.stringContaining("paused, person")]);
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
  await t.act(
    `const { key, name } = await ctx.accounts.shop.get(); console.log("signed in as " + name); return { name }`,
  );
  const kept = JSON.stringify(await t.f.db.select().from(workspaceAppTestRecords));
  expect(kept).toContain("signed in as");
  expect(kept).not.toContain("the key of shop");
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
    await t.l.settle();
    const seen = async () => ({
      list: await listWorkspaceApps(db, orgId, userId),
      managed: await managedApps(db, { orgId, userId }),
      activity: await appActivity({ db } as never, t.l.asking),
      executions: await appExecutions({ db } as never, { orgId, userId }, {}),
      // Its size and its use count the tests in.
      operator: (await listOperatorApps(db, orgId, { limit: 50 })).apps.map((one) => ({ ...one, bytes: null })),
      operatorApp: { ...(await getOperatorApp(db, orgId, t.l.app.id)), bytes: null, used: null },
      notices: await db.select().from(schema.notifications),
    });
    const before = await seen();
    const used = async () => (await getOperatorApp(db, orgId, t.l.app.id))?.used.executions ?? 0;
    const usedBefore = await used();
    await t.test({ run: "tool", name: "start", input: { name: "steps", input: "throw new Error('no')" } });
    await t.test({ run: "tool", name: "start", input: { name: "sleeps", input: {} } });
    await t.l.settle();
    expect((await t.test()).content).toContain("halted");
    await t.l.work();
    expect(await seen()).toEqual(before);
    expect(await used()).toBe(usedBefore + 2);
  });
});

test("as its app is deleted a test goes first, with all it kept", async () => {
  const { db } = t.f;
  await t.next();
  const did = `await ctx.sql.exec("insert into notes (what) values ('x')"); await ctx.files.write("a.txt", "x");
    await ctx.needs.desk.post({ text: "x" }); await ctx.durable.sleeps.start({})`;
  await t.act(did);
  await t.l.settle();
  await t.test({ run: "listener", name: "line", act: "start" });
  const [its] = await tests();
  const id = its?.id as string;
  const { store } = await t.f.artifactDeps.blobs.forOrg(t.f.org.id);
  const stored = async () => (await store.list("", 10_000)).filter((key) => key.includes(id));
  const left = async () => ({
    ...rowsOf<object>(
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
