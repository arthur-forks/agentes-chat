/** A Workspace app's states (ADR 0401 §7, §9): who pauses and archives one, what the platform pauses it for, and whose it is. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, like, ne, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppPageDeps,
  type AppStateAct,
  type AppVersionDeps,
  appArchived,
  appChanged,
  appOfferings,
  callFromPage,
  changeAppAccess,
  changeAppState,
  createAppWatchers,
  createWorkspaceApp,
  decideReachRequest,
  drainOutbox,
  editableApps,
  listWorkspaceApps,
  managedApps,
  openAppPage,
  pauseForComputing,
  pauseKilledApps,
  purgeAccount,
  removeMember,
  restoreAccount,
  scheduleAccountDeletion,
  setAppsOn,
  setOrgStanding,
  setUserBlocked,
  submitAppVersion,
  sweepAppPauses,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { addMember, type Fixture, setup } from "./fixtures";

const { auditLog, notifications, organizationMembers, workspaceAppAudience, workspaceApps, workspaceAppVersions } =
  schema;

const INDEX = `import { defineApp, mutation, query, z } from "@agenteschat/app";
const it = z.object({});
export default defineApp({ name: "Orders", description: "Keeps the orders", language: "en", tools: {
  list: query({ description: "Reads", input: it }, async () => ["one"]),
  look: query({ description: "Looks outside", input: it }, async () => (await fetch("https://example.com/")).status),
  add: mutation({ description: "Changes", input: it }, async () => "added"),
} });
`;
const APP = { "index.ts": INDEX, "page.tsx": "export default function Page() { return <p>Hello</p>; }\n" };

const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppPageDeps & AppVersionDeps & { pubsub: Fixture["pubsub"] };
/** Owns the apps here; the workspace's owner manages every app. */
let ana: string;
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: {
      ...sandbox,
      build: (build) => {
        built ??= sandbox.build(build);
        return built;
      },
    },
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
    pubsub: f.pubsub,
  };
  ana = (await addMember(f.db, f.org.id, "member", "Ana")).id;
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

type Row = typeof workspaceApps.$inferSelect;
async function app(handle = "orders", ownerUserId = ana): Promise<Row> {
  const [row] = await f.db
    .insert(workspaceApps)
    .values({ orgId: f.org.id, handle, name: "Orders", ownerUserId })
    .returning();
  if (!row) throw new Error("no app");
  const by = { userId: ownerUserId };
  const change = { orgId: f.org.id, appId: row.id, base: null, files: source(APP), message: "First", by };
  const kept = await submitAppVersion(deps, change);
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  return row;
}
const openToAll = (of: Row, userId: string | null = null, level: "use" | "edit" = "use") =>
  f.db.insert(workspaceAppAudience).values({ orgId: f.org.id, appId: of.id, userId, level });
const asking = (userId = ana, handle = "orders") => ({ orgId: f.org.id, userId, app: handle });
const act = (what: AppStateAct, userId = ana, handle = "orders") => changeAppState(deps, asking(userId, handle), what);
/** What the jobs do once a change is kept. */
const settle = () =>
  drainOutbox(f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(deps, { id: String(payload.appId), orgId: String(orgId) }, payload),
  });
const stateOf = async (handle = "orders") =>
  (await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id })).find((one) => one.handle === handle)?.standing;
const call = async (tool: string, userId = ana, handle = "orders") => {
  const answer = await callFromPage(deps, asking(userId, handle), { tool, input: {}, watch: false });
  return answer.ok ? "ok" : [answer.error.code, answer.error.reason].filter(Boolean).join(" ");
};
/** What its log says of its states. */
const audited = async () =>
  (
    await f.db
      .select({ action: auditLog.action, actor: auditLog.actorId, details: auditLog.details })
      .from(auditLog)
      .where(and(like(auditLog.action, "workspace_app.%"), ne(auditLog.action, "workspace_app.version_live")))
      .orderBy(auditLog.createdAt, auditLog.id)
  ).map(({ action, actor, details }) =>
    [action.slice("workspace_app.".length), actor && (actor === ana ? "ana" : "other"), details.reason]
      .filter(Boolean)
      .join(" "),
  );
/** What stands in someone's inbox of their apps: `kind reason`. */
const inbox = async (userId = ana) =>
  (
    await f.db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.userId, userId), isNull(notifications.doneAt), like(notifications.kind, "workspace_app%")),
      )
  ).map(({ kind, latest }) =>
    [kind.slice("workspace_app_".length), (latest as { reason?: string }).reason].filter(Boolean).join(" "),
  );
const killed = (appId: string, times: number[]) =>
  pauseKilledApps(deps, [{ appId, orgId: f.org.id, inARow: times.length, reason: "memory", times }]);
/** Five kills, the last one now. */
const five = () => [4, 3, 2, 1, 0].map((n) => Date.now() - n);
const hold = (state: "hold" | "active") =>
  setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, { state, reason: null, notice: "shown" });

describe("a person pauses an app", () => {
  test("it answers people's reads and nothing else, says who paused it, and goes on as it is resumed", async () => {
    const { id } = await app();
    expect(await call("add")).toBe("ok");
    expect(await act("pause")).toMatchObject({ state: "paused", reason: "person", by: { name: "Ana" } });
    expect(await call("list")).toBe("ok");
    expect(await call("add")).toBe("paused person");
    // The page loads, and its host has the reason.
    expect(await openAppPage(deps, asking())).toMatchObject({
      page: { version: 1 },
      standing: { state: "paused", reason: "person", by: { name: "Ana" } },
    });
    expect(await listWorkspaceApps(f.db, f.org.id, ana)).toMatchObject({ apps: [{ id, state: "paused" }] });
    expect(await act("resume")).toMatchObject({ state: "live", reasons: [] });
    expect(await call("add")).toBe("ok");
    expect(await audited()).toEqual(["paused ana", "resumed ana"]);
    // They did it themselves: nobody is told.
    await settle();
    expect(await inbox()).toEqual([]);
  });

  test("a read that needs something outside is refused, for the pause and not for the address", async () => {
    await app();
    expect(await call("look")).toBe("host_not_approved");
    await act("pause");
    expect(await call("look")).toBe("paused person");
  });

  test("whoever manages the workspace's apps may, whoever did it before, and nobody else finds the app", async () => {
    const row = await app();
    await openToAll(row);
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await expect(act("pause", bia.id)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await act("pause", f.owner.id);
    // Twice is once: whoever paused it first did.
    expect(await act("pause")).toMatchObject({ by: { name: f.owner.name } });
    expect(await act("resume")).toMatchObject({ state: "live" });
    expect(await audited()).toEqual(["paused other", "resumed ana"]);
  });

  test("a hold comes first on the page, nothing is resumed under it, and the app is still paused after it", async () => {
    await app();
    await hold("hold");
    expect(await act("pause")).toMatchObject({ reason: "workspace_hold", reasons: ["workspace_hold", "person"] });
    await expect(act("resume")).rejects.toThrow();
    await hold("active");
    expect(await stateOf()).toMatchObject({ state: "paused", reasons: ["person"] });
  });
});

describe("the platform pauses an app", () => {
  test("its code kept being ended five times in a row, until a person resumes it, which starts the count over", async () => {
    const { id } = await app();
    const times = five();
    await killed(id, times.slice(1));
    expect(await stateOf()).toMatchObject({ state: "live" });
    await killed(id, times);
    await killed(id, times);
    expect(await stateOf()).toMatchObject({ state: "paused", reason: "killed" });
    expect(await call("list")).toBe("ok");
    expect(await call("add")).toBe("paused killed");
    await settle();
    await settle();
    expect(await inbox()).toEqual(["paused killed"]);
    expect(await act("resume")).toMatchObject({ state: "live" });
    await settle();
    expect(await inbox()).toEqual([]);
    // The App sandbox still tells of the ones before.
    await killed(id, times);
    await killed(id, [...times.slice(1), Date.now() + 1]);
    expect(await stateOf()).toMatchObject({ state: "live" });
    await killed(
      id,
      [1, 2, 3, 4, 5].map((n) => Date.now() + n * 1000),
    );
    expect(await stateOf()).toMatchObject({ reason: "killed" });
    await settle();
    expect(await inbox()).toEqual(["paused killed"]);
    expect(await audited()).toEqual(["paused killed", "resumed ana", "paused killed"]);
  });

  test("the workspace's apps used the day's computing: all of them, until the day turns or the limit is raised", async () => {
    await app();
    await app("stock");
    const tomorrow = new Date(Date.now() + 3_600_000);
    await pauseForComputing(deps, f.org.id, () => tomorrow);
    await pauseForComputing(deps, f.org.id, () => tomorrow);
    expect(await stateOf("stock")).toMatchObject({ reason: "computing" });
    // A person's resume doesn't bring the day's end closer.
    expect(await act("resume")).toMatchObject({ reason: "computing" });
    expect(await inbox(f.owner.id)).toEqual(["paused computing"]);
    await pauseForComputing(deps, f.org.id, () => null);
    expect(await stateOf()).toMatchObject({ state: "live" });
    expect(await inbox(f.owner.id)).toEqual([]);
    // The next day's. It ends by the clock alone, and what is said of it with the next sweep.
    await pauseForComputing(deps, f.org.id, () => new Date(Date.now() + 60_000));
    await f.db.update(schema.organizations).set({ appsPausedUntil: new Date(Date.now() - 1) });
    expect(await call("add")).toBe("ok");
    expect(await inbox(f.owner.id)).toEqual(["paused computing"]);
    await sweepAppPauses(deps);
    expect(await inbox(f.owner.id)).toEqual([]);
    // One entry for the workspace, not one for each app.
    expect(await audited()).toEqual(["computing_reached", "computing_over", "computing_reached", "computing_over"]);
  });

  test("it was built for a protocol number that isn't kept: until a Version built since is live", async () => {
    const { id } = await app();
    await f.db.update(workspaceAppVersions).set({ protocol: 0 }).where(eq(workspaceAppVersions.appId, id));
    expect(await call("add")).toBe("paused outdated");
    await sweepAppPauses(deps);
    await settle();
    expect(await inbox()).toEqual(["paused outdated"]);
    expect(await act("resume")).toMatchObject({ reason: "outdated" });
    const again = { orgId: f.org.id, appId: id, base: 1, files: source(APP), message: "Again", by: { userId: ana } };
    expect(await submitAppVersion(deps, again)).toMatchObject({ ok: true, live: true });
    expect(await stateOf()).toMatchObject({ state: "live" });
    await settle();
    expect(await inbox()).toEqual([]);
    expect(await audited()).toEqual(["paused outdated", "resumed outdated"]);
  });

  test("its database failed the server's check: until it passes, whatever a person resumes", async () => {
    const { id } = await app();
    const databases = schema.workspaceAppDatabases;
    await f.db.insert(databases).values({ orgId: f.org.id, appId: id, broken: "a table more", brokenAt: new Date() });
    expect(await call("add")).toBe("paused database");
    expect(await call("list")).toBe("ok");
    await sweepAppPauses(deps);
    await settle();
    expect(await inbox()).toEqual(["paused database"]);
    expect(await act("resume")).toMatchObject({ state: "paused", reason: "database", resumable: false });
    await f.db.update(databases).set({ broken: null, brokenAt: null });
    expect(await stateOf()).toMatchObject({ state: "live" });
    await sweepAppPauses(deps);
    await settle();
    expect(await inbox()).toEqual([]);
    expect(await audited()).toEqual(["paused database", "resumed database"]);
  });

  test("a Draft whose owner is blocked or is deleting their account, until they are back", async () => {
    await app();
    const shared = await app("shared");
    await openToAll(shared);
    await setUserBlocked(deps, ana, { blocked: true, reason: null });
    expect(await stateOf()).toMatchObject({ reason: "owner_away" });
    expect(await stateOf("shared")).toMatchObject({ state: "live" });
    await setUserBlocked(deps, ana, { blocked: false, reason: null });
    expect(await stateOf()).toMatchObject({ state: "live" });
    await scheduleAccountDeletion(deps, ana);
    expect(await stateOf()).toMatchObject({ reason: "owner_away" });
    await restoreAccount(deps, ana);
    expect(await stateOf()).toMatchObject({ state: "live" });
    expect(await audited()).toEqual([
      "paused owner_away",
      "resumed owner_away",
      "paused owner_away",
      "resumed owner_away",
    ]);
  });

  test("one a person had paused stays Paused as the platform's pause ends, and three reasons stand side by side", async () => {
    const { id } = await app();
    await act("pause");
    await killed(id, five());
    await pauseForComputing(deps, f.org.id, () => new Date(Date.now() + 60_000));
    expect(await stateOf()).toMatchObject({ reason: "killed", reasons: ["killed", "computing", "person"] });
    await pauseForComputing(deps, f.org.id, () => null);
    expect(await stateOf()).toMatchObject({ reasons: ["killed", "person"] });
    expect(await act("resume")).toMatchObject({ state: "live" });
  });
});

describe("what the platform paused an app for is said again", () => {
  test("as the app is restored, and not to whoever had put it away", async () => {
    const { id } = await app();
    await killed(id, five());
    await settle();
    await act("archive");
    await settle();
    expect(await inbox()).toEqual([]);
    expect(await act("restore")).toMatchObject({ reason: "killed" });
    await settle();
    expect(await inbox()).toEqual(["paused killed"]);
    await f.db.update(notifications).set({ doneAt: new Date(), doneByUser: true });
    await act("archive");
    await settle();
    await act("restore");
    await settle();
    expect(await inbox()).toEqual([]);
  });

  test("to its owner as they are let back", async () => {
    const { id } = await app();
    await killed(id, five());
    await settle();
    await setUserBlocked(deps, ana, { blocked: true, reason: null });
    await settle();
    expect(await inbox()).toEqual([]);
    expect(await inbox(f.owner.id)).toEqual(["paused killed"]);
    await setUserBlocked(deps, ana, { blocked: false, reason: null });
    await settle();
    expect(await inbox()).toEqual(["paused killed"]);
    expect(await inbox(f.owner.id)).toEqual([]);
  });
});

describe("an app is archived", () => {
  test("as a change of it is built: the change is not kept", async () => {
    const { id } = await app();
    const meanwhile: AppVersionDeps = {
      ...deps,
      blobs: {
        ...deps.blobs,
        // Past everything that is asked before it is kept.
        forOrg: async (orgId) => {
          await act("archive");
          return deps.blobs.forOrg(orgId);
        },
      },
    };
    const change = { orgId: f.org.id, appId: id, base: 1, files: source(APP), message: "Again", by: { userId: ana } };
    await expect(submitAppVersion(meanwhile, change)).rejects.toMatchObject({ code: appArchived().code });
    await act("restore");
    expect((await managedApps(f.db, { orgId: f.org.id, userId: ana }))[0]).toMatchObject({ version: 1 });
    expect(await submitAppVersion(deps, change)).toMatchObject({ ok: true, live: true, version: { number: 2 } });
  });

  test("it is gone from every list but its managers', its page says so to whoever could open it, and it answers nobody", async () => {
    const row = await app();
    await openToAll(row);
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await f.db
      .insert(schema.workspaceAppTools)
      .values({ orgId: f.org.id, appId: row.id, tool: "add", kind: "internal", approval: "app" });
    expect(await appOfferings(f.db, f.org.id)).toHaveLength(1);
    expect(await act("archive")).toMatchObject({ state: "archived", by: { name: "Ana" } });
    expect((await listWorkspaceApps(f.db, f.org.id, ana)).apps).toEqual([]);
    expect(await appOfferings(f.db, f.org.id)).toEqual([]);
    expect(await editableApps(f.db, { orgId: f.org.id, userId: ana })).toEqual([]);
    expect(await call("list", bia.id)).toBe("paused archived");
    expect(await openAppPage(deps, asking(bia.id))).toMatchObject({
      page: null,
      without: "archived",
      standing: { state: "archived", by: { name: "Ana" } },
    });
    expect(await stateOf()).toMatchObject({ state: "archived" });
    // Whoever may not see it learns nothing more than before.
    const cleo = await addMember(f.db, f.org.id, "member", "Cleo");
    await f.db.delete(workspaceAppAudience);
    await expect(openAppPage(deps, asking(cleo.id))).rejects.toMatchObject({ code: "workspace_app.not_open" });
    await expect(act("pause")).rejects.toMatchObject({ code: appArchived().code });
    expect(await act("restore", f.owner.id)).toMatchObject({ state: "live" });
    expect(await call("add")).toBe("ok");
    expect(await appOfferings(f.db, f.org.id)).toHaveLength(1);
    expect(await audited()).toEqual(["archived ana", "restored other"]);
  });

  test("it keeps its handle, counts toward no limit, and comes back only where there is room", async () => {
    await app();
    await act("archive");
    const make = (name: string) =>
      createWorkspaceApp(f.db, { orgId: f.org.id, ownerUserId: ana, agentId: f.agent.id, name });
    expect((await make("Orders")).handle).toBe("orders-2");
    for (const name of ["Two", "Three", "Four", "Five"]) await make(name);
    await expect(act("restore")).rejects.toMatchObject({ code: "workspace_app.drafts_limit" });
    await act("archive", ana, "two");
    expect(await act("restore")).toMatchObject({ state: "live", app: { handle: "orders" } });
  });

  test("one that a person had paused comes back Paused", async () => {
    await app();
    await act("pause");
    await act("archive");
    expect(await act("restore")).toMatchObject({ state: "paused", reason: "person" });
  });

  test("what it asked to reach leaves the inbox, can't be decided, and is asked again as it is restored", async () => {
    await app();
    const who = { type: "everyone" } as const;
    const { request } = await changeAppAccess(deps, asking(), { changes: [{ who, level: "use" }], send: true });
    if (!request) throw new Error("nothing asked");
    expect(await inbox(f.owner.id)).toEqual(["request"]);
    await act("archive");
    await settle();
    expect(await inbox(f.owner.id)).toEqual([]);
    const decide = () =>
      decideReachRequest(deps, { orgId: f.org.id, userId: f.owner.id, request: request.id }, [{ id: "everyone" }]);
    await expect(decide()).rejects.toMatchObject({ code: "workspace_app.archived" });
    const wider = changeAppAccess(deps, asking(), { changes: [{ who, level: "edit" }] });
    await expect(wider).rejects.toMatchObject({ code: "workspace_app.archived" });
    await act("restore");
    await settle();
    expect(await inbox(f.owner.id)).toEqual(["request"]);
  });
});

describe("an app's owner leaves", () => {
  const ownerOf = async ({ id }: Row) =>
    (await f.db.select().from(workspaceApps).where(eq(workspaceApps.id, id)))[0]?.ownerUserId;

  test("a Draft is Paused for its new owner to resume, and one with an audience goes on", async () => {
    const draft = await app();
    const shared = await app("shared");
    await openToAll(shared, f.owner.id, "edit");
    await removeMember(f.db, ana, f.org.id, ana, { pubsub: f.pubsub });
    expect(await ownerOf(draft)).toBe(f.owner.id);
    expect(await ownerOf(shared)).toBe(f.owner.id);
    expect(await stateOf()).toMatchObject({ state: "paused", reasons: ["owner_left"] });
    expect(await stateOf("shared")).toMatchObject({ state: "live" });
    await settle();
    await settle();
    expect((await inbox(f.owner.id)).sort()).toEqual(["passed", "paused owner_left"]);
    expect(await act("resume", f.owner.id)).toMatchObject({ state: "live" });
    await settle();
    expect(await inbox(f.owner.id)).toEqual(["passed"]);
    // The app is the owner's: the audience says nothing of them any more.
    expect(await f.db.$count(workspaceAppAudience)).toBe(0);
  });

  test("whoever removes them gets it, and it passes on again as they leave", async () => {
    const row = await app();
    const bia = await addMember(f.db, f.org.id, "admin", "Bia");
    await removeMember(f.db, bia.id, f.org.id, ana, { pubsub: f.pubsub });
    expect(await ownerOf(row)).toBe(bia.id);
    await settle();
    expect(await inbox(bia.id)).toEqual(["paused owner_left"]);
    await removeMember(f.db, bia.id, f.org.id, bia.id, { pubsub: f.pubsub });
    expect(await ownerOf(row)).toBe(f.owner.id);
    expect(await stateOf()).toMatchObject({ reasons: ["owner_left"] });
    await settle();
    expect(await inbox(f.owner.id)).toEqual(["paused owner_left"]);
  });

  test("an outside collaborator who removes them doesn't get it", async () => {
    const row = await app();
    const outside = await addMember(f.db, f.org.id, "admin", "Bia");
    await f.db
      .update(organizationMembers)
      .set({ outsideOf: "Example Consulting" })
      .where(eq(organizationMembers.userId, outside.id));
    await removeMember(f.db, outside.id, f.org.id, ana, { pubsub: f.pubsub });
    expect(await ownerOf(row)).toBe(f.owner.id);
  });

  test("two leave at once: their apps end with someone who is there", async () => {
    const bia = await addMember(f.db, f.org.id, "admin", "Bia");
    const [one, other] = [await app(), await app("stock", bia.id)];
    await Promise.all([
      removeMember(f.db, bia.id, f.org.id, bia.id, { pubsub: f.pubsub }),
      removeMember(f.db, ana, f.org.id, ana, { pubsub: f.pubsub }),
    ]);
    expect([await ownerOf(one), await ownerOf(other)]).toEqual([f.owner.id, f.owner.id]);
  });

  test("a deleted account's pass on as the ones of who leaves", async () => {
    const row = await app();
    await scheduleAccountDeletion(deps, ana);
    await f.db
      .update(schema.users)
      .set({ deletionDueAt: new Date(0) })
      .where(eq(schema.users.id, ana));
    expect(await purgeAccount(deps, ana)).toBe(true);
    expect(await ownerOf(row)).toBe(f.owner.id);
    expect(await stateOf()).toMatchObject({ reasons: ["owner_left"] });
  });

  test("an app nobody owns is looked after by whoever manages the workspace's apps", async () => {
    const row = await app();
    await f.db.update(workspaceApps).set({ ownerUserId: null }).where(eq(workspaceApps.id, row.id));
    await killed(row.id, five());
    await settle();
    expect(await inbox(f.owner.id)).toEqual(["paused killed"]);
    expect(await act("resume", f.owner.id)).toMatchObject({ state: "live" });
  });

  test("an Archived one passes on as it is", async () => {
    const row = await app();
    await act("archive");
    await removeMember(f.db, ana, f.org.id, ana, { pubsub: f.pubsub });
    await settle();
    expect(await ownerOf(row)).toBe(f.owner.id);
    expect(await inbox(f.owner.id)).toEqual([]);
    expect(await act("restore", f.owner.id)).toMatchObject({ state: "live" });
  });
});

describe("the list of every app", () => {
  test("whoever manages the apps sees them all, one with no Version too, and an owner their own", async () => {
    const row = await app();
    await openToAll(row);
    await openToAll(row, f.owner.id, "edit");
    await createWorkspaceApp(f.db, { orgId: f.org.id, ownerUserId: f.owner.id, agentId: f.agent.id, name: "Stock" });
    const all = await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id });
    expect(all).toMatchObject([
      {
        handle: "orders",
        draft: false,
        owner: { name: "Ana" },
        version: 1,
        hasPage: true,
        level: "edit",
        audience: { everyone: true, roles: 0, people: 1 },
        tools: 3,
        offered: 0,
        standing: { state: "live" },
      },
      { handle: "stock", draft: true, version: null, hasPage: false, tools: 0 },
    ]);
    expect((await managedApps(f.db, { orgId: f.org.id, userId: ana })).map(({ handle }) => handle)).toEqual(["orders"]);
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    expect(await managedApps(f.db, { orgId: f.org.id, userId: bia.id })).toEqual([]);
  });
});
