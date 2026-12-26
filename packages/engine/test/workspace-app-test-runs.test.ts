/** Test runs (ADR 0412 §5, §6): a Version's code on data of its own, driven by whoever builds it. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, isNotNull, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import {
  appAccess,
  appTestRun,
  appTestRuns,
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  createAppHandOffs,
  decideReachRequest,
  drainOutbox,
  HAND_OFF_JOB,
  makeVersionLive,
  setAppHold,
  sweepTests,
} from "../src/index";
import { askForWaiting } from "../src/workspace-apps/requests";
import { createProfileRemovals } from "../src/workspace-apps/visits/profiles";
import { hasOpenssl, makeCertificate, packCertificate } from "./certificate-files";
import { workOffDeletion } from "./deletion-work";
import { DAY, executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { answered, caught, code, everything, outsideService, type TestedApp, testedApp } from "./tested-app";
import { SYSTEM } from "./visits-app";

setDefaultTimeout(60_000);
const NOTES_CALL = code(
  `await ctx.sql.exec("insert into notes (what) values ($1)", given.method + " " + given.path + " " + given.headers["x-kind"])`,
);
const NOTES_MESSAGE = code(
  `await ctx.sql.exec("insert into notes (what) values ($1)", given.author.name + " in " + given.ways[0].need)`,
);
const NEEDS_A_NOTE = code(
  `if ((await ctx.sql.exec("select 1 from notes")).rows.length === 0) throw new Error("no note yet"); return "well"`,
);
const REACHES_PEOPLE = caught(`
      const post = await ctx.needs.desk.post({ text: "The month is closed" });
      await ctx.needs.desk.edit(post.id, { text: "The month is closed now" });
      await ctx.notifications.raise({ key: "k", to: "audience", title: "Look at the month" });
      const page = await ctx.makes.pages.create({ title: "March", text: "All of it" });
      return [typeof post.id, typeof page.id];`);
const PAYS = caught(`
      const { key } = await ctx.accounts.shop.get();
      return (await fetch("https://api.example.com/pay", { method: "POST", headers: { "x-key": key }, body: "10" })).json();`);
/** What its code asks for that nobody approved, and what the refusal names. */
const UNAPPROVED: [string, string, string][] = [
  [caught(`return (await fetch("https://new.example.com/")).status`), "new.example.com", "host"],
  [caught(`return ctx.accounts.bank.get()`), "bank", "account"],
  [caught(`return ctx.needs.other.post({ text: "Hi" })`), "other", "need"],
  [caught(`return ctx.needs.other.history()`), "other", "need"],
  [caught(`return ctx.makes.tasks.create({ title: "Look", for: "somebody" })`), "tasks", "makes"],
  [caught(`return ctx.listeners.spare.start()`), "spare", "listener"],
  [caught(`return ctx.webhooks.open.url()`), "open", "webhook"],
];
const OPENS_A_SITE = caught(`const visit = await ctx.needs.site.open({ profile: "client-1", account: "shop" });
      await visit.goto("https://shop.example.com/orders?client=1");
      await visit.fillSecret("#password", "key");
      await visit.click({ role: "button", name: "Search" });
      return (await visit.screenshot({ path: "seen.png" })).path;`);
const OPENS_ANOTHER = caught(`await ctx.needs.alone.open()`);
const SHOWS = caught(`await ctx.needs.site.open({ account: "seal" })`);
const FETCHES = caught(`return (await fetch("https://api.example.com/")).status`);

const sandbox = executionsSandbox();
const service = outsideService();
afterAll(async () => {
  await sandbox.close();
  await service.stop();
});
let t: TestedApp;
beforeEach(async () => {
  service.seen.length = 0;
  t = await testedApp(sandbox, { outside: service.outside });
});
afterEach(() => t.close());

const notes = async () => answered(await t.test({ run: "tool", name: "notes" }));
const started = async (name: string, input: unknown = {}): Promise<string> =>
  answered(await t.test({ run: "tool", name: "start", input: { name, input } })).id;

test("a tool of a Version that isn't live works on tables of its own", async () => {
  await t.l.call("note", { what: "the app's" });
  await t.next();
  expect(await t.test({ run: "tool", name: "note", input: { what: "the test's" } })).toMatchObject({
    content: expect.stringContaining("on data of its own, begun now and empty"),
  });
  expect(await notes()).toEqual(["the test's"]);
  expect(await t.l.notes()).toEqual(["the app's"]);
  // And begins again when asked to.
  await t.test({ start_over: true });
  expect(await notes()).toEqual([]);
});

test("of the live Version it is a use of the app itself, and says so", async () => {
  const ran = await t.test({ run: "tool", name: "note", input: { what: "by the agent" } });
  expect(ran.content).toContain("on the app itself and its data");
  expect(await t.l.notes()).toEqual(["by the agent"]);
  expect(await t.f.db.$count(schema.workspaceApps, isNotNull(schema.workspaceApps.testOf))).toBe(0);
});

describe("what it drives", () => {
  test("a schedule is fired at once, for the slot it is told", async () => {
    await t.next();
    const slot = "2027-01-05T09:00:00.000Z";
    await t.test({ run: "schedule", name: "nightly", firing: { slot, missed: 2 } });
    expect(await notes()).toEqual([`fired ${JSON.stringify({ slot, missed: 2 })}`]);
    expect(await t.f.db.$count(schema.workspaceAppScheduleFirings)).toBe(0);
  });

  test("a webhook takes a made-up call as it takes a service's: its method, its signature, its size", async () => {
    await t.next();
    const call = (more: object) => t.test({ run: "webhook", name: "hook", call: { method: "POST", ...more } });
    const signed = await call({ body: NOTES_CALL, path: "/orders", headers: { "X-Kind": "paid" } });
    expect(signed.isError).toBeFalsy();
    expect((await call({ body: NOTES_CALL, signature: "missing" })).content).toContain("answers 401");
    expect((await call({ body: NOTES_CALL, signature: "invalid" })).content).toContain("answers 401");
    expect((await call({ body: "x".repeat(2000) })).content).toContain("answers 413");
    expect((await call({ method: "PUT", body: NOTES_CALL })).content).toContain("answers 405");
    expect(await notes()).toEqual(["POST /orders paid"]);
    const read = await call({ method: "GET", query: { who: "Bia" } });
    expect(answered(read)).toMatchObject({ status: 200, body: "hello Bia" });
    expect(await t.f.db.$count(schema.workspaceAppWebhookCalls)).toBe(0);
  });

  test("a message that nobody wrote comes to its handler", async () => {
    await t.next();
    await t.test({ run: "message", name: "desk", message: { text: NOTES_MESSAGE } });
    expect(await notes()).toEqual([`${t.f.owner.name} in desk`]);
  });

  test("a sleeping execution is woken, and one that waits is answered", async () => {
    await t.next();
    const [sleeps, waits] = [await started("sleeps"), await started("waits")];
    await t.l.settle();
    expect((await t.test()).content).toMatch(new RegExp(`sleeps ${sleeps}: sleeping, sleep "a while" until `));
    await t.test({ run: "execution", name: sleeps, act: "wake" });
    await t.test({ run: "execution", name: waits, act: "answer", event: { name: "answer", payload: { yes: 1 } } });
    await t.l.settle();
    expect(await t.l.states([sleeps, waits])).toEqual(["done", "done"]);
    expect(await notes()).toEqual(["slept"]);
    expect((await t.test({ name: waits })).content).toContain('Result: {"yes":1}');
    expect(await t.test({ run: "execution", name: sleeps, act: "wake" })).toMatchObject({
      isError: true,
      data: { code: "not_running" },
    });
  });

  test("one that Halted is told to the builder alone, and is tried again or cancelled", async () => {
    await t.next();
    const [mended, given] = [await started("steps", NEEDS_A_NOTE), await started("steps", NEEDS_A_NOTE)];
    await t.l.settle();
    expect((await t.test({ name: mended })).content).toContain("no note yet");
    await t.l.work();
    expect(await t.f.db.$count(schema.notifications, eq(schema.notifications.kind, "workspace_app_halted"))).toBe(0);
    await t.test({ run: "tool", name: "note", input: { what: "now" } });
    await t.test({ run: "execution", name: mended, act: "retry" });
    await t.test({ run: "execution", name: given, act: "cancel" });
    await t.l.settle();
    expect(await t.l.states([mended, given])).toEqual(["done", "cancelled"]);
  });

  test("one whose computer is off waits for it, which the builder reads and nobody is told", async () => {
    const turn = (on: boolean) => {
      t.computer.offline = !on;
      return t.f.db.update(schema.machines).set({ online: on, ...(on ? { lastSeenAt: new Date() } : {}) });
    };
    await t.next();
    await turn(false);
    const id = await started("steps", OPENS_A_SITE);
    await t.l.settle();
    expect((await t.test()).content).toContain(`${id}: running, do "one" waits for the computer of its browsers`);
    t.l.later(90 * MINUTE);
    await t.l.executions.sweep();
    await t.l.work();
    expect(await t.f.db.$count(schema.notifications, eq(schema.notifications.kind, "workspace_app_halted"))).toBe(0);
    await turn(true);
    t.computer.does = ({ verb }) => (verb === "screenshot" ? t.computer.makes("a.png", "png") : { value: null });
    await t.l.settle();
    expect(await t.l.states([id])).toEqual(["done"]);
  });

  test("a browser opens on the app's computer, with a profile of the test's own that goes with it", async () => {
    const { db } = t.f;
    const { computer } = t;
    computer.does = ({ verb }) => (verb === "screenshot" ? computer.makes("screenshot.png", "png") : { value: null });
    const live = await t.l.start("steps", OPENS_A_SITE);
    await t.l.settle();
    expect(await t.l.states([live])).toEqual(["done"]);
    await t.next();
    const id = await started("steps", OPENS_A_SITE);
    await t.l.settle();
    await t.l.executions.settled();
    expect((await t.test({ name: id })).content).toContain('{"gave":"seen.png"}');
    // The account's password is typed there, and is in nothing that is told of it.
    expect(computer.typed.map(({ value }) => value)).toEqual(["the key of shop", "the key of shop"]);
    const { content } = await t.test({ name: id });
    expect(content).toMatch(/\[browser\] goto shop\.example\.com \d+ ms\n\[browser\] fillSecret #password \d+ ms/);
    expect(content).toMatch(/\[browser\] click button "Search" \d+ ms/);
    expect(content).not.toMatch(/the key of shop|client=1/);
    // The same key of the code's is another profile.
    const [ofLive, ofTest] = computer.profiles;
    expect(ofTest).toMatch(/^[0-9a-f]{64}$/);
    expect(ofTest).not.toBe(ofLive);

    const [run] = (await appTestRuns(db, t.l.asking, { version: 2 })).runs;
    const { visits } = await appTestRun(db, t.l.asking, run?.id as string);
    expect(visits.map(({ verb, target }) => [verb, target])).toContainEqual(["click", 'button "Search"']);
    // It is written down as the app's own, and said to be a test's.
    const audited = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "workspace_app.visit"), eq(schema.auditLog.appId, t.l.app.id)));
    expect(audited.map(({ details }) => details.test === true).sort()).toEqual([false, true]);

    computer.lets.length = 0;
    await makeVersionLive(t.deps, t.l.asking, { version: 2, live: 1 });
    const [row] = await db.select().from(schema.workspaceApps).where(isNotNull(schema.workspaceApps.testOf));
    const removals = createProfileRemovals({ db, machines: computer });
    await removals.work();
    expect(computer.lets).toEqual([{ op: "visit.forget", app: row?.id as string }]);
  });

  test("a browser that nobody approved is refused, by its name", async () => {
    await t.next(everything({ fresh: true, seal: true }));
    const not = await started("steps", OPENS_ANOTHER);
    await t.l.settle();
    expect((await t.test({ name: not })).content).toContain('"code":"needs_approval","what":"alone","reason":"need"');
    // Nor is one that was, for what it shows now.
    const shows = await started("steps", SHOWS);
    await t.l.settle();
    expect((await t.test({ name: shows })).content).toContain('"code":"needs_approval","what":"site","reason":"need"');
    await changeAppAccess(t.deps, t.l.asking, { changes: [], browsersOut: ["site"], why: "" });
    const taken = await started("steps", OPENS_A_SITE);
    await t.l.settle();
    expect((await t.test({ name: taken })).content).toContain('"code":"needs_approval","what":"site","reason":"need"');
    expect(t.computer.asked).toBe(0);
  });

  test.skipIf(!hasOpenssl)("a browser shows the certificate that the app's own would", async () => {
    const { deps, computer } = t;
    const { asking } = t.l;
    await t.f.db.update(schema.machines).set(SYSTEM);
    await askForWaiting(deps, await t.next(everything({ seal: true })), { userId: asking.userId });
    const { request } = await appAccess(t.f.db, asking);
    await decideReachRequest(
      deps,
      { ...asking, request: request?.id as string },
      (request?.pieces ?? []).map(({ id }) => ({ id })),
    );
    await makeVersionLive(deps, asking, { version: 2, live: 1 });
    const file = packCertificate(makeCertificate({ name: "/CN=Ana Example" }), { password: "x" });
    await connectAppAccount(deps, asking, "seal", {
      ...{ over: null, unchecked: true },
      fields: { file: { file, password: "x" } },
    });
    await t.next(everything({ seal: true, more: "Version 3" }));
    const id = await started("steps", SHOWS);
    await t.l.settle();
    expect((await t.test({ name: id })).content).toContain("{}");
    expect(computer.shown).toMatchObject([{ hosts: ["shop.example.com"], name: "Ana Example" }]);
  });

  test("a Listener runs for 15 minutes a start, and says what it logged", async () => {
    await t.next();
    await t.l.tick();
    expect(await t.l.rows()).toHaveLength(1);
    const act = (what: string) => t.test({ run: "listener", name: "line", act: what });
    const ofTest = async () => (await t.l.rows()).find(({ appId }) => appId !== t.l.app.id);
    await act("start");
    await t.l.tick();
    await t.l.until(async () => (await ofTest())?.upAt != null);
    await t.l.until(async () => (await t.test()).content.includes("[info] up"));
    // Asked for again, it goes on for as long from then.
    await t.l.after(10 * MINUTE);
    await act("start");
    await t.l.after(10 * MINUTE);
    expect((await ofTest())?.stoppedAt).toBeNull();
    await t.l.after(5 * MINUTE + 1000);
    await t.l.until(async () => (await ofTest())?.holder === null);
    expect(await ofTest()).toMatchObject({ stoppedBy: "app" });
    expect((await t.test()).content).toContain("line: stopped");
    // The app's own went on all along.
    expect((await t.l.rows()).find(({ appId }) => appId === t.l.app.id)?.stoppedAt).toBeNull();
    await act("restart");
    await t.l.tick();
    await t.l.until(async () => (await ofTest())?.upAt != null);
    await act("stop");
    await t.l.tick();
    await t.l.until(async () => (await ofTest())?.holder === null);
  });
});

describe("what people would get of it", () => {
  test("a page left to a person is written down and asked of nobody, and the body hears at once that nobody came", async () => {
    await t.next();
    const { db, org, owner } = t.f;
    const before = await db.$count(schema.messages);
    for (const [to, whom] of Object.entries({ desk: "desk", keeper: owner.name })) {
      const id = await started("hands", { to });
      await t.l.settle();
      const { content } = await t.test({ name: id });
      expect(content).toContain('"how":{"status":"out_of_time"');
      expect(content).toContain('"after":"visit_expired"');
      const standing = (await t.test()).content;
      expect(standing).toContain("Solve the captcha of the orders");
      expect(standing).toContain(whom);
    }
    await t.l.work();
    const people = createAppHandOffs({
      ...t.l.executions.deps,
      pubsub: t.f.pubsub,
      machines: t.computer,
      now: t.l.now,
    });
    // What follows a hand-off tells the execution, and nobody else.
    expect(await drainOutbox(db, { [HAND_OFF_JOB]: people.run })).toBe(2);
    expect(await db.$count(schema.messages)).toBe(before);
    expect(await db.$count(schema.notifications)).toBe(0);
    expect(t.computer.holds).toEqual([]);
    expect(t.computer.open.size).toBe(0);
    // Whoever knows its id gets nowhere with it either.
    const rows = await db.select().from(schema.workspaceAppHandOffs);
    expect(rows.map(({ state, messageId, personUserId }) => [state, messageId, personUserId])).toEqual(
      Array(2).fill(["out_of_time", null, null]),
    );
    for (const { id } of rows) {
      const asking = { orgId: org.id, userId: owner.id, handOff: id };
      await expect(people.take(asking)).rejects.toThrow();
      await expect(people.look(asking)).rejects.toThrow();
    }
  });

  test("a page left to somebody whom nobody approved is refused, by the name of the Need", async () => {
    await t.next(everything({ fresh: true }));
    for (const to of ["stranger", "other"]) {
      const id = await started("hands", { to });
      await t.l.settle();
      const { content } = await t.test({ name: id });
      expect(content).toContain("needs_approval");
      expect(content).toContain(to);
    }
    expect(await t.f.db.$count(schema.workspaceAppHandOffs)).toBe(0);
  });

  test("a post, a notification and what it makes are written down with their content, and reach nobody", async () => {
    await t.next();
    const before = await t.f.db.$count(schema.messages);
    const ran = await t.act(REACHES_PEOPLE);
    expect(answered(ran)).toEqual({ gave: ["string", "string"] });
    for (const said of ["The month is closed now", "Look at the month", "March", "given to nobody"])
      expect(ran.content).toContain(said);
    await t.l.work();
    expect(await t.f.db.$count(schema.messages)).toBe(before);
    expect(await t.f.db.$count(schema.wikiPages)).toBe(0);
    expect(await t.f.db.$count(schema.notifications)).toBe(0);
  });

  test("a call to an approved service really happens, with the app's account, and the answer says so", async () => {
    await t.next();
    const ran = await t.act(PAYS);
    expect(answered(ran)).toEqual({ gave: { paid: true } });
    expect(service.seen).toEqual([
      { host: "api.example.com", method: "POST", path: "/pay", key: "the key of shop", body: "10" },
    ]);
    expect(ran.content).toContain("were real, and what they did there happened:\n- POST api.example.com: 200");
  });
});

test("what nobody approved is refused, by the name of what needs it", async () => {
  await t.next(everything({ fresh: true }));
  for (const [text, what, reason] of UNAPPROVED)
    expect(answered(await t.act(text))).toMatchObject({ code: "needs_approval", what, reason });
  const start = await t.test({ run: "listener", name: "spare", act: "start" });
  expect(start).toMatchObject({ isError: true, data: { code: "needs_approval" } });
  expect(start.content).toContain("spare (listener), which nobody has approved");
  expect(service.seen).toEqual([]);
  // What is approved goes on beside it.
  expect(answered(await t.act(FETCHES))).toEqual({ gave: 200 });
});

describe("whose it is", () => {
  test("nobody tries an app they may not have changed", async () => {
    await t.next();
    await t.as((await addMember(t.f.db, t.f.org.id, "member", "bia")).id);
    expect(await t.test({ run: "tool", name: "notes" })).toMatchObject({ isError: true });
    expect(await t.query()).toMatchObject({ isError: true });
  });

  test("an app has 120 of them an hour, whichever Version they are of and whichever way they begin", async () => {
    await t.next();
    await t.query();
    for (let i = 1; i < 119; i++) await t.test({ run: "execution", name: "none", act: "cancel" });
    expect(await notes()).toEqual([]);
    const over = { isError: true, data: { code: "rate_limited" } };
    expect(await t.test({ run: "tool", name: "notes" })).toMatchObject(over);
    expect(await t.test({ version: 1, run: "tool", name: "notes" })).toMatchObject(over);
    expect(await t.test({ start_over: true })).toMatchObject(over);
    expect(await t.query(undefined, { start_over: true })).toMatchObject(over);
    // Looking into the one there is takes none.
    expect((await t.query("select count(*) from notes")).isError).toBeFalsy();
  });
});

describe("its data, for whoever builds the app", () => {
  test("its tables are read and filled with SQL, and cut to what fits an answer", async () => {
    await t.next();
    expect((await t.query()).content).toMatch(/- notes, 0 rows, .*: id bigint, what text/);
    const filled = await t.query(
      "insert into notes (what) select 'n' || g from generate_series(1, 300) g; select count(*) from notes",
    );
    expect(filled.content).toContain("300 rows changed");
    expect(filled.content).toContain('["300"]');
    const all = await t.query("select id, what from notes order by id");
    expect(all.content).toContain('["200","n200"]');
    expect(all.content).not.toContain("n201");
    expect(all.content).toContain("[200 of 300 rows");
    expect(await notes()).toHaveLength(300);
    expect(await t.l.notes()).toEqual([]);
  });

  test("no statement changes its shape, runs EXPLAIN ANALYZE, leaves its schema or is kept beside one that fails", async () => {
    await t.next();
    for (const sql of [
      "alter table notes add column n int",
      "drop table notes",
      "explain analyze select * from notes",
      "explain (analyze) select * from notes",
      "explain select 1; delete from notes",
      "select * from public.users",
      "insert into notes (what) values ('kept?'); select * from nothing",
    ])
      expect([sql, (await t.query(sql)).isError]).toEqual([sql, true]);
    expect((await t.query("explain select * from notes where what = 'a'")).content).toContain("Scan on");
    expect(await notes()).toEqual([]);
  });

  test("the live app's is never read or written so", async () => {
    expect(await t.query("select * from notes")).toMatchObject({
      isError: true,
      data: { code: "workspace_app.is_live" },
    });
  });
});

describe("it ends", () => {
  const { workspaceApps } = schema;
  const tests = () =>
    t.f.db
      .select()
      .from(workspaceApps)
      .where(and(isNotNull(workspaceApps.testOf), isNull(workspaceApps.deletedAt)));
  /** The schemas of apps and tests that PostgreSQL has. */
  const schemas = async () =>
    rowsOf(await t.f.db.execute(sql`select nspname from pg_namespace where nspname like 'app\\_%'`)).length;

  test("as its Version goes live, with nothing of it in the app", async () => {
    const version = await t.next();
    await t.test({ run: "tool", name: "note", input: { what: "the test's" } });
    const id = await started("sleeps");
    await makeVersionLive(t.deps as never, t.l.asking, { version: version.number, live: 1 });
    expect(await tests()).toEqual([]);
    expect(await t.l.notes()).toEqual([]);
    expect(await t.test({ run: "execution", name: id, act: "wake" })).toMatchObject({ isError: true });
    expect(await schemas()).toBe(2);
    // The workers take away what it had, once its last calls were counted.
    await t.f.db.update(workspaceApps).set({ eraseFrom: sql`now()` }).where(isNotNull(workspaceApps.testOf));
    await workOffDeletion({ ...t.f, appSandbox: t.l.appSandbox, blobs: t.deps.blobs }, 5 * MINUTE);
    expect(await schemas()).toBe(1);
    expect(await t.f.db.$count(workspaceApps)).toBe(1);
    expect(await t.f.db.$count(schema.workspaceAppExecutions)).toBe(0);
    expect(await t.l.notes()).toEqual([]);
  });

  test("once nobody used it for 7 days", async () => {
    await t.next();
    await t.test({ run: "tool", name: "notes" });
    await sweepTests(t.f.db, new Date(Date.now() + 7 * DAY - MINUTE));
    expect(await tests()).toHaveLength(1);
    await sweepTests(t.f.db, new Date(Date.now() + 7 * DAY + MINUTE));
    expect(await tests()).toEqual([]);
  });

  test("the one unused for longest, as a fourth begins", async () => {
    const versions = [await t.next(), await t.next(), await t.next(), await t.next()];
    const run = (at: number) => t.test({ version: versions[at]?.number, run: "tool", name: "notes" });
    for (const at of [0, 1, 2, 0, 3]) await run(at);
    expect((await tests()).map(({ liveVersionId }) => liveVersionId).sort()).toEqual(
      [versions[0], versions[2], versions[3]].map((one) => one?.id as string).sort(),
    );
  });

  test("as the app is archived, and none begins while it is held", async () => {
    await t.next();
    await t.test({ run: "tool", name: "notes" });
    await setAppHold({ db: t.f.db }, t.f.org.id, t.l.app.id, { held: true, reason: null, notice: "silent" });
    expect(await t.test({ run: "tool", name: "notes" })).toMatchObject({ data: { code: "workspace_app.held" } });
    expect(await tests()).toHaveLength(1);
    await setAppHold({ db: t.f.db }, t.f.org.id, t.l.app.id, { held: false, reason: null, notice: "silent" });
    await changeAppState(t.deps as never, t.l.asking, "archive");
    expect(await tests()).toEqual([]);
  });
});
