/** What Workspace apps use, counted, and the two limits a workspace may have for them (ADR 0413 §2 to §6). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createFakeAppSandbox, type FakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, type Database, eq, isNull, like, schema, sql } from "@agenteschat/db";
import {
  type AppUse,
  addUse,
  appUsage,
  changeAppState,
  countsOf,
  createAppMeter,
  createAppUsage,
  createWorkspaceApp,
  drainOutbox,
  forgetAppUsage,
  managedApps,
  orgMeters,
  readAppBytes,
  removeWorkspaceApp,
  setAppsOn,
  setOrgLimits,
  settleComputing,
  sweepAppPauses,
  tellOfLimit,
  workspaceAppsUsage,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";
import { addMember, type Fixture, setup } from "./fixtures";

const { auditLog, notifications, workspaceApps, workspaceAppUsageDays: days } = schema;

const DAY = 86_400_000;
/** Noon of a day of its own, for what turns with it. */
const NOON = new Date("2027-03-10T12:00:00Z");
const TODAY = "2027-03-10";

let f: Fixture;
let ana: string;
const NONE = {
  ...{ members: null, membersMax: null, payerUserId: null, storageBytes: null, uploadBytesPerDay: null },
  platformUsdPerMonth: null,
};
const limits = (its: { apps?: number | null; appSecondsPerDay?: number | null }) =>
  setOrgLimits(f.db, f.org.id, { ...NONE, ...its });
/** Every count that is kept, by its name. */
const counted = async (appId?: string, db: Database = f.db) =>
  Object.fromEntries(
    (
      await db
        .select()
        .from(days)
        .where(appId ? eq(days.appId, appId) : undefined)
    ).map(({ measure, word, amount }) => [[measure, word].filter(Boolean).join(" "), amount]),
  );
const inbox = async (userId: string) =>
  (
    await f.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.doneAt)))
      .orderBy(notifications.id)
  ).filter(({ kind }) => kind.startsWith("workspace_app"));
const makes = async (handle: string, name = handle) => {
  const [row] = await f.db
    .insert(workspaceApps)
    .values({ orgId: f.org.id, handle, name, ownerUserId: ana })
    .returning();
  return row as typeof workspaceApps.$inferSelect;
};
const computed = (app: { id: string }, seconds: number, day = TODAY): AppUse => ({
  ...{ orgId: f.org.id, appId: app.id, day, measure: "cpu_ms" },
  amount: seconds * 1000,
});

describe("what the App sandbox counts", () => {
  let sandbox: FakeAppSandbox;
  beforeEach(async () => {
    f = await setup();
    ana = (await addMember(f.db, f.org.id, "member", "Ana")).id;
    sandbox = createFakeAppSandbox();
  });
  afterEach(async () => {
    await sandbox.close();
    await f.close();
  });

  test("of the memory its processes held, a day keeps the most, and no person's screen counts it", async () => {
    const { id: appId } = await makes("orders");
    const app = { orgId: f.org.id, appId };
    const usage = createAppUsage({ db: f.db, appSandbox: sandbox });
    for (const held of [30_000_000, 90_000_000, 50_000_000]) {
      sandbox.compute(app, 10, held);
      await usage.tick();
    }
    expect(await counted()).toEqual({ cpu_ms: 30, memory: 90_000_000 });
    const today = new Date().toISOString().slice(0, 10);
    const counts = await countsOf(f.db, { ...app, from: today, to: today });
    expect(counts.map(({ measure }) => measure)).toEqual(["cpu_ms"]);
  });

  test("each second is added once, with two servers that ask, one that ends in between, and a sandbox that restarts", async () => {
    const app = { orgId: f.org.id, appId: (await makes("orders")).id };
    const server = (appSandbox: Pick<FakeAppSandbox, "used"> = sandbox) => createAppUsage({ db: f.db, appSandbox });
    /** One that has its answer in hand, and is held there until the other added the same. */
    const added = Promise.withResolvers<void>();
    const inHand = Promise.withResolvers<void>();
    const slow = server({
      async used(kept) {
        const batch = await sandbox.used(kept);
        inHand.resolve();
        await added.promise;
        return batch;
      },
    });
    const other = server();
    sandbox.compute(app, 1200);
    const held = slow.tick();
    await inHand.promise;
    await other.tick();
    // More came after the batch that is out: it isn't in what the slow one holds.
    sandbox.compute(app, 300);
    added.resolve();
    await held;
    expect(await counted()).toEqual({ cpu_ms: 1200 });
    await Promise.all([other.tick(), slow.tick()]);
    await Promise.all([other.tick(), slow.tick()]);
    expect(await counted()).toEqual({ cpu_ms: 1500 });

    // One that ends as it writes keeps neither the seconds nor their number.
    sandbox.compute(app, 50);
    const ends = { transaction: () => Promise.reject(new Error("the server ended")) } as unknown as Database;
    await createAppUsage({ db: ends, appSandbox: sandbox })
      .tick()
      .catch(() => {});
    expect(await counted()).toEqual({ cpu_ms: 1500 });
    // Another start of a server, which knows of no batch.
    await server().tick();
    await server().tick();
    expect(await counted()).toEqual({ cpu_ms: 1550 });

    // The App sandbox restarts, and its numbers begin again at one: what nobody had asked for is lost with it.
    sandbox.compute(app, 7);
    sandbox.down();
    await other.tick();
    sandbox.up();
    sandbox.compute(app, 100);
    await other.tick();
    await slow.tick();
    expect(await counted()).toEqual({ cpu_ms: 1650 });
  });

  test("its starts and its kills by reason, of a workspace that is there, and nothing that is no count", async () => {
    const { id: appId } = await makes("orders");
    const app = { orgId: f.org.id, appId };
    const gone = { orgId: crypto.randomUUID(), appId };
    const used = async () => ({
      boot: "one",
      batch: 1,
      apps: [
        { ...app, cpuMs: 10, starts: 2, kills: { memory: 1, computing: 3, "words of its own": 9 } },
        { ...gone, cpuMs: 99, starts: 9, kills: {} },
        { orgId: f.org.id, appId: "no id", cpuMs: 99, starts: 9, kills: {} },
        { ...app, cpuMs: Number.NaN, starts: -4, kills: {} },
      ],
    });
    await createAppUsage({ db: f.db, appSandbox: { used } as never }).tick();
    expect(await counted()).toEqual({ cpu_ms: 10, starts: 2, "kills memory": 1, "kills computing": 3 });
  });

  test("what a server counts by itself is kept by the day, waits for a database that is away, and holds up nobody", async () => {
    const app = { id: (await makes("orders")).id, orgId: f.org.id };
    let isAway = true;
    const db = {
      transaction: (run: never) => (isAway ? Promise.reject(new Error("away")) : f.db.transaction(run)),
    } as unknown as Database;
    let now = NOON;
    const meter = createAppMeter({ db, now: () => now });
    meter.count(app, "calls", 2, "page");
    await meter.flush();
    expect(await counted()).toEqual({});
    now = new Date(NOON.getTime() + DAY);
    meter.count(app, "calls", 1, "page");
    meter.refused(app, { code: "app_error" });
    meter.refused(app, { code: "host_not_approved", what: "api.example.com" });
    isAway = false;
    await meter.flush();
    await meter.flush();
    const kept = await f.db.select().from(days).orderBy(days.day, days.measure);
    expect(kept.map(({ day, measure, word, amount }) => [day, measure, word, amount])).toEqual([
      ["2027-03-10", "calls", "page", 2],
      ["2027-03-11", "calls", "page", 1],
      // No host's name.
      ["2027-03-11", "refusals", "host_not_approved", 1],
    ]);
  });
});

describe("a workspace's computing a day", () => {
  let now: Date;
  let apps: Awaited<ReturnType<typeof makes>>[];
  const settle = () => settleComputing({ db: f.db, pubsub: f.pubsub, now: () => now }, f.org.id);
  const sweep = () => sweepAppPauses({ db: f.db, pubsub: f.pubsub, now: () => now });
  const use = async (app: { id: string }, seconds: number, day?: string) => {
    await addUse(f.db, [computed(app, seconds, day)]);
    await settle();
  };
  const said = async (userId = f.owner.id) =>
    (await inbox(userId)).map(({ kind, latest }) => {
      const { reason, names } = latest as { reason?: string; names?: string[] };
      return [kind.slice("workspace_app_".length), reason, names?.join(", ")].filter(Boolean).join(" ");
    });
  const until = async () =>
    (await f.db.query.organizations.findFirst({ where: eq(schema.organizations.id, f.org.id) }))?.appsPausedUntil;
  beforeEach(async () => {
    setAppsOn(true);
    f = await setup();
    ana = (await addMember(f.db, f.org.id, "member", "Ana")).id;
    now = NOON;
    apps = [await makes("orders", "Orders"), await makes("stock", "Stock"), await makes("rota", "Rota")];
    apps.push(await makes("quiz", "Quiz"));
  });
  afterEach(async () => {
    setAppsOn(false);
    await f.close();
  });
  const at = (n: number) => apps[n] as (typeof apps)[number];

  test("with no limit nothing is paused and nobody is told, however much it is", async () => {
    await use(at(0), 1_000_000);
    await sweep();
    expect(await until()).toBeNull();
    expect(await said()).toEqual([]);
    const usage = await workspaceAppsUsage(f.db, { orgId: f.org.id, userId: f.owner.id }, now);
    expect(usage).toMatchObject({ apps: { count: 4, limit: null }, computing: { today: 1_000_000, limit: null } });
  });

  test("at 80% whoever manages apps is told, once, with the three that used most", async () => {
    await limits({ appSecondsPerDay: 100 });
    await use(at(0), 10);
    await use(at(1), 30);
    await use(at(2), 5);
    await use(at(3), 34);
    expect(await said()).toEqual([]);
    await use(at(2), 1);
    expect(await said()).toEqual(["computing Quiz, Stock, Orders"]);
    await use(at(2), 1);
    await settle();
    await sweep();
    expect(await said()).toHaveLength(1);
    expect(await said(ana)).toEqual([]);
    expect(await until()).toBeNull();
    // Put away is put away, and what they say of a raised limit's 80% was said today.
    await f.db.update(notifications).set({ doneAt: new Date(), doneByUser: true });
    await use(at(2), 1);
    expect(await said()).toEqual([]);
    now = new Date(NOON.getTime() + DAY);
    await use(at(0), 85, "2027-03-11");
    expect(await said()).toEqual(["computing Orders"]);
  });

  test("at the limit every app pauses until midnight in UTC, which ends by itself as the day turns", async () => {
    await limits({ appSecondsPerDay: 100 });
    await use(at(0), 85);
    await use(at(1), 15);
    expect(await until()).toEqual(new Date("2027-03-11T00:00:00Z"));
    // The one takes the other's place.
    expect(await said()).toEqual(["paused computing"]);
    const read = await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id });
    expect(read.map(({ standing }) => standing.reason)).toEqual(Array(4).fill("computing"));
    now = new Date("2027-03-11T00:00:30Z");
    await sweep();
    expect(await until()).toBeNull();
    expect(await said()).toEqual([]);
    const audited = await f.db.select().from(auditLog).where(like(auditLog.action, "workspace_app.computing%"));
    expect(audited.map(({ action }) => action)).toEqual([
      "workspace_app.computing_reached",
      "workspace_app.computing_over",
    ]);
  });

  test("the notice of the day before goes as the day turns, with nothing used since", async () => {
    await limits({ appSecondsPerDay: 100 });
    await use(at(0), 85);
    expect(await said()).toHaveLength(1);
    now = new Date("2027-03-11T00:00:30Z");
    await sweep();
    expect(await said()).toEqual([]);
  });

  test("raised before then they go on at once, and a limit set under what is used already holds from there", async () => {
    await use(at(0), 100);
    await limits({ appSecondsPerDay: 50 });
    await settle();
    expect(await until()).not.toBeNull();
    await limits({ appSecondsPerDay: 1000 });
    await settle();
    expect(await until()).toBeNull();
    expect(await said()).toEqual([]);
    await limits({ appSecondsPerDay: 0 });
    // A server that ended before it settled: the minute does.
    await sweep();
    expect(await until()).not.toBeNull();
    await limits({ appSecondsPerDay: null });
    await sweep();
    expect(await until()).toBeNull();
  });

  test("an app that is deleted doesn't give its seconds back", async () => {
    await limits({ appSecondsPerDay: 100 });
    await use(at(0), 60);
    await f.db.delete(workspaceApps).where(eq(workspaceApps.id, at(0).id));
    await use(at(1), 40);
    expect(await until()).not.toBeNull();
    // It has no name to say any more.
    const { most, computing } = await workspaceAppsUsage(f.db, { orgId: f.org.id, userId: f.owner.id }, now);
    expect(most).toMatchObject([{ name: "Stock", seconds: 40 }]);
    expect(computing).toMatchObject({ today: 100, limit: 100, pausedUntil: new Date("2027-03-11T00:00:00Z") });
  });

  test("the operator reads both meters", async () => {
    await addUse(f.db, [computed(at(0), 12, new Date().toISOString().slice(0, 10))]);
    expect(await orgMeters(f.db, f.org.id)).toMatchObject({ apps: 4, appSecondsToday: 12 });
  });
});

describe("how many apps a workspace may have", () => {
  beforeEach(async () => {
    setAppsOn(true);
    f = await setup();
    ana = (await addMember(f.db, f.org.id, "member", "Ana")).id;
  });
  afterEach(async () => {
    setAppsOn(false);
    await f.close();
  });
  const make = (name: string, ownerUserId = ana) =>
    createWorkspaceApp(f.db, { orgId: f.org.id, name, ownerUserId, agentId: f.agent.id });
  const act = (app: string, what: "archive" | "restore" | "pause") =>
    changeAppState({ db: f.db }, { orgId: f.org.id, userId: f.owner.id, app }, what);

  test("at the limit no other is made or restored, and those that are there stay as they are", async () => {
    await make("One");
    await make("Two");
    await make("Three");
    // Under what is there already.
    await limits({ apps: 2 });
    await act("two", "pause");
    const refused = { code: "workspace_app.apps_limit", params: { count: 3, limit: 2 } };
    await expect(make("Four", f.owner.id)).rejects.toMatchObject(refused);
    // Paused counts, and Archived doesn't.
    await act("one", "archive");
    await expect(make("Four")).rejects.toMatchObject({ ...refused, params: { count: 2, limit: 2 } });
    await act("two", "archive");
    await make("Four");
    await expect(act("one", "restore")).rejects.toMatchObject({ code: "workspace_app.apps_limit" });
    await limits({ apps: null });
    await act("one", "restore");
    await make("Five", f.owner.id);
  });
});

describe("an app that runs", () => {
  const INDEX = `${PRELUDE.replace(
    "const tools = {",
    `const tools = {
  long: query({ description: "Too much", input: z.object({}) }, () => "x".repeat(6_000_000)),
  look: query({ description: "Looks outside", input: z.object({ host: z.string() }) },
    async (_, { host }) => (await fetch("https://" + host + "/")).status),`,
  ).replace('language: "en",', 'language: "en", hosts: [{ host: "api.example.com" }],')}
export default app({ work: durable({ input: any }, (step) => step.do("notes", (ctx: Any) => note(ctx, "done"))) });
`;
  const sandbox = executionsSandbox();
  afterAll(() => sandbox.close());
  let a: ExecutionsApp;
  beforeEach(async () => {
    a = await executionsApp(
      sandbox,
      { "index.ts": INDEX, ...TABLES },
      {
        resolve: async () => [{ address: "93.184.216.34", family: 4 }],
        request: (() => {
          throw Object.assign(new Error("no way there"), { code: "ECONNREFUSED" });
        }) as never,
      },
    );
    f = a.f;
  });
  afterEach(() => a.close());
  const flush = () => a.appSandbox.meter.flush();
  const told = () =>
    drainOutbox(f.db, {
      "workspace_app.limit_met": ({ payload }) => tellOfLimit({ db: f.db, pubsub: f.pubsub }, a.app, payload),
    });

  test("its calls by who called, builds, requests outside, executions and refusals are counted", async () => {
    await flush();
    const before = await counted(a.app.id);
    expect(before).toMatchObject({ builds: 1 });
    await a.call("notes");
    await a.start("work");
    await a.settle();
    await a.call("look", { host: "api.example.com" }).catch(() => {});
    await a.call("look", { host: "other.example.com" }).catch(() => {});
    await a.call("long").catch(() => {});
    await a.call("notes", { what: "x".repeat(3_000_000) }).catch(() => {});
    await flush();
    const after = await counted(a.app.id);
    expect(after).toMatchObject({
      "calls page": 5,
      "calls execution": 3,
      outside: 1,
      executions: 1,
      "refusals host_not_approved": 1,
      "refusals answer_too_large": 1,
      "refusals message_too_large": 1,
    });
    expect(JSON.stringify(after)).not.toContain("example.com");
  });

  test("its owner is told of each limit it met, once a day, and of nothing else that was refused", async () => {
    await a.call("long").catch(() => {});
    await a.call("long").catch(() => {});
    await a.call("look", { host: "other.example.com" }).catch(() => {});
    await flush();
    await told();
    await a.call("long").catch(() => {});
    await flush();
    await told();
    expect(await inbox(f.owner.id)).toMatchObject([
      {
        kind: "workspace_app_limit",
        waiting: false,
        source: { workspaceAppId: a.app.id, label: "Long work" },
        latest: { reason: "answer_too_large" },
      },
    ]);
  });

  test("its owner and whoever manages apps read its counts, and nobody else", async () => {
    await a.call("notes");
    await flush();
    const today = new Date().toISOString().slice(0, 10);
    const older = new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10);
    const its = { orgId: f.org.id, appId: a.app.id };
    await addUse(f.db, [
      { ...its, day: today, measure: "cpu_ms", amount: 2500 },
      { ...its, day: older, measure: "cpu_ms", amount: 1000 },
      { ...its, day: older, measure: "calls", word: "page", amount: 4 },
      { ...its, day: "2020-01-01", measure: "calls", word: "page", amount: 400 },
    ]);
    await readAppBytes(f.db);
    const { computing, counts, bytes } = await appUsage(f.db, a.asking);
    expect(computing).toHaveLength(30);
    expect(computing.at(-1)).toEqual({ day: today, seconds: 2.5 });
    expect(computing.at(-4)).toEqual({ day: older, seconds: 1 });
    expect(counts).toContainEqual({ measure: "calls", word: "page", today: 1, total: 5 });
    expect(bytes.source).toBeGreaterThan(0);
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await expect(appUsage(f.db, { ...a.asking, userId: bia.id })).rejects.toMatchObject({
      code: "workspace_app.not_found",
    });
    await expect(workspaceAppsUsage(f.db, { orgId: f.org.id, userId: bia.id })).rejects.toThrow();
  });

  test("a day's bytes are the last that were read of it, and days go after 400", async () => {
    const its = { orgId: f.org.id, appId: a.app.id };
    await readAppBytes(f.db, NOON);
    const [first] = await f.db
      .select()
      .from(days)
      .where(and(eq(days.measure, "bytes"), eq(days.word, "source")));
    await f.db.update(schema.workspaceAppFiles).set({ size: sql`${schema.workspaceAppFiles.size} + 10` });
    const files = await f.db.$count(schema.workspaceAppFiles);
    await readAppBytes(f.db, NOON);
    expect(await counted(a.app.id)).toMatchObject({ "bytes source": (first?.amount ?? 0) + 10 * files });
    await f.db.delete(days);
    await addUse(f.db, [
      { ...its, day: "2026-02-03", measure: "calls", word: "page", amount: 1 },
      { ...its, day: "2026-02-02", measure: "calls", word: "agent", amount: 1 },
    ]);
    await forgetAppUsage(f.db, NOON);
    expect(await counted()).toEqual({ "calls page": 1 });
  });

  test("what a workspace's day held stays as the app is deleted", async () => {
    await addUse(f.db, [{ orgId: f.org.id, appId: a.app.id, day: TODAY, measure: "cpu_ms", amount: 5 }]);
    await removeWorkspaceApp({ ...a.deps, pubsub: f.pubsub }, a.app);
    expect(await counted(a.app.id)).toMatchObject({ cpu_ms: 5 });
  });
});
