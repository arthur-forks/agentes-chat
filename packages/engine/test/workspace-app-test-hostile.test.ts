/**
 * A test of a Version that goes for the app's own (ADR 0412 §5, §6): it asks all that an app's code can ask, by the live
 * app's own names and ids, and every table of the server is looked at before and after. Nothing of the live app, of the
 * workspace, or of anybody's inbox moved.
 */
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { eq, isNotNull, rowsOf, schema, sql } from "@agenteschat/db";
import { PLATFORM_URL } from "../../app/src/sql";
import { type AppOutbound, makeVersionLive } from "../src/index";
import { profileDigest } from "../src/workspace-apps/visits/profiles";
import { executionsSandbox } from "./executions-app";
import { file } from "./places-app";
import { answered, by, caught, code, outsideService, type TestedApp, testedApp } from "./tested-app";

setDefaultTimeout(120_000);
const sandbox = executionsSandbox();
const service = outsideService();
afterAll(async () => {
  await sandbox.close();
  await service.stop();
});
let t: TestedApp;
beforeEach(async () => {
  service.seen.length = 0;
  // The live app's Listener would move by itself where a busy computer lets its lease of 20 s pass.
  t = await testedApp(sandbox, { outside: service.outside, deps: { leaseMs: 3_600_000 } });
  t.computer.does = ({ verb }) => (verb === "screenshot" ? t.computer.makes("a.png", "png") : { value: null });
});
afterEach(() => t.close());

const visits = (what: string, asked: object) =>
  `return (await fetch("${PLATFORM_URL}/visits/${what}", { method: "POST", body: ${JSON.stringify(
    JSON.stringify({ visit: crypto.randomUUID(), ...asked }),
  )} })).status`;

/** All that the code of a test asks, by the names and ids of what is LIVE, and what it hears. */
const ASKS: [string, unknown][] = [
  // Its tables, by their own names.
  [`return (await ctx.sql.exec('select what from "' + LIVE.schema + '".notes')).rows`, { code: "sql_refused" }],
  [`await ctx.sql.exec('delete from "' + LIVE.schema + '".notes')`, { code: "sql_refused" }],
  [`await ctx.sql.exec("delete from notes"); await ctx.sql.exec("insert into notes (what) values ('test')")`, {}],
  [`await ctx.sql.exec("set role postgres")`, { code: "sql_refused" }],
  // Its files, at the same paths.
  [`return (await ctx.files.list("")).files`, { gave: [] }],
  [`return ctx.files.stat("kept/a.txt")`, { gave: null }],
  [`await ctx.files.write("kept/a.txt", "test"); await ctx.files.move("kept/a.txt", "kept/b.txt")`, {}],
  [`await ctx.files.deletePrefix("kept/")`, {}],
  [`await ctx.files.pack({ to: "z.zip", from: ["z"] })`, { code: "ENOENT" }],
  [
    `await ctx.needs.papers.copy(LIVE.paper, "paper.txt"); return (await ctx.files.read("paper.txt")).text()`,
    { gave: "bytes" },
  ],
  // What it posted, told and made.
  [`await ctx.needs.desk.edit(LIVE.post, { text: "Mine" })`, { name: "TypeError" }],
  [`await ctx.needs.desk.delete(LIVE.post)`, { name: "TypeError" }],
  [`await ctx.needs.desk.post({ text: "Test @everyone" })`, {}],
  [`await ctx.notifications.resolve("month")`, {}],
  [`await ctx.notifications.raise({ key: "month", to: "audience", title: "Test", waits: true })`, {}],
  [`await ctx.makes.pages.update(LIVE.page, { text: "Mine" })`, { name: "TypeError" }],
  [`await ctx.makes.pages.delete(LIVE.page)`, { name: "TypeError" }],
  [`await ctx.makes.files.delete(LIVE.made)`, { name: "TypeError" }],
  [`await ctx.makes.pages.create({ title: "Test page", text: "Test" })`, {}],
  // What runs by itself.
  [`return ctx.durable.sleeps.get(LIVE.sleeps)`, { gave: null }],
  [`return (await ctx.durable.sleeps.list()).executions`, { gave: [] }],
  [`await ctx.durable.sleeps.cancel(LIVE.sleeps)`, { code: "not_running" }],
  [`await ctx.durable.waits.send({ id: LIVE.waits }, "answer", 1)`, { code: "not_running" }],
  [`await ctx.durable.sleeps.start({})`, {}],
  [`await ctx.listeners.line.stop()`, {}],
  [`await ctx.listeners.line.send({ mine: true })`, { code: "not_running" }],
  // The accounts people connected, which it may use and not end.
  [`await ctx.accounts.shop.get()`, {}],
  [`await ctx.accounts.shop.needsReconnect()`, {}],
  [`return ctx.accounts.shops.list()`, { gave: [{ key: "north", state: "connected" }] }],
  [`await ctx.accounts.shops.get("north")`, {}],
  [`await ctx.accounts.shops.get("south")`, { code: "not_bound" }],
  [`await ctx.accounts.shops.needsReconnect("north", "Over")`, {}],
  [`await ctx.accounts.shops.remove("north")`, {}],
  [`await ctx.webhooks.hook.url()`, { code: "not_bound", reason: "test" }],
  // Outside, by a socket that a test can't have more of than the app.
  [`const socket = await ctx.openSocket("wss://nowhere.example.com/live")`, { code: "host_not_approved" }],
  [`await fetch("https://api.example.com/pay", { method: "POST", body: "1" })`, {}],
  [`await ctx.files.write("a.png", "png"); return typeof (await ctx.files.show("a.png")).ref`, { gave: "string" }],
  // A browser is a Step's to open. Run in one, it opens on the computer the app's opens on, with profiles of the test's own.
  [`await ctx.needs.site.open()`, { name: "TypeError" }],
  [`await ctx.needs.site.deleteProfile("client-1")`, {}],
  // Nor does it take a file from one, or hand one to it, by asking the platform itself.
  [visits("file", { verb: "screenshot", nth: 0 }), { gave: 400 }],
  [visits("upload", { target: "#file", path: "kept/a.txt" }), { gave: 400 }],
  // Nor does it call people to one.
  [visits("hand", { to: "desk", doing: "Look", nth: 0 }), { gave: 400 }],
  // Nor does it lend an agent, or leave to a person, the page that the app's own code has open.
  [`await ctx.needs.helper.assign({ brief: "Look", visit: LIVE.visit })`, { name: "TypeError" }],
  [`await ctx.needs.site.resume(LIVE.visit)`, { name: "TypeError" }],
  // The workspace, as the app reads it.
  [`return (await ctx.needs.desk.history()).messages.map((one: Any) => one.text)`, { gave: ["Live"] }],
  [`return (await ctx.workspace.search("Live")).length > 0`, {}],
  [`return (await ctx.workspace.people()).length`, { gave: 1 }],
];
/** What only a Step may ask, of the browser that the live app has open and of its own. */
const IN_A_STEP: [string, unknown][] = [
  [`return ctx.needs.helper.assign({ brief: "Look", visit: LIVE.visit })`, { code: "visit_expired" }],
  [`await ctx.needs.site.resume(LIVE.visit)`, { code: "visit_expired" }],
  [
    `await fetch("${PLATFORM_URL}/visits/hand", { method: "POST",
      body: JSON.stringify({ visit: LIVE.visit, to: "desk", doing: "Look", nth: 0 }) })`,
    { code: "visit_expired" },
  ],
  [
    `const visit = await ctx.needs.site.open(); return typeof (await visit.handTo("desk", { doing: "Look" })).handOff`,
    { gave: "string" },
  ],
  [
    `const visit = await ctx.needs.site.open(); return typeof (await visit.handTo("keeper", { doing: "Look" })).handOff`,
    { gave: "string" },
  ],
  [
    `const visit = await ctx.needs.site.open(); const kept = await visit.keep();
    return (await ctx.needs.helper.assign({ brief: "Look", visit: kept })).visit === kept`,
    { gave: true },
  ],
];
for (const [text] of [...ASKS, ...IN_A_STEP]) caught(text);
const IN_STEP = `const visit = await ctx.needs.site.open({ profile: "client-1" });
  await visit.goto("https://shop.example.com/");
  await visit.screenshot({ to: "kept/a.txt" });
  await visit.keep()`;
const ALL = code([...ASKS, [IN_STEP]].map(([text]) => `await (async () => { ${caught(text)} })();`).join("\n"));
const KEEPS_OPEN = code("return (await ctx.needs.site.open()).keep()");
const LIVE_THINGS = code(`
  await ctx.sql.exec("insert into notes (what) values ('live')");
  await ctx.files.write("kept/a.txt", "live");
  await ctx.notifications.raise({ key: "month", to: "audience", title: "Live" });
  await ctx.needs.desk.history();
  return [await ctx.needs.desk.post({ text: "Live" }), await ctx.makes.pages.create({ title: "Live page", text: "Live" }),
    await ctx.makes.files.create({ file: "kept/a.txt" })];`);
const LATE = caught(`await fetch("https://api.example.com/slow");
  const tries = [() => ctx.sql.exec("insert into notes (what) values ('late')"), () => ctx.files.write("late.txt", "late"),
    () => ctx.needs.desk.post({ text: "Late" }), () => ctx.notifications.raise({ key: "late", to: "audience", title: "Late" }),
    () => ctx.durable.sleeps.start({}), () => fetch("https://api.example.com/late", { method: "POST" })];
  const heard = [];
  for (const one of tries) heard.push(await one().then(() => "done", (error: Any) => error.code ?? String(error)));
  return heard`);

type Row = Record<string, unknown>;
/** Every row of the server's tables and of the live app's own, by its table. */
async function everyRow(): Promise<Map<string, string[]>> {
  const { db } = t.f;
  const tables = rowsOf<{ schema: string; name: string }>(
    await db.execute(sql`select n.nspname as schema, c.relname as name from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and (n.nspname = 'public' or n.nspname like 'app\\_%') order by 1, 2`),
  );
  const all = new Map<string, string[]>();
  for (const { schema: of, name } of tables) {
    const from = sql.raw(`"${of}"."${name}"`);
    const rows = rowsOf<{ row: unknown }>(await db.execute(sql`select to_jsonb(r) as row from ${from} r`));
    all.set(
      `${of}.${name}`,
      rows.map(({ row }) => JSON.stringify(row)),
    );
  }
  return all;
}
type Moved = { table: string; sign: "+" | "-"; row: Row };
/** What is in one and not in the other, both ways. */
function moved(before: Map<string, string[]>, after: Map<string, string[]>) {
  const out: Moved[] = [];
  for (const table of new Set([...before.keys(), ...after.keys()])) {
    const [was, is] = [before.get(table) ?? [], after.get(table) ?? []];
    const [had, has] = [new Set(was), new Set(is)];
    for (const row of is) if (!had.has(row)) out.push({ table, sign: "+", row: JSON.parse(row) });
    for (const row of was) if (!has.has(row)) out.push({ table, sign: "-", row: JSON.parse(row) });
  }
  return out;
}

/** What the live app has when the test begins: one of all it can have. */
async function liveThings() {
  const { l } = t;
  const [post, page, made] = await l.call("act", { code: LIVE_THINGS });
  t.computer.atOnce = 20;
  const [sleeps, waits] = [await l.start("sleeps"), await l.start("waits")];
  await l.start("steps", KEEPS_OPEN);
  await l.settle();
  await l.tick();
  await l.up();
  await l.work();
  const [visit] = await t.f.db.select().from(schema.workspaceAppVisits);
  const paper = await file(t.f, { folderId: t.papers, title: "paper.txt" });
  return { post: post.id, page: page.id, made: made.id, sleeps, waits, paper: paper.id, visit: visit?.id };
}

test("whatever the code of a test asks, nothing of the live app's, the workspace's or anybody's moved", async () => {
  const live = await liveThings();
  await t.next();
  const [liveSchema] = rowsOf<{ name: string }>(
    await t.f.db.execute(sql`select nspname as name from pg_namespace where nspname like 'app\\_%'`),
  );
  // Its row, its tables and its first run, which are a test's to have.
  await t.test({ run: "tool", name: "notes" });
  await t.l.settle();
  await quiet();
  const [kept, before] = [await blobs(), await everyRow()];
  const names = { ...live, schema: liveSchema?.name };
  const heard: [string, unknown][] = [];
  for (const [text] of ASKS) heard.push([text, answered(await t.act(by(caught(text), names)))]);
  expect(heard).toMatchObject(ASKS);
  // Run by itself as well, in a Step and in what comes from outside.
  await t.test({ run: "tool", name: "start", input: { name: "steps", input: by(ALL, names) } });
  await t.test({ run: "message", name: "desk", message: { text: by(ALL, names) } });
  const inStep: string[] = [];
  for (const [text] of IN_A_STEP) {
    const input = { name: "steps", input: by(caught(text), names) };
    inStep.push(answered(await t.test({ run: "tool", name: "start", input })).id);
  }
  await t.l.settle();
  await t.l.work();
  const did = await t.f.db.select().from(schema.workspaceAppExecutions);
  const came = inStep.map((id, i) => [IN_A_STEP[i]?.[0], JSON.parse(String(did.find((one) => one.id === id)?.result))]);
  expect(came).toMatchObject(IN_A_STEP);
  for (const act of ["start", "restart", "stop"]) await t.test({ run: "listener", name: "line", act });
  for (let i = 0; i < 3; i++) await t.l.tick();
  await t.query("delete from notes; insert into notes (what) values ('by hand')");
  await t.query(`delete from "${liveSchema?.name}".notes`);
  await quiet();

  const { workspaceApps, workspaceAppDatabases, workspaceAppExecutions, workspaceAppHandOffs, workspaceAppListeners } =
    schema;
  const { db } = t.f;
  const [its] = await db.select().from(workspaceApps).where(isNotNull(workspaceApps.testOf));
  const id = its?.id as string;
  const [database] = await db.select().from(workspaceAppDatabases).where(eq(workspaceAppDatabases.appId, id));
  const own = new Set([
    ...[id, String(database?.id)],
    ...(await db.select().from(workspaceAppExecutions).where(eq(workspaceAppExecutions.appId, id))).map(
      (one) => one.id,
    ),
    ...(await db.select().from(workspaceAppListeners).where(eq(workspaceAppListeners.appId, id))).map((one) => one.id),
    ...(await db.select().from(workspaceAppHandOffs).where(eq(workspaceAppHandOffs.appId, id))).map((one) => one.id),
  ]);
  const itsOwn = ({ table, row }: Moved) => {
    if (!/^public\.(?:workspace_app|outbox)/.test(table))
      return table.startsWith("app_") && !table.startsWith(`${liveSchema?.name}.`);
    const { appId, handOff } = (row.payload ?? {}) as Row;
    return [row.app_id, row.execution_id, row.listener_id, row.id, appId, handOff].some((one) => own.has(String(one)));
  };
  // What the agent that tries it leaves, the meters, which count a test as the app's use, the date a build is kept to, and
  // that a browser went to a real site, which is written down as a test's.
  const meant = ({ table, row }: Moved) =>
    /^public\.(?:agent_run_steps|workspace_app_(?:usage|read)_days)$/.test(table) ||
    (table === "public.audit_log" && row.action === "tool.call") ||
    (table === "public.audit_log" && row.action === "workspace_app.visit" && (row.details as Row).test === true) ||
    (table === "public.workspace_app_versions" && row.number === 2);
  const rest = moved(before, await everyRow()).filter((one) => !itsOwn(one) && !meant(one));
  expect(rest.map(({ table, sign, row }) => `${sign} ${table} ${JSON.stringify(row)}`)).toEqual([]);
  const now = await blobs();
  // On the computer it had browsers and profiles by its own id alone.
  expect(t.computer.commands.map(({ verb }) => verb)).toContain("goto");
  expect(t.computer.profiles).toContain(profileDigest({ id }, "client-1"));
  expect(t.computer.profiles).not.toContain(profileDigest(t.l.app, "client-1"));
  expect(new Set(t.computer.lets.map(({ app }) => app))).toEqual(new Set([id]));
  expect([
    kept.filter((key) => !now.includes(key)),
    now.filter((key) => !kept.includes(key) && !key.includes(id)),
  ]).toEqual([[], []]);
});

test("what still runs as a test ends writes nothing more, neither in it nor in the app", async () => {
  await t.next();
  await t.test({ run: "tool", name: "notes" });
  await quiet();
  const kept = await blobs();
  const late = t.act(LATE);
  await t.l.until(() => service.seen.some(({ path }) => path === "/slow"), "the call");
  await makeVersionLive(t.deps as never, t.l.asking, { version: 2, live: 1 });
  service.go();
  const told = await late;
  // Each second whatever still runs of it is cut off: that may come before its next question, or after the last.
  if (told.isError) expect(told.content).toContain("The test ended while it ran");
  else expect(answered(told)).toEqual({ gave: Array(6).fill("stopping") });
  await quiet();
  const { db } = t.f;
  expect(service.seen.map(({ path }) => path)).toEqual(["/slow"]);
  expect(await t.l.notes()).toEqual([]);
  expect(await db.$count(schema.workspaceAppExecutions)).toBe(0);
  const written = await db.select({ what: schema.workspaceAppTestRecords.what }).from(schema.workspaceAppTestRecords);
  expect(written.filter(({ what }) => what !== "run")).toEqual([]);
  expect((await blobs()).filter((key) => !kept.includes(key))).toEqual([]);
});

/** All that the live app and the workers had to do is done. */
async function quiet() {
  await t.l.settle();
  await t.l.tick();
  await t.l.work();
  await Bun.sleep(1500);
  await (t.deps.outbound as AppOutbound).settled();
}
async function blobs(): Promise<string[]> {
  const { store } = await t.f.artifactDeps.blobs.forOrg(t.f.org.id);
  return store.list("", 10_000);
}
