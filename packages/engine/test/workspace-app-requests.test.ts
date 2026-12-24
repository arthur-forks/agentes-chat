/** Opening an app to others goes through a request, piece by piece (ADR 0401 §3 to §5). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, orgTopic, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, ne, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppLevel,
  type AppPageDeps,
  type AppVersionDeps,
  type AudienceChange,
  appAccess,
  appTools,
  appVersionPage,
  callFromPage,
  changeAppAccess,
  changeAppState,
  createAppWatchers,
  createRole,
  createWorkspaceApp,
  decideAppTool,
  decideReachRequest,
  editableApp,
  listWorkspaceApps,
  makeVersionLive,
  managedApps,
  openAppPage,
  putLive,
  type ReachSubject,
  reachRequest,
  removeMember,
  removeWorkspaceApp,
  renameAppHandle,
  requestedSkill,
  sendReachRequest,
  setAppsOn,
  setGoesLiveAlone,
  setMemberRoles,
  setOrgStanding,
  submitAppVersion,
  withdrawReachRequest,
} from "../src/index";
import { addMember, type Fixture, setup } from "./fixtures";

const tool = (made: "query" | "mutation", more = "") =>
  `${made}({ description: "Does it", input: z.object({}), output: z.any()${more} }, async (ctx) => ctx.caller.person ?? null)`;
const LIST = { list: tool("query") };
const SKILL = "---\nname: refunds\ndescription: How refunds are made\n---\nAsk for the receipt first.\n";
/** An app with a page and these tools. */
const appOf = (orders: Record<string, string>, more: Record<string, string> = {}, hosts: unknown[] = []) => ({
  "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
void mutation, query, z;
export default defineApp({ name: "Orders", description: "Keeps orders", language: "en", hosts: ${JSON.stringify(hosts)}, tools: { orders: { ${Object.entries(
    orders,
  )
    .map(([name, made]) => `${name}: ${made}`)
    .join(", ")} } } });
`,
  "page.tsx": "export default function Page() { return <p>Hello</p>; }\n",
  ...more,
});

const sandbox = createFakeAppSandbox();
/** One build of each source for all the tests: they are about what comes after it. */
const built = new Map<string, ReturnType<typeof sandbox.build>>();
const buildOnce: typeof sandbox.build = (build) => {
  const key = JSON.stringify(build.files.map(({ path, data }) => [path, new TextDecoder().decode(data)]));
  const made = built.get(key) ?? sandbox.build(build);
  built.set(key, made);
  return made;
};
afterAll(() => sandbox.close());

const EVERYONE: ReachSubject = { type: "everyone" };
const person = (id: string): ReachSubject => ({ type: "person", id });
const role = (id: string): ReachSubject => ({ type: "role", id });
const to = (who: ReachSubject, level: AppLevel | null = "use"): AudienceChange => ({ who, level });

let f: Fixture;
let deps: AppVersionDeps & AppPageDeps;
let app: { id: string };
/** Ana owns the app and Bia manages the workspace's apps, neither being the workspace's owner. Caio is a member. */
let [ana, bia, caio] = ["", "", ""];
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: { ...sandbox, build: buildOnce },
    appDatabases: null,
    rateLimiter: createMemoryRateLimiter(),
    pubsub: f.pubsub,
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
  };
  ana = (await addMember(f.db, f.org.id, "member", "Ana")).id;
  bia = (await addMember(f.db, f.org.id, "member", "Bia")).id;
  caio = (await addMember(f.db, f.org.id, "member", "Caio")).id;
  const keepers = await createRole(f.db, f.owner.id, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(f.db, f.owner.id, f.org.id, bia, [keepers.id]);
  const values = { orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: ana };
  const [made] = await f.db.insert(schema.workspaceApps).values(values).returning();
  app = made as typeof app;
  await version(LIST, null);
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

async function version(
  orders: Record<string, string>,
  base: number | null,
  more?: Record<string, string>,
  userId = ana,
  hosts?: unknown[],
) {
  const by = { userId };
  const files = source(appOf(orders, more, hosts));
  const kept = await submitAppVersion(deps, { orgId: f.org.id, appId: app.id, base, files, message: "A change", by });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  return kept;
}
const by = (userId: string) => ({ orgId: f.org.id, userId, app: "orders" });
const ask = async (userId: string, changes: AudienceChange[], more: { tools?: boolean; why?: string } = {}) => {
  const { request } = await changeAppAccess(deps, by(userId), { changes, ...more });
  if (!request) throw new Error("nothing was asked");
  return request;
};
const decide = (userId: string, request: { id: string }, ids: string[]) =>
  decideReachRequest(
    deps,
    { orgId: f.org.id, userId, request: request.id },
    ids.map((id) => ({ id })),
  );
/** Opens the app to them, as Bia does. */
const open = async (changes: AudienceChange[]) => {
  const request = await ask(ana, changes);
  return decide(
    bia,
    request,
    request.pieces.map(({ id }) => id),
  );
};
const levelOf = async (userId: string) =>
  (await listWorkspaceApps(f.db, f.org.id, userId)).apps.find(({ id }) => id === app.id)?.level ?? null;
const waiting = async () =>
  (
    await f.db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "workspace_app_request"), isNull(schema.notifications.doneAt)))
  ).map(({ userId, source, waiting }) => ({ userId, request: source.requestId, waiting }));
const audited = async () =>
  (await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, app.id))).map(
    ({ action, actorId, details }) => ({ action: action.replace("workspace_app.", ""), actorId, ...details }),
  );

describe("asking", () => {
  test("an owner who can't decide sends it to the inbox of whoever can, and nothing is open meanwhile", async () => {
    const request = await ask(ana, [to(EVERYONE), to(person(caio), "edit")], { why: "The team keeps orders in it" });
    expect(request).toMatchObject({
      status: "pending",
      version: 1,
      sent: true,
      decides: false,
      why: "The team keeps orders in it",
      pieces: [
        { id: "audience:everyone", kind: "audience", level: "use" },
        { id: `audience:person:${caio}`, level: "edit" },
      ],
    });
    // The workspace's owner holds every key, so nobody is named as the one to ask.
    expect(request.decider).toBeNull();
    const told = await waiting();
    expect(new Set(told.map(({ userId }) => userId))).toEqual(new Set([bia, f.owner.id]));
    for (const one of told) expect(one).toMatchObject({ request: request.id, waiting: true });
    expect(await levelOf(caio)).toBeNull();
    expect(await openAppPage(deps, by(ana))).toMatchObject({ app: { draft: true }, asks: true });
  });

  test("whoever decides what they ask is sent nothing", async () => {
    expect(await ask(bia, [to(EVERYONE)])).toMatchObject({ sent: false, decides: true });
    expect(await waiting()).toEqual([]);
  });

  test("another ask adds to the one that is open and takes its place, in the inbox too", async () => {
    const first = await ask(ana, [to(EVERYONE)]);
    const second = await ask(ana, [to(person(caio), "edit")], { tools: true });
    expect(second.pieces.map(({ id }) => id)).toEqual([
      "audience:everyone",
      `audience:person:${caio}`,
      "tool:orders.list",
    ]);
    expect(await reachRequest(f.db, { ...by(ana), request: first.id })).toMatchObject({
      status: "superseded",
      next: { id: second.id, version: 1 },
    });
    expect(new Set((await waiting()).map(({ request }) => request))).toEqual(new Set([second.id]));
    await expect(decide(bia, first, ["audience:everyone"])).rejects.toMatchObject({
      code: "workspace_app.request_closed",
    });
    // The same again is the same request.
    expect((await ask(ana, [to(EVERYONE)])).id).toBe(second.id);

    const none = await changeAppAccess(deps, by(ana), {
      changes: [to(EVERYONE, null), to(person(caio), null)],
      tools: false,
    });
    expect(none.request).toBeNull();
    expect(await waiting()).toEqual([]);
  });

  test("only its owner and whoever manages apps ask or read it, and to anyone else it isn't there", async () => {
    await open([to(person(caio), "edit")]);
    const request = await ask(ana, [to(EVERYONE)]);
    await expect(changeAppAccess(deps, by(caio), { changes: [to(EVERYONE)] })).rejects.toMatchObject({
      code: "workspace_app.not_found",
    });
    await expect(appAccess(f.db, by(caio))).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await expect(reachRequest(f.db, { ...by(caio), request: request.id })).rejects.toMatchObject({
      code: "workspace_app.no_request",
    });
    await expect(ask(ana, [to(person("nobody"))])).rejects.toMatchObject({ code: "workspace_app.no_such_subject" });
  });
});

describe("deciding", () => {
  test("what is ticked is approved and the rest declined, each an entry of the log, and who asked hears", async () => {
    const request = await ask(ana, [to(EVERYONE), to(person(caio), "edit")], { tools: true });
    const done = await decide(bia, request, ["audience:everyone", "tool:orders.list"]);
    expect(done).toMatchObject({
      status: "approved",
      approved: ["audience:everyone", "tool:orders.list"],
      decidedBy: { id: bia, name: "Bia" },
    });
    expect(await levelOf(caio)).toBe("use");
    expect((await appTools(f.db, by(ana))).tools[0]?.offered).toBe(true);
    expect(await appAccess(f.db, by(ana))).toMatchObject({
      app: { draft: false },
      audience: [{ who: EVERYONE, level: "use" }],
      tools: { count: 1, offered: 1 },
      request: null,
    });
    expect(await waiting()).toEqual([]);
    expect(await audited()).toMatchObject([
      { action: "version_live", actorId: ana, version: 1, before: null },
      { action: "reach_requested", actorId: ana, kind: "audience", who: EVERYONE, level: "use" },
      { action: "reach_requested", kind: "audience", who: person(caio), level: "edit" },
      { action: "reach_requested", kind: "tool", tool: "orders.list" },
      { action: "reach_approved", actorId: bia, who: EVERYONE },
      { action: "reach_declined", actorId: bia, who: person(caio) },
      { action: "tool_offered", actorId: bia, tool: "orders.list" },
    ]);
    const told = await f.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "workspace_app_decided"));
    expect(told).toMatchObject([{ userId: ana, waiting: false, latest: { reason: "approved" } }]);
  });

  test("two who decide at once: the first counts, and the second reads how it ended", async () => {
    const request = await ask(ana, [to(EVERYONE)]);
    const both = await Promise.allSettled([
      decide(bia, request, ["audience:everyone"]),
      decide(f.owner.id, request, []),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "workspace_app.request_closed" },
    });
  });

  test("on hold a workspace adds nothing: its approval waits, and it may still be declined", async () => {
    const stand = (state: "hold" | "active") =>
      setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, { state, reason: null, notice: "shown" });
    const request = await ask(ana, [{ who: { type: "everyone" }, level: "use" }]);
    await stand("hold");
    await expect(decide(bia, request, ["audience:everyone"])).rejects.toMatchObject({ code: "org.paused" });
    await stand("active");
    expect(await decide(bia, request, ["audience:everyone"])).toMatchObject({ status: "approved" });
    const more = await ask(ana, [{ who: { type: "everyone" }, level: "edit" }]);
    await stand("hold");
    expect(await decide(bia, more, [])).toMatchObject({ status: "declined" });
  });

  test("the owner, someone who lost the key and one who asks for what isn't there decide nothing", async () => {
    const request = await ask(ana, [to(EVERYONE)]);
    await expect(decide(ana, request, ["audience:everyone"])).rejects.toMatchObject({
      code: "workspace_app.not_manager",
    });
    await expect(decide(bia, request, ["tool:orders.list"])).rejects.toMatchObject({
      code: "workspace_app.no_such_piece",
    });
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia, []);
    await expect(decide(bia, request, ["audience:everyone"])).rejects.toMatchObject({
      code: "workspace_app.no_request",
    });
    expect(await levelOf(caio)).toBeNull();
  });

  test("someone who manages apps approves the Reach of their own app, and the log says so", async () => {
    await f.db.update(schema.workspaceApps).set({ ownerUserId: bia }).where(eq(schema.workspaceApps.id, app.id));
    await decide(bia, await ask(bia, [to(EVERYONE)]), ["audience:everyone"]);
    expect(await levelOf(caio)).toBe("use");
    expect((await audited()).at(-1)).toMatchObject({ action: "reach_approved", actorId: bia });
  });

  test("what waits is in the inbox of whoever holds the key by now, and of nobody who lost it", async () => {
    const request = await ask(ana, [to(EVERYONE)]);
    const roles = await f.db.select().from(schema.orgRoles).where(eq(schema.orgRoles.name, "Keepers"));
    const keepers = roles[0]?.id as string;
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [keepers]);
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia, []);
    const told = await waiting();
    expect(new Set(told.map(({ userId }) => userId))).toEqual(new Set([caio, f.owner.id]));
    expect(told).toHaveLength(2);
    expect(await decide(caio, request, ["audience:everyone"])).toMatchObject({ status: "approved" });
  });

  test("whoever left the workspace meanwhile is nobody to open it to", async () => {
    const request = await ask(ana, [to(person(caio))]);
    await removeMember(f.db, f.owner.id, f.org.id, caio);
    expect(await decide(bia, request, [`audience:person:${caio}`])).toMatchObject({ status: "declined", approved: [] });
    expect((await openAppPage(deps, by(ana))).app.draft).toBe(true);
  });

  test("a request goes with its app, out of the inbox too, and one taken back is over", async () => {
    const back = await ask(ana, [to(EVERYONE)]);
    await withdrawReachRequest(deps, { ...by(ana), request: back.id });
    expect(await waiting()).toEqual([]);
    await expect(decide(bia, back, [])).rejects.toMatchObject({ code: "workspace_app.request_closed" });

    const request = await ask(ana, [to(EVERYONE)]);
    await removeWorkspaceApp({ ...deps }, { orgId: f.org.id, id: app.id });
    expect(await waiting()).toEqual([]);
    await expect(decide(bia, request, ["audience:everyone"])).rejects.toMatchObject({
      code: "workspace_app.no_request",
    });
  });

  test("a Version that was never live goes live with the approval", async () => {
    await f.db.update(schema.workspaceApps).set({ liveVersionId: null }).where(eq(schema.workspaceApps.id, app.id));
    await open([to(person(caio))]);
    expect((await openAppPage(deps, by(caio))).page?.version).toBe(1);
  });
});

describe("the audience", () => {
  test("by name, by role or as everyone, with the most any of them gives", async () => {
    const buyers = await createRole(f.db, f.owner.id, f.org.id, { name: "Buyers", permissions: [] });
    await open([to(role(buyers.id), "edit")]);
    expect(await levelOf(caio)).toBeNull();
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [buyers.id]);
    expect(await levelOf(caio)).toBe("edit");
    expect(await levelOf(bia)).toBeNull();
    await open([to(EVERYONE)]);
    expect(await levelOf(bia)).toBe("use");
    expect(await levelOf(caio)).toBe("edit");
    // Gone with the role, and every screen hears of a role's change.
    await changeAppAccess(deps, by(ana), { changes: [to(EVERYONE, null)] });
    const heard: string[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (message) => heard.push(JSON.stringify(message)));
    await setMemberRoles(f.db, f.owner.id, f.org.id, caio, [], { pubsub: f.pubsub });
    expect(await levelOf(caio)).toBeNull();
    expect(heard.some((one) => one.includes('"org.members"'))).toBe(true);
  });

  test("outside it the app isn't there, and a direct link names the owner to ask", async () => {
    await open([to(person(caio))]);
    await expect(openAppPage(deps, by(bia))).rejects.toMatchObject({
      code: "workspace_app.not_open",
      params: { app: "Orders", owner: "Ana" },
    });
    // Not in the one list that the sidebar, "More apps", "Go to…" and search are drawn from, though Bia manages apps.
    expect((await listWorkspaceApps(f.db, f.org.id, bia)).apps).toEqual([]);
    await expect(editableApp(f.db, { orgId: f.org.id, userId: caio, handle: "orders" })).rejects.toMatchObject({
      code: "workspace_app.not_found",
    });
  });

  test("the page and the app's own tools hear who is looking and at what level", async () => {
    await open([to(EVERYONE), to(person(caio), "edit")]);
    const asks = (userId: string) => callFromPage(deps, by(userId), { tool: "orders.list", input: {}, watch: false });
    expect((await openAppPage(deps, by(bia))).viewer).toEqual({ id: bia, name: "Bia", level: "use" });
    expect(await asks(bia)).toEqual({ ok: true, value: { id: bia, name: "Bia", level: "use" } });
    expect(await asks(caio)).toEqual({ ok: true, value: { id: caio, name: "Caio", level: "edit" } });
    expect(await asks(ana)).toMatchObject({ value: { name: "Ana", level: "edit" } });
  });

  test("the edit level reads and changes the app, and is still what a build ends with", async () => {
    await open([to(person(caio), "edit"), to(person(bia))]);
    const editable = (userId: string) => editableApp(f.db, { orgId: f.org.id, userId, handle: "orders" });
    expect((await editable(caio)).id).toBe(app.id);
    await expect(editable(bia)).rejects.toMatchObject({ code: "workspace_app.not_found" });
  });

  test("taking someone out needs no approval, holds at once and is told to every screen", async () => {
    await open([to(EVERYONE), to(person(caio), "edit")]);
    const heard: string[] = [];
    f.pubsub.subscribe(orgTopic(f.org.id), (message) => heard.push(JSON.stringify(message)));
    await changeAppAccess(deps, by(ana), { changes: [to(person(caio), "use")] });
    expect(await levelOf(caio)).toBe("use");
    await changeAppAccess(deps, by(bia), { changes: [to(EVERYONE, null), to(person(caio), null)] });
    await expect(callFromPage(deps, by(caio), { tool: "orders.list", input: {}, watch: false })).rejects.toMatchObject({
      code: "workspace_app.not_open",
    });
    expect(heard.some((one) => one.includes("workspace_apps.changed"))).toBe(true);
    expect((await listWorkspaceApps(f.db, f.org.id, caio)).apps).toEqual([]);
    expect((await audited()).slice(-3)).toMatchObject([
      { action: "reach_taken_back", actorId: ana, who: person(caio), level: "edit", keeps: "use" },
      { action: "reach_taken_back", actorId: bia, who: EVERYONE, level: "use" },
      { action: "reach_taken_back", actorId: bia, who: person(caio), level: "use" },
    ]);
    // From use to edit is asked again.
    expect((await ask(ana, [to(person(caio), "edit")])).pieces).toMatchObject([{ level: "edit" }]);
  });

  test("an app others use is no Draft: it leaves its owner room for five, and keeps its handle", async () => {
    const draft = (n: number) =>
      createWorkspaceApp(f.db, { orgId: f.org.id, ownerUserId: ana, agentId: f.agent.id, name: `App ${n}` });
    for (let n = 1; n <= 4; n++) await draft(n);
    await expect(draft(5)).rejects.toMatchObject({ code: "workspace_app.drafts_limit" });
    await open([to(EVERYONE)]);
    await draft(5);
    const mine = await editableApp(f.db, { orgId: f.org.id, userId: ana, handle: "orders" });
    await expect(renameAppHandle(deps, mine, "sales")).rejects.toMatchObject({ code: "workspace_app.handle_fixed" });
  });
});

describe("a later Version", () => {
  const offerAll = async () => {
    const request = await ask(ana, [], { tools: true });
    await decide(
      bia,
      request,
      request.pieces.map(({ id }) => id),
    );
  };

  test("asks for something else: the earlier card leads to the new one, which the inbox holds", async () => {
    const first = await ask(ana, [to(EVERYONE)], { tools: true });
    await version({ ...LIST, add: tool("mutation") }, 1);
    const old = await reachRequest(f.db, { ...by(bia), request: first.id });
    expect(old).toMatchObject({ status: "superseded", version: 1, next: { version: 2 } });
    const now = await reachRequest(f.db, { ...by(bia), request: old.next?.id ?? "" });
    expect(now.pieces.map(({ id }) => id)).toEqual(["audience:everyone", "tool:orders.list", "tool:orders.add"]);
    expect(new Set((await waiting()).map(({ request }) => request))).toEqual(new Set([now.id]));
  });

  test("that asks for the same leaves the request on the Version it names, and it says there is a newer one", async () => {
    const first = await ask(ana, [to(EVERYONE)], { tools: true });
    await version(LIST, 1, { "notes.md": "More" });
    expect(await reachRequest(f.db, { ...by(bia), request: first.id })).toMatchObject({
      status: "pending",
      version: 1,
      newer: 2,
    });
  });

  test("that asks for the same in other words is what the request tells of, and what its approval opens", async () => {
    const first = await ask(ana, [to(EVERYONE)], { tools: true });
    const words = LIST.list.replace("Does it", "Lists what the shop owes");
    await version({ list: words }, 1);
    const read = await reachRequest(f.db, { ...by(bia), request: first.id });
    expect(read).toMatchObject({ status: "pending", version: 1, opens: 2 });
    expect(JSON.stringify(read.pieces)).toContain("Lists what the shop owes");
  });

  test("without the only thing that was asked leaves nothing to decide", async () => {
    const first = await ask(ana, [], { tools: true });
    await version({}, 1);
    expect((await reachRequest(f.db, { ...by(bia), request: first.id })).status).toBe("withdrawn");
    expect(await waiting()).toEqual([]);
  });

  test("with a new tool, or one that does more, asks for it where agents are offered the rest", async () => {
    await version({ ...LIST, tidy: tool("mutation") }, 1);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    await offerAll();
    await version({ list: tool("mutation"), tidy: tool("mutation"), add: tool("mutation") }, 2);
    const { request } = await appAccess(f.db, by(ana));
    expect(request).toMatchObject({
      version: 3,
      sent: false,
      askedBy: { userId: ana },
      pieces: [
        { tool: "orders.list", does: "internal" },
        { tool: "orders.add", does: "internal" },
      ],
    });
    // Its owner sends it to who decides.
    const sent = await sendReachRequest(deps, { ...by(ana), request: request?.id ?? "" });
    expect(sent.sent).toBe(true);
    expect(await waiting()).toHaveLength(2);
    // One that was declined isn't asked again by a Version that changes nothing of it.
    await decide(bia, sent, []);
    await version({ list: tool("mutation"), tidy: tool("mutation"), add: tool("mutation") }, 3, { "notes.md": "More" });
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
  });

  test("had built by someone who may edit it goes to those who decide, whom they can't ask", async () => {
    const request = await ask(ana, [to(person(caio), "edit")], { tools: true });
    await decide(
      bia,
      request,
      request.pieces.map(({ id }) => id),
    );
    expect(await waiting()).toEqual([]);
    await setGoesLiveAlone(deps, by(ana), true);
    await version({ ...LIST, add: tool("mutation") }, 1, undefined, caio);
    const { request: made } = await appAccess(f.db, by(ana));
    expect(made).toMatchObject({ sent: true, version: 2, pieces: [{ id: "tool:orders.add" }] });
    expect(new Set((await waiting()).map(({ userId }) => userId))).toEqual(new Set([bia, f.owner.id]));
  });

  test("asks for its new tool only once its owner made it live, who then sends it", async () => {
    const request = await ask(ana, [to(person(caio), "edit")], { tools: true });
    await decide(
      bia,
      request,
      request.pieces.map(({ id }) => id),
    );
    await version({ ...LIST, add: tool("mutation") }, 1, undefined, caio);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    expect(await makeVersionLive(deps, by(ana), { version: 2, live: 1 })).toBeNull();
    const { request: made } = await appAccess(f.db, by(ana));
    expect(made).toMatchObject({ sent: false, askedBy: { userId: ana }, pieces: [{ id: "tool:orders.add" }] });
  });

  test("a tool offered in Settings meanwhile is asked no more", async () => {
    const request = await ask(ana, [to(EVERYONE)], { tools: true });
    await decideAppTool(f.db, by(bia), { tool: "orders.list", kind: "read", offered: true });
    expect((await reachRequest(f.db, { ...by(bia), request: request.id })).pieces.map(({ id }) => id)).toEqual([
      "audience:everyone",
    ]);
  });

  test("says which App skills come with its tools, and opens them", async () => {
    await version(LIST, 1, { "skills/refunds/SKILL.md": SKILL });
    expect((await ask(ana, [to(EVERYONE)])).skills).toEqual([]);
    const request = await ask(ana, [], { tools: true });
    expect(request.skills).toEqual([{ name: "refunds", description: "How refunds are made" }]);
    const read = (name: string) => requestedSkill(deps, { ...by(bia), request: request.id }, name);
    expect((await read("refunds")).text).toContain("Ask for the receipt first.");
    await expect(read("other")).rejects.toMatchObject({ code: "workspace_app.no_skill" });
  });
});

describe("the outside hosts", () => {
  /** A Version that calls them, made from the newest. */
  const reaching = (base: number, hosts: unknown[], orders: Record<string, string> = LIST) =>
    version(orders, base, undefined, ana, hosts);
  const asked = async () => {
    const { request } = await appAccess(f.db, by(ana));
    if (!request) throw new Error("nothing is asked");
    return request;
  };
  const ids = (request: { pieces: { id: string }[] }) => request.pieces.map(({ id }) => id);
  const liveNumber = async () => (await openAppPage(deps, by(ana))).page?.version;
  const API = "api.example.com";
  const takeBack = (userId: string, host: string) =>
    changeAppAccess(deps, by(userId), { changes: [], hostsOut: [host] });
  const SEARCH = { host: "search.example.com", postReads: true };

  test("a Version that calls one waits for it, beside whom the app asks to open to, and goes live as it is approved", async () => {
    await ask(ana, [to(EVERYONE)]);
    expect((await reaching(1, [API, SEARCH, { publicWeb: true }])).live).toBe(false);
    expect(await liveNumber()).toBe(1);
    const request = await asked();
    expect(request).toMatchObject({
      version: 2,
      pieces: [
        { id: "audience:everyone" },
        { id: "host:api.example.com", kind: "host", host: API },
        { id: "host:search.example.com", kind: "host", postReads: true },
        { id: "web", kind: "web", anywhere: true },
      ],
    });
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(2);
    expect((await appAccess(f.db, by(ana))).hosts).toMatchObject([
      { host: API, postReads: false, used: true },
      { host: "search.example.com", postReads: true, used: true },
      { host: "*", used: true },
    ]);
    // The next that calls the same, or fewer, waits for its owner alone, as any does once others use the app.
    expect((await reaching(2, [API])).waits).toBe("owner");
    await makeVersionLive(deps, by(ana), { version: 3, live: 2 });
    expect((await appAccess(f.db, by(ana))).hosts.map(({ used }) => used)).toEqual([true, false, false]);
  });

  test("one that is left out keeps the Version waiting, and the next asks for that one alone", async () => {
    await reaching(1, [API, { publicWeb: true }]);
    await decide(bia, await asked(), ["host:api.example.com"]);
    expect(await liveNumber()).toBe(1);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    await reaching(2, [API, { publicWeb: true }]);
    expect(await asked()).toMatchObject({ version: 3, pieces: [{ id: "web" }] });
    // Without it, there is nothing left to ask.
    expect((await reaching(3, [API])).live).toBe(true);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
  });

  test("a POST that comes to read is asked for by itself", async () => {
    await reaching(1, [SEARCH.host]);
    await decide(bia, await asked(), ["host:search.example.com"]);
    expect((await reaching(2, [SEARCH])).live).toBe(false);
    expect((await asked()).pieces).toEqual([
      { id: "host:search.example.com", kind: "host", host: SEARCH.host, postReads: true },
    ]);
    await decide(bia, await asked(), ["host:search.example.com"]);
    expect(await liveNumber()).toBe(3);
  });

  test("a new tool of a Version that waits is in the same request, and is offered once it is live", async () => {
    const tools = await ask(ana, [], { tools: true });
    await decide(bia, tools, ids(tools));
    await reaching(1, [API], { ...LIST, add: tool("mutation") });
    const request = await asked();
    expect(ids(request)).toEqual(["host:api.example.com", "tool:orders.add"]);
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(2);
    expect((await appTools(f.db, by(ana))).tools).toMatchObject([
      { tool: "orders.list", offered: true, kind: "read" },
      // One that changes things in an app that calls outside acts outside.
      { tool: "orders.add", offered: true, kind: "external" },
    ]);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
  });

  test("an app that never was live asks for its hosts again with whom it opens to", async () => {
    await f.db.update(schema.workspaceApps).set({ liveVersionId: null }).where(eq(schema.workspaceApps.id, app.id));
    await reaching(1, [API]);
    await decide(bia, await asked(), []);
    const request = await ask(ana, [to(person(caio))]);
    expect(ids(request)).toEqual([`audience:person:${caio}`, "host:api.example.com"]);
    await decide(bia, request, ids(request));
    expect((await openAppPage(deps, by(caio))).page?.version).toBe(2);
  });

  test("its owner takes one back at once, and the log says who approved, declined and took back what", async () => {
    await reaching(1, [API, { publicWeb: true }]);
    const host = { kind: "host", host: API };
    await decide(bia, await asked(), ["host:api.example.com"]);
    await expect(takeBack(caio, API)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    expect((await takeBack(ana, API)).hosts).toEqual([]);
    // Twice is once.
    await takeBack(ana, API);
    const reach = (await audited()).filter(({ action }) => action.startsWith("reach_"));
    expect(reach).toMatchObject([
      { action: "reach_requested", actorId: ana, ...host },
      { action: "reach_requested", kind: "web", anywhere: true },
      { action: "reach_approved", actorId: bia, ...host },
      { action: "reach_declined", actorId: bia, kind: "web" },
      { action: "reach_taken_back", actorId: ana, ...host },
    ]);
  });

  test("one taken back while a Version waits for another is asked for with it", async () => {
    await reaching(1, [API]);
    await decide(bia, await asked(), ["host:api.example.com"]);
    await reaching(2, [API, SEARCH]);
    await takeBack(ana, API);
    const request = await asked();
    expect(ids(request)).toEqual(["host:search.example.com", "host:api.example.com"]);
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(3);
  });

  test("one the live Version still calls is asked for again, by its owner or whoever manages apps", async () => {
    await reaching(1, [API, SEARCH]);
    await decide(bia, await asked(), ids(await asked()));
    const missing = async () => (await appAccess(f.db, by(ana))).hostsMissing;
    expect(await missing()).toEqual([]);
    await takeBack(bia, SEARCH.host);
    // The Version stays live, its calls there refused, and nothing is asked by itself.
    expect(await liveNumber()).toBe(2);
    expect(await missing()).toEqual([{ ...SEARCH, asked: false }]);
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    const again = (userId: string, ...hosts: string[]) =>
      changeAppAccess(deps, by(userId), { changes: [], hostsAgain: hosts });
    await expect(again(caio, SEARCH.host)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    // One that is approved, and one it doesn't call, are nothing to ask for.
    expect((await again(ana, API, "other.example.com")).request).toBeNull();
    const { request } = await again(ana, SEARCH.host);
    expect(request).toMatchObject({ version: 2, sent: true, pieces: [{ id: `host:${SEARCH.host}`, postReads: true }] });
    expect(await missing()).toEqual([{ ...SEARCH, asked: true }]);
    await decide(bia, await asked(), [`host:${SEARCH.host}`]);
    expect(await missing()).toEqual([]);
    expect(await liveNumber()).toBe(2);
  });

  test("of an archived app one is still taken back, and none is asked for", async () => {
    await reaching(1, [API]);
    await decide(bia, await asked(), ids(await asked()));
    await changeAppState(deps, by(ana), "archive");
    expect((await takeBack(ana, API)).hosts).toEqual([]);
    await expect(changeAppAccess(deps, by(ana), { changes: [], hostsAgain: [API] })).rejects.toMatchObject({
      code: "workspace_app.archived",
    });
  });

  /** Where a Version stands, and what of its page says so. */
  const stands = async (number: number) => {
    const { version, waitsFor, request, mayAsk } = await appVersionPage(deps, by(ana), number);
    return { state: version.state, waits: waitsFor.map(({ name }) => name), request, mayAsk };
  };
  const readyNow = async () => (await openAppPage(deps, by(ana))).ready;

  test("a later Version that calls the same leaves the request to the one it names, and is ready after it", async () => {
    await reaching(1, [API]);
    const request = await asked();
    expect((await reaching(2, [API])).waits).toBe("approval");
    expect(await asked()).toMatchObject({ id: request.id, version: 2, newer: 3 });
    expect(await stands(3)).toMatchObject({ state: "waits", waits: [API], request: request.id });
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(2);
    expect(await stands(3)).toEqual({ state: "ready", waits: [], request: null, mayAsk: false });
    expect(await readyNow()).toBe(3);
  });

  test("one that calls more asks anew, and one whose part of it was approved is ready", async () => {
    await reaching(1, [API]);
    const first = await asked();
    await reaching(2, [API, SEARCH]);
    const request = await asked();
    expect(request).toMatchObject({ version: 3, pieces: [{ id: "host:api.example.com" }, { postReads: true }] });
    expect(await reachRequest(f.db, { orgId: f.org.id, userId: bia, request: first.id })).toMatchObject({
      status: "superseded",
      next: { id: request.id, version: 3 },
    });
    await decide(bia, request, ["host:api.example.com"]);
    expect(await liveNumber()).toBe(1);
    expect(await stands(3)).toMatchObject({ state: "waits", waits: ["search.example.com"], request: null });
    expect(await stands(2)).toMatchObject({ state: "ready", waits: [] });
    expect(await readyNow()).toBe(2);
  });

  test("one that calls fewer asks for those alone, and one that calls none ends the request once it is live", async () => {
    await reaching(1, [API, SEARCH]);
    await reaching(2, [API]);
    const request = await asked();
    expect(request).toMatchObject({ version: 3, pieces: [{ id: "host:api.example.com" }] });
    // Others use the app, so its owner makes the next one live, and the request stands until they do.
    await f.db.insert(schema.workspaceAppAudience).values({ orgId: f.org.id, appId: app.id, level: "use" });
    expect((await version(LIST, 3)).waits).toBe("owner");
    expect(await asked()).toMatchObject({ id: request.id, version: 3, newer: 4 });
    await makeVersionLive(deps, by(ana), { version: 4, live: 1 });
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    await expect(decide(bia, request, ids(request))).rejects.toMatchObject({ code: "workspace_app.request_closed" });
  });

  test("its page says which hosts it adds, changes and drops against another", async () => {
    await reaching(1, [API, "old.example.com", SEARCH]);
    await reaching(2, [API, { ...SEARCH, postReads: false }, { publicWeb: true }]);
    const { changes } = await appVersionPage(deps, by(ana), 3, 2);
    expect(changes).toEqual([
      { what: "host", change: "changed", name: SEARCH.host, postReads: false },
      { what: "host", change: "added", name: null, postReads: false },
      { what: "host", change: "removed", name: "old.example.com", postReads: false },
    ]);
  });

  test("going back to one whose host was taken back asks for it, and happens as that is approved", async () => {
    await reaching(1, [API]);
    await decide(bia, await asked(), ["host:api.example.com"]);
    await version(LIST, 2);
    await takeBack(ana, API);
    expect(await stands(2)).toEqual({ state: "waits", waits: [API], request: null, mayAsk: true });
    const back = () => makeVersionLive(deps, by(ana), { version: 2, live: 3 });
    const request = await askedBy(back);
    // Twice is once.
    expect(await back()).toEqual({ request: request.id });
    expect(request).toMatchObject({ version: 2, opens: null, sent: false, askedBy: { userId: ana } });
    expect(await stands(2)).toMatchObject({ request: request.id, mayAsk: false });
    expect(await liveNumber()).toBe(3);
    // Its build is gone by now: approving it builds it again.
    const old = await f.db.query.workspaceAppVersions.findFirst({
      where: and(eq(schema.workspaceAppVersions.appId, app.id), eq(schema.workspaceAppVersions.number, 2)),
    });
    const files = schema.workspaceAppVersionFiles;
    await f.db.delete(files).where(and(eq(files.versionId, old?.id ?? ""), ne(files.role, "source")));
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(2);
    expect((await appVersionPage(deps, by(ana), 2)).built).toBe(true);
  });
  const askedBy = async (click: () => Promise<unknown>) => {
    const answer = await click();
    const request = await asked();
    expect(answer).toEqual({ request: request.id });
    return request;
  };

  test("one that was declined isn't asked again by a click: its owner is told what it waits for", async () => {
    await reaching(1, [API]);
    await decide(bia, await asked(), []);
    expect(await stands(2)).toMatchObject({ state: "waits", request: null, mayAsk: false });
    const click = makeVersionLive(deps, by(ana), { version: 2, live: 1 });
    await expect(click).rejects.toMatchObject({ code: "workspace_app.needs_approval" });
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
  });

  test("another made live while the approved one is built again stays live", async () => {
    await reaching(1, [API]);
    await version(LIST, 2, undefined, ana);
    await reaching(3, [API]);
    const request = await asked();
    expect(request.version).toBe(4);
    const files = schema.workspaceAppVersionFiles;
    const kept = await f.db.query.workspaceAppVersions.findFirst({
      where: and(eq(schema.workspaceAppVersions.appId, app.id), eq(schema.workspaceAppVersions.number, 4)),
    });
    await f.db.delete(files).where(and(eq(files.versionId, kept?.id ?? ""), ne(files.role, "source")));
    const { build } = deps.appSandbox;
    deps.appSandbox.build = async (asking) => {
      deps.appSandbox.build = build;
      await makeVersionLive(deps, by(ana), { version: 1, live: 3 });
      return build(asking);
    };
    await decide(bia, request, ids(request));
    expect(await liveNumber()).toBe(1);
    // What was approved stands, and its owner is offered the Version.
    expect(await readyNow()).toBe(4);
  });

  test("approving what a Version asked while it was live doesn't bring it back once the app went back from it", async () => {
    await version(LIST, 1);
    const request = await ask(ana, [to(person(caio))]);
    await makeVersionLive(deps, by(ana), { version: 1, live: 2 });
    expect(await asked()).toMatchObject({ id: request.id, version: 2, opens: 1 });
    await decide(bia, request, ids(request));
    expect((await openAppPage(deps, by(caio))).page?.version).toBe(1);
  });

  test("one built to be tried first asks for nothing, and stays held through an approval that names it", async () => {
    await f.db.update(schema.workspaceApps).set({ liveVersionId: null }).where(eq(schema.workspaceApps.id, app.id));
    const files = source(appOf(LIST, {}, [API]));
    const change = { orgId: f.org.id, appId: app.id, base: 1, files, message: "", by: { userId: ana }, held: true };
    expect(await submitAppVersion(deps, change)).toMatchObject({ ok: true, live: false });
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
    const request = await ask(ana, [to(person(caio))]);
    expect(request).toMatchObject({ version: 2, pieces: [{ kind: "audience" }, { kind: "host" }] });
    await decide(bia, request, ids(request));
    expect(await stands(2)).toMatchObject({ state: "held", waits: [] });
    expect((await openAppPage(deps, by(ana))).page).toBeNull();
  });

  test("of an app archived while it was built, one that calls a new host is kept nowhere", async () => {
    const { build } = deps.appSandbox;
    deps.appSandbox.build = async (asking) => {
      await f.db
        .update(schema.workspaceApps)
        .set({ archivedAt: new Date() })
        .where(eq(schema.workspaceApps.id, app.id));
      return build(asking);
    };
    const files = source(appOf(LIST, {}, [API]));
    const change = { orgId: f.org.id, appId: app.id, base: 1, files, message: "", by: { userId: null } };
    await expect(submitAppVersion(deps, change)).rejects.toMatchObject({ code: "workspace_app.archived" });
    expect(await f.db.$count(schema.workspaceAppVersions)).toBe(1);
  });

  test("one whose App migrations were applied goes live though its host was taken back in between", async () => {
    const { version: made } = await reaching(1, [API]);
    expect(await f.db.transaction((tx) => putLive(tx, made, { begun: null }))).toBeNull();
    expect(await liveNumber()).toBe(2);
  });

  test("a Version that also needs what nobody can be asked for yet asks for nothing", async () => {
    const files = appOf(LIST, {}, [API]);
    files["index.ts"] = files["index.ts"]
      .replace(
        "language:",
        'accounts: { crm: account({ scope: "person", many: true, hosts: ["crm.example.com"], auth: { auth: "secrets", fields: { key: { field: "secret", readable: false } } } }) }, language:',
      )
      .replace("{ defineApp,", "{ account, defineApp,");
    const change = { orgId: f.org.id, appId: app.id, base: 1, files: source(files), message: "", by: { userId: ana } };
    const kept = await submitAppVersion(deps, change);
    expect(kept).toMatchObject({ ok: true, live: false });
    expect((await appAccess(f.db, by(ana))).request).toBeNull();
  });
});

test("whoever manages apps finds an app with a page alone among those made here, to take back who uses it", async () => {
  await version({}, 1);
  expect(await managedApps(f.db, { orgId: f.org.id, userId: bia })).toMatchObject([{ handle: "orders", tools: 0 }]);
});
