/** Making a Version live, going back, and reading what changed between two (ADR 0403 §6, §9, §13). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_BUILD_NEEDED_MS,
  APP_FILE_SHOWN_CHARS,
  type AppConnections,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { and, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppDatabases,
  type AppPageDeps,
  type AppSubmission,
  type AppVersionDeps,
  appVersionFile,
  appVersionPage,
  appVersions,
  changeAppAccess,
  changeAppState,
  createAppDatabases,
  createAppWatchers,
  createRole,
  decideReachRequest,
  makeVersionLive,
  offerVersion,
  openAppPage,
  pruneBuilds,
  setAppsOn,
  setGoesLiveAlone,
  setMemberRoles,
  submitAppVersion,
} from "../src/index";
import { pruneAppBuilds } from "../src/workspace-apps/builds";
import { publishVersion } from "../src/workspace-apps/publish";
import { builtOnce, sourceWith } from "./app-database/versions";
import { addMember, type Fixture, setup } from "./fixtures";

const { build, retire, retired, seen, close } = builtOnce();
afterAll(close);

let f: Fixture;
let store: ReturnType<typeof createMemoryBlobStore>;
let databases: AppDatabases;
let deps: AppVersionDeps;
let app: { id: string; orgId: string };
/** Ana owns the app, Bia manages apps, Caio may have it changed and Dora uses it. */
let [ana, bia, caio, dora] = ["", "", "", ""];
const real = () => createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>);
async function serve(connections: AppConnections = real()) {
  databases = createAppDatabases({ db: f.db, connections, login: null, blobs: () => deps.blobs });
  await databases.start();
  deps.appDatabases = databases;
}
beforeEach(async () => {
  setAppsOn(true);
  Object.assign(seen, { builds: 0, hosts: [], tools: (tools: unknown) => tools });
  retired.length = 0;
  f = await setup();
  store = createMemoryBlobStore();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(store),
    appSandbox: { build, retire },
    rateLimiter: createMemoryRateLimiter(),
    pubsub: f.pubsub,
  };
  await serve();
  const member = async (name: string) => (await addMember(f.db, f.org.id, "member", name)).id;
  [ana, bia, caio, dora] = [await member("Ana"), await member("Bia"), await member("Caio"), await member("Dora")];
  const keepers = await createRole(f.db, f.owner.id, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(f.db, f.owner.id, f.org.id, bia, [keepers.id]);
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: ana })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  app = row as typeof app;
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

const by = (userId: string) => ({ orgId: f.org.id, userId, app: "orders" });
/** Opens the app to everyone, and Caio may have it changed. */
const share = () =>
  f.db.insert(schema.workspaceAppAudience).values([
    { orgId: app.orgId, appId: app.id, level: "use" },
    { orgId: app.orgId, appId: app.id, level: "edit", userId: caio },
  ]);
/** As the clean-up leaves a Version: its source and no build. */
const dropBuild = (versionId: string) =>
  f.db
    .delete(schema.workspaceAppVersionFiles)
    .where(
      and(
        eq(schema.workspaceAppVersionFiles.versionId, versionId),
        eq(schema.workspaceAppVersionFiles.role, "program"),
      ),
    );
let newest = 0;
beforeEach(() => {
  newest = 0;
});
async function submit(files: AppSubmission["files"], more: Partial<AppSubmission> = {}) {
  const change = { orgId: app.orgId, appId: app.id, base: newest || null, files, by: { userId: ana } };
  const answer = await submitAppVersion(deps, { ...change, message: `Change ${newest + 1}`, ...more });
  if (!answer.ok) throw new Error(JSON.stringify(answer.problems));
  newest++;
  return answer;
}
/** The next Version, which differs from the others in a file of its notes. */
const next = (more: Partial<AppSubmission> = {}, files: Record<string, string> = {}) =>
  submit([...sourceWith({}), ...source({ "notes.md": `Version ${newest + 1}`, ...files })], more);
const live = async () => (await appVersions(f.db, by(ana))).live;
const click = (userId: string, version: number, over: number | null) =>
  makeVersionLive(deps, by(userId), { version, live: over });
const run = async (text: string) =>
  JSON.parse(await databases.run(app, [{ text, values: [] }], { readOnly: false }))[0].rows as string[][];
const audited = async (action: string) =>
  (
    await f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, `workspace_app.${action}`))
  ).map(({ actorId, actorType, onBehalfOfUserId, details }) => ({
    actorId,
    actorType,
    onBehalfOfUserId,
    ...(details as Record<string, unknown>),
  }));
const hold = () =>
  f.db
    .update(schema.organizations)
    .set({ standing: "hold", standingReason: "operator" })
    .where(eq(schema.organizations.id, f.org.id));

describe("a new Version", () => {
  test("of a Draft is live as it is built, and of an app others use waits for its owner", async () => {
    expect(await next()).toMatchObject({ live: true });
    await share();
    expect(await next()).toMatchObject({ live: false, waits: "owner" });
    expect(await live()).toBe(1);
    expect(await click(ana, 2, 1)).toBeNull();
    expect(await live()).toBe(2);
  });

  test("goes live by itself where its owner switched that on, but not one that asks to reach more", async () => {
    await next();
    await share();
    const waited = await next();
    await setGoesLiveAlone(deps, by(ana), true);
    // One that was waiting goes on waiting: the switch is about those to come.
    expect([waited.live, await live()]).toEqual([false, 1]);
    expect(await next({ by: { userId: caio } })).toMatchObject({ live: true });
    seen.hosts = ["example.com"];
    expect(await next()).toMatchObject({ live: false, waits: "approval" });
    expect(await live()).toBe(3);
    expect(await audited("goes_live_alone_set")).toMatchObject([{ actorId: ana, on: true }]);
  });

  test("that its agent asked to try first is nobody's to make live until it says so", async () => {
    await next();
    const { version, ...answer } = await next({ held: true });
    expect(answer).toMatchObject({ live: false, waits: "held" });
    const offered = async () => (await openAppPage(pageDeps(), by(ana))).ready;
    expect(await offered()).toBeNull();
    await share();
    await offerVersion(deps, version);
    expect(await offered()).toBe(2);
  });
});

/** What the page's calls need is no concern here: none is made. */
const pageDeps = (): AppPageDeps => ({
  ...deps,
  appDatabases: databases,
  appSandbox: { call: () => Promise.reject(new Error("no calls")) },
  watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
});

describe("making one live", () => {
  beforeEach(async () => {
    await next();
    await share();
  });

  test("is for its owner and whoever manages apps, and says who did in the log", async () => {
    await next();
    await expect(click(caio, 2, 1)).rejects.toMatchObject({ code: "workspace_app.not_owner" });
    await expect(click(dora, 2, 1)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    expect(await click(bia, 2, 1)).toBeNull();
    expect((await audited("version_live")).at(-1)).toMatchObject({
      actorId: bia,
      version: 2,
      before: 1,
      told: { added: 0, changed: 0, removed: 0 },
    });
  });

  test("counts in the log what agents are told anew, never the words", async () => {
    seen.tools = (tools) => tools.map((tool) => ({ ...tool, description: "Another thing altogether" }));
    await next();
    await click(ana, 2, 1);
    const entry = (await audited("version_live")).at(-1);
    expect(entry).toMatchObject({ told: { added: 0, changed: 1, removed: 0 } });
    expect(JSON.stringify(entry)).not.toContain("Another thing");
  });

  test("is refused where another went live since they looked", async () => {
    await next();
    await next();
    expect(await click(ana, 3, 1)).toBeNull();
    await expect(click(bia, 2, 1)).rejects.toMatchObject({ code: "workspace_app.live_changed", params: { live: 3 } });
    expect(await live()).toBe(3);
  });

  test("of two who click at once on two Versions one wins, and the other is told which is live", async () => {
    await next();
    await next();
    const both = await Promise.allSettled([click(ana, 2, 1), click(bia, 3, 1)]);
    const lost = both.find((one) => one.status === "rejected");
    expect(both.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(lost).toMatchObject({ reason: { code: "workspace_app.live_changed", params: { live: await live() } } });
  });

  test("clicked twice is live once", async () => {
    await next();
    expect(await Promise.all([click(ana, 2, 1), click(ana, 2, 1)])).toEqual([null, null]);
    expect((await audited("version_live")).filter((one) => "version" in one && one.version === 2)).toHaveLength(1);
  });

  test("is refused for what asks to reach more, or has a workspace that is on hold", async () => {
    seen.hosts = ["example.com"];
    await next();
    await expect(click(ana, 2, 1)).rejects.toMatchObject({ code: "workspace_app.needs_approval" });
    seen.hosts = [];
    await next();
    await hold();
    await expect(click(ana, 3, 1)).rejects.toMatchObject({ name: "OrgPausedError" });
  });

  /** A Version whose build is gone, so that it is built again first, and what happens in that time. */
  async function meanwhile(happens: () => Promise<unknown>, more: Partial<AppSubmission> = {}) {
    const { version } = await next(more);
    await dropBuild(version.id);
    deps.appSandbox = {
      retire,
      build: async (asked) => {
        const answer = await build(asked);
        await happens();
        return answer;
      },
    };
    return version;
  }
  const liveId = async () => (await f.db.select().from(schema.workspaceApps))[0]?.liveVersionId;

  test("changes nothing where the workspace is put on hold between the click and it", async () => {
    const version = await meanwhile(hold);
    await expect(click(ana, 2, 1)).rejects.toMatchObject({ name: "OrgPausedError" });
    expect(await liveId()).not.toBe(version.id);
  });

  const act = (what: "pause" | "archive") => changeAppState(deps, by(ana), what);

  test("changes nothing on an app that is Archived, before the click or while it is built", async () => {
    await meanwhile(() => act("archive"));
    await expect(click(ana, 2, 1)).rejects.toMatchObject({ code: "workspace_app.archived" });
    await expect(click(ana, 2, 1)).rejects.toMatchObject({ code: "workspace_app.archived" });
    await expect(setGoesLiveAlone(deps, by(ana), true)).rejects.toMatchObject({ code: "workspace_app.archived" });
    // Its Versions are read all the same.
    expect(await appVersions(f.db, by(ana))).toMatchObject({ live: 1, standing: { state: "archived" } });
  });

  test("goes on where a person paused the app, which stays Paused", async () => {
    await next();
    await act("pause");
    expect(await click(ana, 2, 1)).toBeNull();
    expect(await appVersions(f.db, by(ana))).toMatchObject({
      live: 2,
      standing: { state: "paused", reason: "person" },
    });
  });

  test("changes nothing where whoever clicked may no longer by the time it is built", async () => {
    await meanwhile(() => setMemberRoles(f.db, f.owner.id, f.org.id, bia, []));
    await expect(click(bia, 2, 1)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    expect(await live()).toBe(1);
  });

  test("is no agent's once the app is shared, though it was a Draft as the agent began", async () => {
    await f.db.delete(schema.workspaceAppAudience);
    const over = (await liveId()) ?? null;
    const version = await meanwhile(share, { held: true });
    await expect(publishVersion(deps, version, { over, by: { userId: ana }, asDraft: true })).rejects.toMatchObject({
      code: "workspace_app.not_owner",
    });
    expect(await live()).toBe(1);
  });

  test("tells the App sandbox which Versions may go on, one with work that hasn't ended among them", async () => {
    const [first] = await f.db.select().from(schema.workspaceAppVersions);
    const { version } = await next();
    await click(ana, 2, 1);
    expect(retired.at(-1)).toEqual({ appId: app.id, keep: [version.id] });
    await execution(version.id);
    await click(ana, 1, 2);
    expect(new Set(retired.at(-1)?.keep)).toEqual(new Set([version.id, first?.id as string]));
  });
});

const execution = (versionId: string, endedAt: Date | null = null) =>
  f.db.insert(schema.workspaceAppExecutions).values({
    orgId: app.orgId,
    appId: app.id,
    versionId,
    name: "close",
    input: "null",
    startedBy: { type: "person", id: ana } as never,
    state: endedAt ? "completed" : "sleeping",
    endedAt,
  } as typeof schema.workspaceAppExecutions.$inferInsert);

describe("an app whose tables change", () => {
  const FIRST = { "0001_orders.sql": "create table orders (id int primary key);" };
  const SECOND = { ...FIRST, "0002_size.sql": "alter table orders add column size text;" };

  test("has them changed by the click, not by the build", async () => {
    await submit(sourceWith(FIRST));
    await share();
    expect(await submit(sourceWith(SECOND))).toMatchObject({ live: false, waits: "owner" });
    await expect(run("select size from orders")).rejects.toMatchObject({ failure: { code: "sql_error" } });
    expect((await appVersionPage(deps, by(ana), 2)).tables).toEqual({
      runs: ["migrations/0002_size.sql"],
      stays: [],
      problem: null,
    });
    expect(await click(ana, 2, 1)).toBeNull();
    expect(await run("select size from orders")).toEqual([]);
  });

  test("goes back with its data as it is, and the change that was made to it stays", async () => {
    await submit(sourceWith(FIRST));
    await submit(sourceWith(SECOND));
    await run("insert into orders values (1, 'large')");
    expect((await appVersionPage(deps, by(ana), 1)).tables).toEqual({
      runs: [],
      stays: ["migrations/0002_size.sql"],
      problem: null,
    });
    expect(await click(ana, 1, 2)).toBeNull();
    expect([await live(), await run("select * from orders")]).toEqual([1, [["1", "large"]]]);
    // And forward again: nothing is run twice.
    expect(await click(ana, 2, 1)).toBeNull();
    // A server that starts finds nothing to finish, and leaves the one that is live.
    await click(ana, 1, 2);
    await serve();
    expect(await live()).toBe(1);
    // A new Version has them all: they were applied.
    await expect(submit(sourceWith(FIRST))).rejects.toThrow("gone from the source");
    expect(await submit(sourceWith(SECOND))).toMatchObject({ live: true });
  });

  test("says which file failed and why, and leaves everything as it was", async () => {
    await submit(sourceWith(FIRST));
    await share();
    await submit(sourceWith({ ...FIRST, "0002_bad.sql": "alter table orders add column id int;" }));
    expect(await click(ana, 2, 1)).toMatchObject({
      why: "source",
      file: "migrations/0002_bad.sql",
      text: expect.stringContaining('column "id" of relation "orders" already exists'),
    });
    expect(await live()).toBe(1);
    // What stands in the place of another that was applied can't go live any more, and its page says so.
    await submit(sourceWith(SECOND));
    expect(await click(ana, 3, 1)).toBeNull();
    expect((await appVersionPage(deps, by(ana), 2)).tables.problem).toBe("migrations/0002_bad.sql");
    expect(await click(ana, 2, 3)).toMatchObject({ why: "source", file: "migrations/0002_bad.sql" });
  });

  test("clicked at once by two, only one Version changes the tables", async () => {
    await submit(sourceWith(FIRST));
    await share();
    await submit(sourceWith(SECOND));
    await submit(sourceWith(SECOND));
    const both = await Promise.allSettled([click(ana, 2, 1), click(bia, 3, 1)]);
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await run("select size from orders")).toEqual([]);
  });
});

describe("the builds that are kept", () => {
  const builtOnes = async () => {
    const rows = await f.db
      .selectDistinct({ number: schema.workspaceAppVersions.number })
      .from(schema.workspaceAppVersionFiles)
      .innerJoin(
        schema.workspaceAppVersions,
        eq(schema.workspaceAppVersions.id, schema.workspaceAppVersionFiles.versionId),
      )
      .where(eq(schema.workspaceAppVersionFiles.role, "program"));
    return rows.map(({ number }) => number).sort((a, b) => a - b);
  };
  /** As if the half hour after a Version stopped being the live one were over. */
  const later = () =>
    f.db.update(schema.workspaceAppVersions).set({ neededUntil: new Date(Date.now() - APP_BUILD_NEEDED_MS) });

  test("are the live one's, one in use and the five newest, and going back builds what is gone", async () => {
    const [first, second] = [await next(), await next()];
    await share();
    for (let n = 3; n <= 8; n++) await next();
    await execution(first.version.id);
    // The second is the live one.
    await later();
    await pruneAppBuilds(deps, app);
    expect(await builtOnes()).toEqual([1, 2, 4, 5, 6, 7, 8]);
    const kept = (await store.list("")).length;
    await click(ana, 8, 2);
    await f.db.update(schema.workspaceAppExecutions).set({ endedAt: new Date() });
    // Just replaced: its calls go on.
    await pruneAppBuilds(deps, app);
    expect(await builtOnes()).toEqual([2, 4, 5, 6, 7, 8]);
    await later();
    expect(await pruneBuilds(deps, () => {})).toBe(1);
    expect(await builtOnes()).toEqual([4, 5, 6, 7, 8]);
    // Its source stays whole, and what the others share stays too.
    expect((await store.list("")).length).toBeLessThanOrEqual(kept);
    expect((await appVersionPage(deps, by(ana), 2)).built).toBe(false);
    expect((await appVersionFile(deps, by(ana), 2, { path: "notes.md" })).now?.text).toBe("Version 2");

    seen.builds = 0;
    expect(await click(ana, 2, 8)).toBeNull();
    expect([seen.builds, await live()]).toEqual([1, 2]);
    expect(second.version.number).toBe(2);
    expect(await builtOnes()).toEqual([2, 4, 5, 6, 7, 8]);
  });

  test("aren't gone back to where the source makes another app of it by now", async () => {
    await next();
    for (let n = 2; n <= 7; n++) await next();
    await later();
    await pruneAppBuilds(deps, app);
    seen.tools = () => [];
    await expect(click(ana, 1, 7)).rejects.toMatchObject({ code: "workspace_app.not_rebuilt" });
    expect(await live()).toBe(7);
  });
});

describe("reading them", () => {
  beforeEach(async () => {
    await next({}, { "lib/old.ts": "export const old = 1;\n", "lib/same.ts": "export {};\n" });
    await share();
    seen.tools = (tools) => [
      ...tools.map((tool) => ({ ...tool, kind: "change" as never })),
      ...tools.map((tool) => ({ ...tool, path: ["added"], title: "Adds" })),
    ];
    await next(
      { by: { userId: caio, agentId: f.agent.id }, message: "It adds orders" },
      { "lib/new.ts": "export const old = 2;\n", "lib/same.ts": "export {};\n" },
    );
  });

  test("is for its owner, whoever may have it changed and whoever manages apps", async () => {
    for (const userId of [ana, bia, caio]) {
      const list = await appVersions(f.db, by(userId));
      expect(list).toMatchObject({ live: 1, manages: userId !== caio, alone: false });
      expect(list.versions).toMatchObject([
        { number: 2, state: "ready", message: "It adds orders", by: { user: { name: "Caio" } } },
        { number: 1, state: "live" },
      ]);
    }
    for (const read of [
      () => appVersions(f.db, by(dora)),
      () => appVersionPage(deps, by(dora), 1),
      () => appVersionFile(deps, by(dora), 1, { path: "index.ts" }),
    ])
      await expect(read()).rejects.toMatchObject({ code: "workspace_app.not_found" });
  });

  test("says in words what a Version changes against the live one, or against any other", async () => {
    const page = await appVersionPage(deps, by(caio), 2);
    expect(page).toMatchObject({ against: 1, between: [{ number: 2, message: "It adds orders" }], waitsFor: [] });
    expect(page.changes).toEqual([
      expect.objectContaining({ what: "tool", change: "changed", name: "run" }),
      expect.objectContaining({ what: "tool", change: "added", name: "added", title: "Adds" }),
    ]);
    expect(page.files.filter(({ change }) => change)).toMatchObject([
      { path: "lib/new.ts", change: "added" },
      { path: "lib/old.ts", change: "removed" },
      { path: "notes.md", change: "changed" },
    ]);
    // The other way round, what was added goes.
    const back = await appVersionPage(deps, by(ana), 1, 2);
    expect(back.changes).toContainEqual(expect.objectContaining({ what: "tool", change: "removed", name: "added" }));
    expect((await appVersionPage(deps, by(ana), 1)).against).toBeNull();
    await expect(appVersionPage(deps, by(ana), 9)).rejects.toMatchObject({ code: "workspace_app.no_version" });
    await expect(appVersionPage(deps, by(ana), 1, 9)).rejects.toMatchObject({ code: "workspace_app.no_version" });
  });

  test("gives a file beside what it was, one that went, one that isn't text and one too long to show", async () => {
    const file = (path: string, version = 2) => appVersionFile(deps, by(ana), version, { path });
    expect(await file("notes.md")).toMatchObject({
      now: { version: 2, text: "Version 2", cut: false },
      against: 1,
      before: { version: 1, text: "Version 1" },
    });
    expect(await file("lib/old.ts")).toMatchObject({ now: null, before: { text: "export const old = 1;\n" } });
    await expect(file("lib")).rejects.toMatchObject({ code: "workspace_app.no_file" });

    const long = "x".repeat(4_000_000);
    await submit([
      ...sourceWith({}),
      ...source({ "assets/long.txt": long }),
      { path: "assets/dot.png", data: new Uint8Array([0x89, 0x50, 0, 0xff]) },
    ]);
    expect((await file("assets/dot.png", 3)).now).toMatchObject({ size: 4, text: null });
    const shown = (await file("assets/long.txt", 3)).now;
    expect([shown?.cut, shown?.text?.length, shown?.size]).toEqual([true, APP_FILE_SHOWN_CHARS, 4_000_000]);
  });

  test("tells who may that a newer one is ready, and nobody of one that was live before", async () => {
    const ready = async (userId: string) => (await openAppPage(pageDeps(), by(userId))).ready;
    expect([await ready(ana), await ready(caio), await ready(bia), await ready(dora)]).toEqual([2, 2, 2, null]);
    await click(ana, 2, 1);
    expect(await ready(ana)).toBeNull();
    await click(ana, 1, 2);
    // They went back from it: it isn't offered again.
    expect(await ready(ana)).toBeNull();
    expect((await appVersions(f.db, by(ana))).versions).toMatchObject([{ state: "past" }, { state: "live" }]);
  });

  test("goes on telling them of it though a newer one waits for an approval", async () => {
    seen.hosts = ["example.com"];
    await next();
    expect((await openAppPage(pageDeps(), by(ana))).ready).toBe(2);
    seen.hosts = [];
    await next();
    expect((await openAppPage(pageDeps(), by(ana))).ready).toBe(4);
  });

  test("names the tools agents have and lose with it, for they came to do more", async () => {
    await f.db
      .insert(schema.workspaceAppTools)
      .values({ orgId: app.orgId, appId: app.id, tool: "run", kind: "read", approval: "app" });
    const ends = async (version: number) => (await appVersionPage(deps, by(ana), version)).endsForAgents;
    seen.tools = (tools) => tools;
    await next();
    const same = await ends(3);
    seen.tools = (tools) => tools.map((tool) => ({ ...tool, kind: "change" }));
    await next();
    expect([same, await ends(4)]).toEqual([[], ["run"]]);
  });

  test("a long history comes some at a time", async () => {
    for (let n = 3; n <= 32; n++) await next();
    const first = await appVersions(f.db, by(ana));
    expect([first.versions.length, first.next]).toEqual([30, 3]);
    const rest = await appVersions(f.db, by(ana), first.next as number);
    expect([rest.versions.map(({ number }) => number), rest.next]).toEqual([[2, 1], null]);
  });
});

test("the request to open it stays on its Version, whose approval makes no newer one live", async () => {
  await next();
  const { request } = await changeAppAccess(deps, by(ana), { changes: [{ who: { type: "everyone" }, level: "use" }] });
  await next({ held: true });
  expect(request).toMatchObject({ version: 1, newer: null });
  await next();
  const again = await changeAppAccess(deps, by(ana), { changes: [] });
  expect(again.request).toMatchObject({ id: request?.id as string, version: 1, newer: 3 });
});

test("one with no build left is built again as the approval makes it live", async () => {
  const { version } = await next();
  await f.db.update(schema.workspaceApps).set({ liveVersionId: null });
  await dropBuild(version.id);
  const { request } = await changeAppAccess(deps, by(ana), { changes: [{ who: { type: "everyone" }, level: "use" }] });
  seen.builds = 0;
  await decideReachRequest(deps, { ...by(bia), request: request?.id as string }, [{ id: "audience:everyone" }]);
  expect([seen.builds, await live(), (await appVersionPage(deps, by(ana), 1)).built]).toEqual([1, 1, true]);
});
