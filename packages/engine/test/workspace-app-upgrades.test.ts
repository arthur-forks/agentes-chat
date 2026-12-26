/**
 * Apps of a server that is upgraded (ADR 0403 §10, ADR 0410 §9): what they were built for is kept for as long as promised,
 * the platform builds each again and offers that, and tells the owner of one it couldn't. A release that has a second
 * protocol number and a second App kit is a stand-in here: there is one of each so far.
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  APP_REBUILD_TRIES,
  type AppBuildAnswer,
  type AppBuildProblem,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, asc, eq, isNull, like, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  APP_REBUILD_JOB,
  type AppPageDeps,
  type AppVersionDeps,
  appChanged,
  appRebuild,
  appVersionPage,
  appVersionProgram,
  appVersions,
  askBuilderToFix,
  callFromPage,
  changeAppState,
  createAppWatchers,
  drainOutbox,
  makeVersionLive,
  managedApps,
  noteReleased,
  openAppPage,
  queueRebuild,
  rebuildApp,
  setAppHold,
  setAppsOn,
  setGoesLiveAlone,
  setReleased,
  submitAppVersion,
  sweepAppPauses,
  tellOfRebuilds,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { type Fixture, setup } from "./fixtures";

setDefaultTimeout(60_000);

const { notifications, outbox, serverTasks, workspaceApps, workspaceAppVersions } = schema;
const APP = {
  "index.ts": `import { defineApp, mutation, z } from "@agenteschat/app";
export default defineApp({ name: "Orders", description: "Keeps the orders", language: "en", tools: {
  list: mutation({ description: "Counts them", input: z.object({}) }, async () => ["one"]),
} });
`,
  "page.tsx": "export default function Page() { return <p>Hello</p>; }\n",
};
const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppPageDeps & AppVersionDeps & { pubsub: Fixture["pubsub"] };
/** What the build tools of the release that runs are for. */
let tools: { protocol: number; kit: number };
/** What the App sandbox answers in place of a build, if anything. `asked`: whose builds it was asked for. */
let instead: (() => AppBuildAnswer) | null;
let asked: { appId: string; byPlatform?: boolean }[];
beforeEach(async () => {
  setAppsOn(true);
  setReleased();
  [tools, instead, asked] = [{ protocol: 1, kit: 1 }, null, []];
  f = await setup();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: {
      ...sandbox,
      build: async (build) => {
        asked.push({ appId: build.appId, byPlatform: build.byPlatform });
        if (instead) return instead();
        built ??= sandbox.build({ ...build, files: source(APP) });
        const answer = await built;
        if (!answer.ok) throw new Error(JSON.stringify(answer));
        const { madeWith, ...rest } = answer.built;
        return { ok: true, built: { ...rest, madeWith: { ...madeWith, ...tools } } };
      },
    },
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
    pubsub: f.pubsub,
  };
  await noteReleased(f.db);
  await make("orders");
});
afterEach(async () => {
  setReleased();
  setAppsOn(false);
  await f.close();
});

const DAY = 24 * 60 * 60_000;
const as = (app = "orders") => ({ orgId: f.org.id, userId: f.owner.id, app });
const idOf = async (handle = "orders") => {
  const [row] = await f.db.select().from(workspaceApps).where(eq(workspaceApps.handle, handle));
  return row?.id as string;
};
const ref = async (handle?: string) => ({ id: await idOf(handle), orgId: f.org.id });
async function submit(handle: string, base: number | null, notes = "") {
  const answer = await submitAppVersion(deps, {
    ...{ orgId: f.org.id, appId: await idOf(handle), base, by: { userId: f.owner.id } },
    ...{ files: source({ ...APP, "notes.md": notes }), message: notes || "First" },
  });
  if (!answer.ok) throw new Error(JSON.stringify(answer));
  return answer;
}
/** An app with a live Version, made by the release that runs now. */
async function make(handle: string) {
  await f.db.insert(workspaceApps).values({ orgId: f.org.id, handle, name: "Orders", ownerUserId: f.owner.id });
  await submit(handle, null);
}
/** The server is upgraded to a release that has a second number and a second App kit, `daysAgo`. */
async function upgrade(daysAgo = 0) {
  setReleased({ protocol: [1, 2], kit: [1, 2] });
  tools = { protocol: 2, kit: 2 };
  await noteReleased(f.db, new Date(Date.now() - daysAgo * DAY));
}
/** What the jobs do, until there is none left. */
const work = () =>
  drainOutbox(f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(deps, { id: String(payload.appId), orgId: String(orgId) }, payload),
    [APP_REBUILD_JOB]: ({ payload, orgId }) => rebuildApp(deps, { id: String(payload.appId), orgId: String(orgId) }),
  });
const rebuildAll = async () => {
  await queueRebuild(f.db);
  await work();
};
const versions = async (handle?: string) =>
  (await appVersions(f.db, as(handle))).versions.map(({ number, state, rebuiltOf }) => ({ number, state, rebuiltOf }));
const live = async (handle?: string) => (await appVersions(f.db, as(handle))).live;
const page = (handle?: string) => openAppPage(deps, as(handle));
const call = async (handle?: string) => {
  const answer = await callFromPage(deps, as(handle), { tool: "list", input: {}, watch: false });
  return answer.ok ? answer.value : answer.error;
};
const inbox = async () =>
  (
    await f.db
      .select({ latest: notifications.latest, waiting: notifications.waiting })
      .from(notifications)
      .where(and(eq(notifications.kind, "workspace_app_update"), isNull(notifications.doneAt)))
      .orderBy(asc(notifications.createdAt))
  ).map(({ latest }) => latest as { statusTo?: string; version?: number; text?: string; until?: string });
const WRONG: AppBuildProblem = {
  kind: "types",
  text: "page.tsx(3,10): error TS2305: Module '\"@agenteschat/app-kit\"' has no exported member 'Badge'.",
};

describe("what an app was built for", () => {
  test("works beside what is built for the newest, both ways, for 12 months from when the server first had that", async () => {
    await upgrade(364);
    await make("stock");
    expect([(await page()).page?.kit, (await page("stock")).page?.kit]).toEqual([1, 2]);
    expect([await call(), await call("stock")]).toEqual([["one"], ["one"]]);
    // A year and a day after, though the release has it still.
    await f.db.update(serverTasks).set({ ranAt: new Date(Date.now() - 366 * DAY) });
    await sweepAppPauses(deps);
    expect(await page()).toMatchObject({ page: null, without: "needs_update" });
    expect(await call()).toMatchObject({ code: "paused", reason: "outdated" });
    expect((await managedApps(f.db, as())).map(({ handle, standing }) => [handle, standing.reason])).toEqual([
      ["orders", "outdated"],
      ["stock", undefined],
    ]);
    expect((await page("stock")).page?.kit).toBe(2);
    expect(await call("stock")).toEqual(["one"]);
  });

  test("only the App kit being too old closes the page, and the app goes on without it", async () => {
    setReleased({ kit: [1, 2] });
    await noteReleased(f.db, new Date(Date.now() - 366 * DAY));
    expect(await page()).toMatchObject({ page: null, without: "needs_update", standing: { state: "live" } });
    expect(await call()).toEqual(["one"]);
  });

  test("goes at once where the release no longer has it", async () => {
    setReleased({ protocol: [2] });
    expect(await call()).toMatchObject({ code: "paused", reason: "outdated" });
  });

  test("and one whose number ended is made live again only built for what is kept, on its own runtime's day", async () => {
    await submit("orders", 1, "Second");
    await f.db
      .update(workspaceAppVersions)
      .set({ compatibilityDate: "2025-01-01" })
      .where(eq(workspaceAppVersions.number, 1));
    await upgrade(366);
    expect(await makeVersionLive(deps, as(), { version: 1, live: 2 })).toBeNull();
    const [row] = await f.db.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.number, 1));
    expect(row).toMatchObject({ protocol: 2, kitMajor: 2, compatibilityDate: "2025-01-01" });
    const program = await appVersionProgram(deps, { orgId: f.org.id, id: row?.id as string });
    expect(program.compatibilityDate).toBe("2025-01-01");
    expect(await call()).toEqual(["one"]);
  });
});

describe("the platform's rebuild", () => {
  test("is a Version its owner is offered, of the same source, and never goes live by itself, a Draft's either", async () => {
    await upgrade();
    await rebuildAll();
    expect(asked.at(-1)).toMatchObject({ byPlatform: true });
    expect(await versions()).toEqual([
      { number: 2, state: "ready", rebuiltOf: 1 },
      { number: 1, state: "live", rebuiltOf: null },
    ]);
    expect(await page()).toMatchObject({ ready: 2, page: { version: 1, kit: 1 } });
    const shown = await appVersionPage(deps, as(), 2);
    expect(shown).toMatchObject({ changes: [], between: [], older: { live: false } });
    expect(await inbox()).toEqual([expect.objectContaining({ statusTo: "ready", version: 2 })]);
    expect(await makeVersionLive(deps, as(), { version: 2, live: 1 })).toBeNull();
    await work();
    expect((await page()).page).toMatchObject({ version: 2, kit: 2 });
    // Its owner has nothing left to do, and nor has the platform.
    expect(await inbox()).toEqual([]);
    expect(await queueRebuild(f.db)).toBe(false);
  });

  test("waits for its owner also where new Versions go live by themselves", async () => {
    await f.db.insert(schema.workspaceAppAudience).values({ orgId: f.org.id, appId: await idOf(), level: "use" });
    await setGoesLiveAlone(deps, as(), true);
    await upgrade();
    await rebuildAll();
    expect(await live()).toBe(1);
  });

  test("is no change: what is made on the Version before it, or was made since, stands as it did", async () => {
    await f.db.insert(schema.workspaceAppAudience).values({ orgId: f.org.id, appId: await idOf(), level: "use" });
    await submit("orders", 1, "Second");
    await upgrade();
    await rebuildAll();
    // The change is newer than the rebuild of what it was made from, whatever their numbers.
    expect(await versions()).toEqual([
      { number: 3, state: "ready", rebuiltOf: 1 },
      { number: 2, state: "ready", rebuiltOf: null },
      { number: 1, state: "live", rebuiltOf: null },
    ]);
    expect((await page()).ready).toBe(2);
    expect(await makeVersionLive(deps, as(), { version: 3, live: 1 })).toBeNull();
    expect((await page()).ready).toBe(2);
    expect(await appVersionPage(deps, as(), 2)).toMatchObject({
      older: { live: false, against: false },
      between: [{ number: 2, message: "Second" }],
      betweenMore: 0,
    });
    expect(await submit("orders", 2, "Third")).toMatchObject({ version: { number: 4 } });
    // One made from the source that was built again meanwhile is taken too.
    await make("stock");
    await f.db
      .update(workspaceAppVersions)
      .set({ protocol: 1 })
      .where(eq(workspaceAppVersions.appId, await idOf("stock")));
    await rebuildAll();
    expect(await submit("stock", 1, "Second")).toMatchObject({ version: { number: 3, base: 1 } });
  });

  test("is made of one app at a time, and goes on after a server that ended in between", async () => {
    await make("stock");
    await upgrade();
    expect(await queueRebuild(f.db)).toBe(true);
    expect(await queueRebuild(f.db)).toBe(false);
    expect((await f.db.select().from(outbox).where(eq(outbox.kind, APP_REBUILD_JOB))).length).toBe(1);
    // The server ended as it built: the job is gone, and nothing says how it came out.
    await f.db.delete(outbox);
    await rebuildAll();
    expect([(await versions()).length, (await versions("stock")).length]).toEqual([2, 2]);
  });

  test("isn't made of an app that was archived, is on hold, or whose workspace is, and is once that is over", async () => {
    await upgrade();
    const none = async () => {
      expect(await queueRebuild(f.db)).toBe(false);
      await rebuildApp(deps, await ref());
      expect((await versions()).length).toBe(1);
    };
    await changeAppState(deps, as(), "archive");
    await none();
    await changeAppState(deps, as(), "restore");
    await setAppHold({ db: f.db }, f.org.id, await idOf(), { held: true, reason: null, notice: "silent" });
    await none();
    await f.db.update(workspaceApps).set({ operatorHoldAt: null });
    await f.db.update(schema.organizations).set({ standing: "hold", standingReason: "operator" });
    await none();
    await f.db.update(schema.organizations).set({ standing: "active" });
    await rebuildAll();
    expect((await versions()).length).toBe(2);
  });

  test("that found no room, or an App sandbox of the release before, says nothing of the app and is tried again", async () => {
    await upgrade();
    const away = { code: "unreachable", reason: "server_memory", retryable: true };
    instead = () => ({ ok: false, error: away });
    await expect(rebuildApp(deps, await ref())).rejects.toMatchObject({ name: "BusyJobError" });
    instead = null;
    tools = { protocol: 1, kit: 1 };
    await expect(rebuildApp(deps, await ref())).rejects.toMatchObject({ name: "BusyJobError" });
    expect(await inbox()).toEqual([]);
    expect(await appRebuild(f.db, await ref())).toBeNull();
    tools = { protocol: 2, kit: 2 };
    await rebuildApp(deps, await ref());
    expect((await inbox()).length).toBe(1);
  });

  test("that ran out of time is held against the app only once it kept doing so", async () => {
    await upgrade();
    instead = () => ({ ok: false, problems: [{ kind: "limit", limit: "time", text: "It took too long." }] });
    for (let tries = 1; tries < APP_REBUILD_TRIES; tries++) {
      await rebuildApp(deps, await ref());
      expect(await inbox()).toEqual([]);
      // Not again before a day has gone by.
      expect(await queueRebuild(f.db)).toBe(false);
    }
    await rebuildApp(deps, await ref());
    expect(await inbox()).toMatchObject([{ statusTo: "failed", text: "It took too long." }]);
  });
});

describe("an app that can't be built again", () => {
  test("has its owner told what broke, once, and again 3 months and 1 month before it stops", async () => {
    await upgrade();
    instead = () => ({ ok: false, problems: [WRONG] });
    await rebuildAll();
    const told = await inbox();
    expect(told).toMatchObject([{ statusTo: "failed", text: WRONG.text }]);
    const all = async () =>
      (await f.db.select().from(notifications).where(like(notifications.kind, "workspace_app_update"))).length;
    const tell = () =>
      tellOfRebuilds({ db: f.db, pubsub: f.pubsub }, (_, error) => {
        throw error;
      });
    await tell();
    await work();
    expect(await all()).toBe(1);
    expect(asked.length).toBe(2);
    for (const [daysAgo, times] of [
      [270, 1],
      [280, 2],
      [330, 2],
      [340, 3],
    ] as const) {
      await f.db.update(serverTasks).set({ ranAt: new Date(Date.now() - daysAgo * DAY) });
      await tell();
      await tell();
      expect([daysAgo, await all(), (await inbox()).length]).toEqual([daysAgo, times, 1]);
    }
    expect((await versions()).length).toBe(1);
  });

  test("is mended by asking its builder: the press posts as the person, with what the build said as outside words", async () => {
    await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, scope: "apps:build" });
    await f.db.update(workspaceApps).set({ builderAgentId: f.agent.id });
    const press = () => askBuilderToFix(deps as never, as(), { rebuild: true });
    expect(await press().catch(({ code }) => code)).toBe("workspace_app.no_failed_rebuild");
    await upgrade();
    instead = () => ({ ok: false, problems: [WRONG] });
    await rebuildAll();
    const asked = await press();
    const [message] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, asked.id));
    expect(message).toMatchObject({
      authorUserId: f.owner.id,
      origin: "system",
      meta: { bodyCode: "app_fix_rebuild", appFix: { rebuild: true, errors: [{ text: WRONG.text }] } },
    });
    // Its fix is a change as any other, and with that live the app is of the newest.
    instead = null;
    await submit("orders", 1, "Without Badge");
    await work();
    expect(await live()).toBe(2);
    expect(await inbox()).toEqual([]);
  });

  test("tells whoever manages the workspace's apps where its owner is gone", async () => {
    await f.db.update(workspaceApps).set({ ownerUserId: null });
    await upgrade();
    instead = () => ({ ok: false, problems: [WRONG] });
    await rebuildAll();
    expect((await inbox()).length).toBe(1);
  });
});
