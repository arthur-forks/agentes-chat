/** What a Workspace app tells people itself (ADR 0409 §11): raised by an app's real code on the fakes, to the inbox. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  APP_NOTICES_INFORM_A_DAY,
  APP_NOTICES_WAIT_A_DAY,
  createFakePushSender,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
  userTopic,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  APP_NOTICE_JOB,
  type AppDatabases,
  type AppExecutions,
  type AppLevel,
  type AppPageDeps,
  type AppStateAct,
  type AppVersionDeps,
  type AppWatchers,
  appAccess,
  appChanged,
  appNoticeCounts,
  appPageRead,
  callFromPage,
  changeAppAccess,
  changeAppState,
  createAppDatabases,
  createAppExecutions,
  createAppWatchers,
  decideReachRequest,
  deliverAppNotice,
  deliverPush,
  drainOutbox,
  EXECUTION_JOB,
  listAudit,
  listNotifications,
  listWaiting,
  listWorkspaceApps,
  markAllNotificationsDone,
  markAllNotificationsRead,
  markNotificationDone,
  markNotificationRead,
  muteApp,
  type NotificationView,
  notify,
  registerPushDevice,
  setAppsOn,
  snoozeNotification,
  submitAppVersion,
  wakeSnoozedNotifications,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { noticeKey } from "../src/workspace-apps/notices/ask";
import { clearKey } from "../src/workspace-apps/notices/deliver";
import { addMember, type Fixture, setup } from "./fixtures";

const INDEX = `import { defineApp, durable, mutation, query, z } from "@agenteschat/app";
type Any = any;
const any = z.any();
export default defineApp({
  name: "Support", description: "Conversations that wait", language: "en",
  tools: {
    raise: mutation({ description: "Raises some", input: z.object({ all: any }) },
      async (ctx: Any, { all }) => { for (const one of all) await ctx.notifications.raise(one); }),
    resolve: mutation({ description: "Resolves one", input: z.object({ key: z.string() }) },
      (ctx: Any, { key }) => ctx.notifications.resolve(key)),
    inRead: query({ description: "Tries to", input: z.object({}) },
      (ctx: Any) => ctx.notifications.raise({ key: "k", to: "audience", title: "No" })),
    start: mutation({ description: "Starts one", input: z.object({}) }, (ctx: Any) => ctx.durable.retried.start({})),
  },
  durable: {
    retried: durable({ input: any }, (step: Any) =>
      step.do("tells", { retries: { limit: 2, delay: "10 seconds" } }, async (ctx: Any) => {
        await ctx.notifications.raise({ key: "step", to: "audience", title: "From a Step", waits: true });
        await ctx.notifications.resolve("step");
        await ctx.notifications.raise({ key: "step", to: "audience", title: "Again", waits: true });
        if (ctx.step.attempt < 2) throw new Error("the outside didn't answer");
      })),
  },
});
`;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppPageDeps & AppVersionDeps;
let executions: AppExecutions;
let databases: AppDatabases;
let push: ReturnType<typeof createFakePushSender>;
let app: { id: string; orgId: string };
let ada: string;
let bruno: string;
let now: Date;
const later = (ms: number) => {
  now = new Date(now.getTime() + ms);
};

beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  // The middle of a day in UTC, ahead of the clock that queues the jobs.
  now = new Date(Math.floor(Date.now() / DAY) * DAY + DAY + 12 * 60 * MINUTE);
  push = createFakePushSender();
  databases = createAppDatabases({
    db: f.db,
    connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    login: null,
    blobs: () => deps.blobs,
    pubsub: f.pubsub,
  });
  await databases.start();
  const blobs = singleStoreResolver(createMemoryBlobStore());
  executions = createAppExecutions({ db: f.db, blobs, appSandbox: sandbox, appDatabases: databases, now: () => now });
  deps = {
    db: f.db,
    blobs,
    appSandbox: {
      ...sandbox,
      build: (build) => {
        built ??= sandbox.build(build);
        return built;
      },
    },
    appDatabases: databases,
    executions: executions.deps,
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
  };
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "support", name: "Support", ownerUserId: f.owner.id })
    .returning();
  app = { id: row?.id as string, orgId: f.org.id };
  const kept = await submitAppVersion(deps, {
    orgId: f.org.id,
    appId: app.id,
    base: null,
    files: source({ "index.ts": INDEX }),
    message: "First",
    by: { userId: f.owner.id },
  });
  if (!kept.ok || !kept.live) throw new Error(JSON.stringify(kept));
  ada = (await addMember(f.db, f.org.id, "member", "Ada")).id;
  bruno = (await addMember(f.db, f.org.id, "member", "Bruno")).id;
  await f.db.update(schema.users).set({ locale: "en" }).where(eq(schema.users.id, ada));
  await letIn(ada);
});
afterEach(async () => {
  setAppsOn(false);
  (deps.watchers as AppWatchers).close();
  await databases.close();
  await f.close();
});

const letIn = (userId: string, level: AppLevel = "use") =>
  f.db.insert(schema.workspaceAppAudience).values({ orgId: app.orgId, appId: app.id, userId, level });
const call = (tool: string, input: unknown = {}) =>
  callFromPage(deps, { orgId: app.orgId, userId: f.owner.id, app: "support" }, { tool, input, watch: false });
/** The jobs that are due, as the workers would do them. */
const work = () =>
  drainOutbox(
    f.db,
    {
      [EXECUTION_JOB]: executions.run,
      [APP_CHANGED_JOB]: ({ payload }) =>
        appChanged({ db: f.db, pubsub: f.pubsub }, app, { state: payload.state === true }),
      [APP_NOTICE_JOB]: ({ payload }) =>
        deliverAppNotice({ db: f.db, pubsub: f.pubsub, now: () => now }, app, String(payload.key)),
      "push.send": async ({ payload }) => {
        await deliverPush({ db: f.db, push, now: () => now }, String(payload.notificationId));
      },
    },
    { now },
  );
const raise = async (...all: object[]) => {
  const answer = await call("raise", { all });
  if (!answer.ok) throw new Error(JSON.stringify(answer.error));
  await work();
};
const resolve = async (key: string) => {
  expect(await call("resolve", { key })).toMatchObject({ ok: true });
  await work();
};
const waits = (key: string, more: object = {}) => ({
  key,
  to: "audience",
  title: `${key} waits`,
  waits: true,
  ...more,
});
const asOwner = () => ({ orgId: app.orgId, userId: f.owner.id, app: "support" });
const informs = (key: string, more: object = {}) => ({ key, to: "audience", title: `About ${key}`, ...more });
const rowsOf = (userId: string) =>
  f.db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.userId, userId),
        eq(schema.notifications.kind, "workspace_app_notice"),
        isNull(schema.notifications.doneAt),
      ),
    )
    .orderBy(schema.notifications.createdAt, schema.notifications.id);
const titles = async (userId: string) => (await rowsOf(userId)).map(({ latest }) => latest.title ?? "more").sort();
const only = async (userId: string) => {
  const rows = await rowsOf(userId);
  expect(rows).toHaveLength(1);
  return rows[0] as (typeof rows)[number];
};
const inbox = { now: () => now };
const read = (userId: string, id: string) => markNotificationRead({ db: f.db, ...inbox }, userId, app.orgId, id, true);
const done = (userId: string, id: string): Promise<NotificationView> =>
  markNotificationDone({ db: f.db, ...inbox }, userId, app.orgId, id, true);

describe("whom it is for", () => {
  test("the audience, its owner among them, one level of it, or one person, with the app's words and its page", async () => {
    await letIn(bruno, "edit");
    await raise(
      informs("all", { line: "Something\nnew", link: "/months/3?tab=late" }),
      informs("edit", { to: { level: "edit" } }),
      informs("one", { to: { person: ada } }),
    );
    expect(await titles(ada)).toEqual(["About all", "About one"]);
    expect(await titles(bruno)).toEqual(["About all", "About edit"]);
    expect(await titles(f.owner.id)).toEqual(["About all", "About edit"]);
    expect((await rowsOf(ada)).find(({ latest }) => latest.title === "About all")).toMatchObject({
      waiting: false,
      source: { workspaceAppId: app.id, label: "Support", appHandle: "support", appRoute: "/months/3?tab=late" },
      latest: { title: "About all", text: "Something new" },
    });
  });

  test("someone beyond the audience is refused until a person approves it, and then gets the words and no link", async () => {
    expect(await call("raise", { all: [waits("x", { to: { person: bruno }, link: "/x" })] })).toMatchObject({
      ok: false,
      error: { code: "needs_approval", what: "Bruno" },
    });
    expect(await call("raise", { all: [waits("x", { to: { person: "nobody" } })] })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    const change = (on: boolean) =>
      changeAppAccess({ db: f.db }, asOwner(), { changes: [], notify: [{ person: bruno, on }] });
    const { request, audience } = await change(true);
    expect([audience.length, request?.pieces]).toEqual([1, [{ id: `notify:${bruno}`, kind: "notify", person: bruno }]]);
    expect(await call("raise", { all: [waits("x", { to: { person: bruno } })] })).toMatchObject({ ok: false });
    await decideReachRequest(deps, { ...asOwner(), request: request?.id as string }, [{ id: `notify:${bruno}` }]);
    await raise(waits("x", { to: { person: bruno }, link: "/x" }), waits("all"));
    const row = await only(bruno);
    expect(row.latest).toEqual({ title: "x waits" });
    expect(row.source).toEqual({ workspaceAppId: app.id, label: "Support" });
    expect((await appAccess(f.db, asOwner())).notifies).toMatchObject([{ id: bruno, name: "Bruno" }]);
    // Whom it is open to needs no approval.
    const asked = await changeAppAccess({ db: f.db }, asOwner(), { changes: [], notify: [{ person: ada, on: true }] });
    expect(asked.request).toBeNull();
    await change(false);
    await work();
    expect(await rowsOf(bruno)).toEqual([]);
    expect(await call("raise", { all: [waits("x", { to: { person: bruno } })] })).toMatchObject({ ok: false });
  });

  test("a link outside the app is refused, and words are cut, on one line and with nothing that hides or reorders", async () => {
    for (const link of [
      "https://example.com",
      "//example.com",
      "/\\example.com",
      "javascript:alert(1)",
      "months",
      "/../../settings/members",
      "/a/%2E%2e/b",
      "/a\\..\\b",
      "/a/.",
    ])
      expect(await call("raise", { all: [informs("x", { link })] })).toMatchObject({ ok: false });
    await raise(informs("x", { title: `a\u202e\u200eb\u200f\u061c\u0007\n${"c".repeat(100)}`, line: "d".repeat(300) }));
    const { latest } = await only(ada);
    expect(latest.title).toHaveLength(80);
    expect(latest.title).toStartWith("ab ccc");
    expect(latest.text).toHaveLength(200);
    // What joins letters, in Persian and in an emoji, is part of the words.
    await raise(informs("x", { title: "می\u200cخواهم 👩\u200d💻" }));
    expect((await only(ada)).latest.title).toBe("می\u200cخواهم 👩\u200d💻");
  });
});

describe("a key", () => {
  test("raised again it updates in place, unread, and saying the same changes nothing", async () => {
    await raise(waits("a"));
    const first = await only(ada);
    await read(ada, first.id);
    await raise(waits("a"));
    expect(await only(ada)).toMatchObject({ id: first.id, readAt: expect.any(Date) });
    later(MINUTE);
    await raise(waits("a", { line: "For an hour" }));
    expect(await only(ada)).toMatchObject({ id: first.id, readAt: null, latest: { text: "For an hour" } });
  });

  test("resolved, it is gone for everyone, whoever left the audience too, and raised after that it is a new one", async () => {
    await letIn(bruno);
    await raise(waits("a"), informs("a:b"));
    const first = (await rowsOf(ada)).find(({ waiting }) => waiting);
    await f.db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.userId, bruno));
    await resolve("a");
    expect(await titles(ada)).toEqual(["About a:b"]);
    expect(await titles(bruno)).toEqual(["About a:b"]);
    await raise(waits("a"));
    const again = (await rowsOf(ada)).find(({ waiting }) => waiting);
    expect(again?.id).not.toBe(first?.id);
  });

  test("the person's done holds while the app says the same, and what it says anew is a new one", async () => {
    await raise(waits("a"));
    const first = await only(ada);
    await done(ada, first.id);
    await raise(waits("a"));
    expect(await rowsOf(ada)).toEqual([]);
    expect(await titles(f.owner.id)).toEqual(["a waits"]);
    await raise(waits("a", { line: "Twice now" }));
    expect((await only(ada)).id).not.toBe(first.id);
  });

  test("resolved, it ends what the person had put away too: raised again in the same words it is news", async () => {
    await raise(waits("a"));
    const first = await only(ada);
    await done(ada, first.id);
    await resolve("a");
    // What it was about has ended: nothing of it comes back by hand.
    await markNotificationDone({ db: f.db, ...inbox }, ada, app.orgId, first.id, false);
    expect(await rowsOf(ada)).toEqual([]);
    await raise(waits("a"));
    await done(ada, (await only(ada)).id);
    // Both before a job ran.
    await call("resolve", { key: "a" });
    await raise(waits("a"));
    expect(await titles(ada)).toEqual(["a waits"]);
  });

  test("a job that is late clears nothing the app raised since", async () => {
    await raise(waits("a"));
    expect(await call("resolve", { key: "a" })).toMatchObject({ ok: true });
    const [old] = await f.db.select().from(schema.workspaceAppNotices);
    await raise(waits("a", { line: "Again" }));
    // As if it had read the older asking before the newer one was written.
    await f.db.insert(schema.workspaceAppNotices).values({ ...(old as NonNullable<typeof old>), asked: randomUUID() });
    expect(await clearKey({ db: f.db }, app, old as NonNullable<typeof old>, [])).toBe(false);
    expect((await only(ada)).latest.text).toBe("Again");
  });

  test("whoever leaves the audience while it is told keeps none of it", async () => {
    await letIn(bruno);
    expect(await call("raise", { all: [waits("a", { link: "/a" })] })).toMatchObject({ ok: true });
    // The audience shrinks, and what follows from that is done, as the first of them is told.
    let left = false;
    const pubsub = {
      ...f.pubsub,
      publish: async (...said: Parameters<typeof f.pubsub.publish>) => {
        if (!left) {
          left = true;
          await f.db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.appId, app.id));
          await appChanged({ db: f.db, pubsub: f.pubsub }, app, {});
        }
        return f.pubsub.publish(...said);
      },
    };
    await deliverAppNotice({ db: f.db, pubsub, now: () => now }, app, noticeKey("a"));
    expect(left).toBe(true);
    expect([await titles(ada), await titles(bruno)]).toEqual([[], []]);
    expect(await titles(f.owner.id)).toEqual(["a waits"]);
  });

  test("raised twice at once, or its job run again, it is one, saying what was asked last", async () => {
    const answers = await Promise.all([
      call("raise", { all: [waits("a", { line: "one" })] }),
      call("raise", { all: [waits("a", { line: "two" })] }),
    ]);
    expect(answers).toMatchObject([{ ok: true }, { ok: true }]);
    const [kept] = await f.db.select().from(schema.workspaceAppNotices);
    const tell = () => deliverAppNotice({ db: f.db, now: () => now }, app, noticeKey("a"));
    await Promise.all([tell(), tell()]);
    await work();
    expect((await only(ada)).latest.text).toBe(kept?.notice?.line);
    // The same asking told again, as by a job whose server ended before it was done with it.
    await done(ada, (await only(ada)).id);
    await f.db.insert(schema.workspaceAppNotices).values(kept as NonNullable<typeof kept>);
    await tell();
    expect(await rowsOf(ada)).toEqual([]);
    expect(await f.db.$count(schema.workspaceAppNotices)).toBe(0);
  });

  test("addressed to others, it leaves whoever it is for no more", async () => {
    await letIn(bruno);
    await raise(waits("a"));
    await raise(waits("a", { to: { person: bruno } }));
    expect([await titles(ada), await titles(bruno)]).toEqual([[], ["a waits"]]);
  });
});

describe("what may raise one", () => {
  test("a read is refused, and a Paused app, which keeps what is open", async () => {
    expect(await call("inRead")).toMatchObject({ ok: false, error: { code: "read_only" } });
    await raise(waits("a"));
    await changeAppState({ db: f.db }, { orgId: app.orgId, userId: f.owner.id, app: "support" }, "pause");
    await work();
    expect(await call("raise", { all: [waits("b")] })).toMatchObject({ ok: false, error: { code: "paused" } });
    expect(await titles(ada)).toEqual(["a waits"]);
  });

  test("a Step that is tried again raises and resolves once", async () => {
    expect(await call("start")).toMatchObject({ ok: true });
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        await executions.tick();
        if ((await work()) === 0) return;
      }
    };
    await settle();
    const first = await only(ada);
    expect(first.latest.title).toBe("Again");
    await done(ada, first.id);
    later(10_000);
    await settle();
    expect(await rowsOf(ada)).toEqual([]);
    const [execution] = await f.db.select().from(schema.workspaceAppExecutions);
    expect(execution?.state).toBe("done");
  });
});

describe("against noise", () => {
  const many = (n: number, one: (key: string) => object, from = 0) =>
    Array.from({ length: n }, (_, i) => one(`k${from + i}`));

  test("past a day's 20 that inform the rest are one row, the owner is told once, and the next day starts over", async () => {
    const one = (key: string) => informs(key, { to: { person: ada } });
    await raise(...many(APP_NOTICES_INFORM_A_DAY, one));
    await raise(...many(3, one, APP_NOTICES_INFORM_A_DAY));
    const rows = await rowsOf(ada);
    expect(rows).toHaveLength(APP_NOTICES_INFORM_A_DAY + 1);
    expect(rows.find(({ latest }) => latest.more)).toMatchObject({ count: 3, waiting: false, latest: { more: true } });
    // Those that wait have a count of their own.
    await raise(waits("w", { to: { person: ada } }));
    expect(await titles(ada)).toContain("w waits");
    const toOwner = await f.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "workspace_app_noisy"));
    expect(toOwner).toMatchObject([
      { userId: f.owner.id, latest: { names: ["Ada"], limit: 20 }, source: { userId: ada, workspaceAppId: app.id } },
    ]);
    // Resolving one that was merged lowers it, and the last one ends it.
    await resolve("k20");
    await resolve("k21");
    expect((await rowsOf(ada)).find(({ latest }) => latest.more)).toMatchObject({ count: 1 });
    await resolve("k22");
    expect((await rowsOf(ada)).some(({ latest }) => latest.more)).toBe(false);
    later(DAY);
    await raise(informs("tomorrow", { to: { person: ada } }));
    expect(await titles(ada)).toContain("About tomorrow");
  });

  test("past a day's 200 that wait they do the same", async () => {
    await f.db.insert(schema.workspaceAppNoticePeople).values({
      ...{ orgId: app.orgId, appId: app.id, userId: ada },
      day: now.toISOString().slice(0, 10),
      waits: APP_NOTICES_WAIT_A_DAY - 1,
    });
    for (const from of [0, 1, 2]) await raise(...many(1, (key) => waits(key, { to: { person: ada } }), from));
    expect(
      (await rowsOf(ada)).map(({ latest, count, waiting }) => [latest.title ?? "more", count, waiting]).sort(),
    ).toEqual([
      ["k0 waits", 1, true],
      ["more", 2, true],
    ]);
    const { items } = await listWaiting({ db: f.db }, ada, app.orgId);
    expect(items.map(({ question }) => question).sort()).toEqual(["Support", "k0 waits"]);
  });

  test("only what waits pushes, one a minute, and the next says how many wait", async () => {
    await registerPushDevice(f.db, ada, { token: "ada-phone", platform: "android", locale: "en" });
    const pushes = () => push.sent.map(({ title, body, data }) => ({ title, body, route: data?.appRoute }));
    await raise(informs("news", { to: { person: ada } }));
    expect(pushes()).toEqual([]);
    await raise(waits("a", { line: "Since noon", link: "/a" }));
    expect(pushes()).toEqual([{ title: "Support", body: "a waits · Since noon", route: "/a" }]);
    later(10_000);
    await raise(waits("b"));
    later(10_000);
    await raise(waits("c"));
    expect(pushes()).toHaveLength(1);
    later(39_999);
    await work();
    expect(pushes()).toHaveLength(1);
    later(1);
    await work();
    expect(pushes().slice(1)).toEqual([
      { title: "Support", body: "3 things wait for you · c waits", route: undefined },
    ]);
    // Resolved before its turn: nothing is left to tell.
    later(10_000);
    await raise(waits("d"));
    await resolve("d");
    later(MINUTE);
    await work();
    expect(pushes()).toHaveLength(2);
  });

  test("a push that couldn't be sent takes no turn", async () => {
    await registerPushDevice(f.db, ada, { token: "ada-phone", platform: "android", locale: "en" });
    push.failing.add("ada-phone");
    await raise(waits("a"));
    push.failing.clear();
    later(10_000);
    await work();
    expect(push.sent.map(({ body }) => body)).toEqual(["a waits"]);
  });
});

describe("what the app becomes", () => {
  const change = async (act: AppStateAct) => {
    await changeAppState({ db: f.db }, { orgId: app.orgId, userId: f.owner.id, app: "support" }, act);
    await work();
  };

  test("Archived it leaves nothing open, and restored it brings none back", async () => {
    await raise(waits("a"), informs("b"));
    expect(await call("raise", { all: [waits("late")] })).toMatchObject({ ok: true });
    await change("archive");
    expect(await rowsOf(ada)).toEqual([]);
    await change("restore");
    expect(await rowsOf(ada)).toEqual([]);
  });

  test("gone, it leaves nothing open", async () => {
    await raise(waits("a"));
    await f.db.delete(schema.workspaceApps).where(eq(schema.workspaceApps.id, app.id));
    await appChanged({ db: f.db, pubsub: f.pubsub }, app, { state: true });
    expect(await rowsOf(ada)).toEqual([]);
  });

  test("whoever leaves the audience keeps none, but one approved beyond it, with no way into the app", async () => {
    await letIn(bruno);
    await raise(waits("a", { link: "/a" }));
    await f.db.insert(schema.workspaceAppNoticeOutsiders).values({ orgId: app.orgId, appId: app.id, userId: bruno });
    await f.db.delete(schema.workspaceAppAudience).where(eq(schema.workspaceAppAudience.appId, app.id));
    await appChanged({ db: f.db, pubsub: f.pubsub }, app, {});
    expect(await rowsOf(ada)).toEqual([]);
    expect((await only(bruno)).source).toEqual({ workspaceAppId: app.id, label: "Support" });
    expect(await titles(f.owner.id)).toEqual(["a waits"]);
  });
});

describe("for the person", () => {
  const box = { now: () => now };
  const list = (options: Parameters<typeof listNotifications>[3] = {}) =>
    listNotifications({ db: f.db, ...box }, ada, app.orgId, options);
  const counts = async () => (await appNoticeCounts({ db: f.db, ...box }, app.orgId, ada))?.[app.id];
  const me = () => ({ orgId: app.orgId, userId: ada, app: "support" });

  test("an app's are one row, what waits first, that opens to all of them, among everything else", async () => {
    await raise(waits("a"));
    later(MINUTE);
    await raise(informs("b"), informs("c"));
    later(MINUTE);
    await notify(
      { db: f.db, ...box },
      { orgId: app.orgId, userIds: [ada], kind: "org_standing", groupKey: "other", source: {}, latest: {} },
    );
    const { items, counts } = await list();
    expect(items.map(({ kind, latest, group }) => [kind, latest.title, group])).toEqual([
      ["workspace_app_notice", "a waits", { open: 3, unread: 3, waiting: 1 }],
      ["org_standing", undefined, undefined],
    ]);
    expect(counts).toMatchObject({ all: 2, unread: 2, waiting: 1 });
    expect((await list({ app: app.id })).items.map(({ latest }) => latest.title).sort()).toEqual([
      "About b",
      "About c",
      "a waits",
    ]);
    await read(ada, (await list()).items[0]?.id as string);
    const [, unread] = (await list({ filter: "unread" })).items;
    expect(unread).toMatchObject({
      waiting: false,
      group: { open: 3, unread: 2 },
    });
    // Each on a page of its own, and none of them twice.
    const first = await list({ limit: 1 });
    const second = await list({ limit: 1, cursor: first.nextCursor });
    expect([...first.items, ...second.items].map(({ kind }) => kind)).toEqual(["workspace_app_notice", "org_standing"]);
    expect(second.nextCursor).toBeNull();
  });

  test("the app's row put away takes all it stands for with it, what waits too, and comes back whole", async () => {
    await raise(waits("a"), informs("b"));
    const { ids } = await markAllNotificationsDone({ db: f.db, ...box }, ada, app.orgId, "all", app.id);
    expect(ids).toHaveLength(2);
    expect((await list()).items).toEqual([]);
    expect((await list({ filter: "done" })).items).toHaveLength(2);
    for (const id of ids) await markNotificationDone({ db: f.db, ...box }, ada, app.orgId, id, false);
    expect((await list()).items[0]?.group).toEqual({ open: 2, unread: 2, waiting: 1 });
    // Everything's "all done" leaves what waits, as for anything else.
    await markAllNotificationsDone({ db: f.db, ...box }, ada, app.orgId);
    expect(await titles(ada)).toEqual(["a waits"]);
  });

  test("the two counts are what waits, read or not, and what informs until it is read", async () => {
    await raise(waits("a"), waits("b"), informs("c"), informs("d"));
    expect(await counts()).toEqual({ waiting: 2, unread: 2, muted: false });
    await markAllNotificationsRead({ db: f.db, ...box }, ada, app.orgId, "all", app.id);
    expect(await counts()).toEqual({ waiting: 2, unread: 0, muted: false });
    await done(ada, (await rowsOf(ada)).find(({ waiting }) => waiting)?.id as string);
    expect(await counts()).toMatchObject({ waiting: 1 });
    // A merged row is as many as it says.
    await f.db.update(schema.workspaceAppNoticePeople).set({ waits: 200 });
    for (const key of ["e", "f"]) await raise(waits(key));
    expect(await counts()).toMatchObject({ waiting: 3 });
    expect((await listWorkspaceApps(f.db, app.orgId, ada)).apps).toEqual([]);
  });

  test("muted it sends no push and no banner and shows no quiet count, and all is in the inbox still", async () => {
    await registerPushDevice(f.db, ada, { token: "ada-phone", platform: "android", locale: "en" });
    const alerts: boolean[] = [];
    f.pubsub.subscribe(userTopic(app.orgId, ada), (event) => {
      if (event.type === "notification.upserted") alerts.push(event.alert === true);
    });
    expect(await muteApp({ db: f.db, ...box }, me(), true)).toEqual({ waiting: 0, unread: 0, muted: true });
    await raise(waits("a"), informs("b"));
    expect([push.sent.length, alerts]).toEqual([0, [false, false]]);
    expect(await counts()).toEqual({ waiting: 1, unread: 0, muted: true });
    expect((await list({ app: app.id })).items).toHaveLength(2);
    // One put off comes back as quietly.
    const [asleep] = (await list({ app: app.id })).items;
    await snoozeNotification({ db: f.db, ...box }, ada, app.orgId, asleep?.id ?? "", new Date(now.getTime() + MINUTE));
    alerts.length = 0;
    later(2 * MINUTE);
    await wakeSnoozedNotifications({ db: f.db, pubsub: f.pubsub, ...box });
    await work();
    expect([push.sent.length, alerts]).toEqual([0, [false]]);
    // Bruno's is his own.
    await letIn(bruno);
    expect((await appNoticeCounts({ db: f.db }, app.orgId, bruno))?.[app.id]).toBeUndefined();
    expect(await muteApp({ db: f.db, ...box }, me(), false)).toEqual({ waiting: 1, unread: 1, muted: false });
    await raise(waits("c"));
    expect(push.sent.map(({ body }) => body)).toEqual(["2 things wait for you · c waits"]);
    expect(alerts).toEqual([false, true]);
    await expect(
      muteApp({ db: f.db }, { ...me(), userId: (await addMember(f.db, app.orgId, "member")).id }, true),
    ).rejects.toThrow("no such app");
  });

  test("opening the page it links to reads what only informs, and leaves what waits", async () => {
    await raise(
      informs("a", { link: "/months/3?tab=late" }),
      informs("other", { link: "/months/4" }),
      informs("none"),
      waits("w", { link: "/months/3?tab=late" }),
    );
    const open = (route: string) => appPageRead({ db: f.db, ...box }, me(), route);
    expect(await open("/months/3")).toEqual({ read: 0 });
    expect(await open("/months/3/?sort=name&tab=late#row")).toEqual({ read: 1 });
    expect(await counts()).toEqual({ waiting: 1, unread: 2, muted: false });
    expect((await rowsOf(ada)).filter(({ readAt }) => readAt).map(({ latest }) => latest.title)).toEqual(["About a"]);
  });
});

test("an entry with the app as its actor says how many it reached, and never what it said", async () => {
  await raise(waits("a", { title: "A secret name" }));
  await raise(waits("a", { title: "A secret name", line: "changed" }));
  const entries = await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "workspace_app.notified"));
  expect(entries).toMatchObject([
    {
      actorType: "app",
      actorId: app.id,
      onBehalfOfUserId: f.owner.id,
      details: { app: "Support", handle: "support", people: 2, waits: true },
    },
  ]);
  expect(JSON.stringify(entries)).not.toContain("secret");
  const { rows } = await listAudit(f.db, f.owner.id, f.org.id, {});
  expect(rows.find(({ action }) => action === "workspace_app.notified")).toMatchObject({
    actor: { type: "app", id: app.id, name: "Support" },
    onBehalfOf: { id: f.owner.id },
  });
});
