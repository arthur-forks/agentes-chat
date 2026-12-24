/** Opening an app to others goes through a request, piece by piece (ADR 0401 §3 to §5). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, orgTopic, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppLevel,
  type AppPageDeps,
  type AppVersionDeps,
  type AudienceChange,
  appAccess,
  appsWithTools,
  appTools,
  callFromPage,
  changeAppAccess,
  createAppWatchers,
  createRole,
  createWorkspaceApp,
  decideAppTool,
  decideReachRequest,
  editableApp,
  listWorkspaceApps,
  makeVersionLive,
  openAppPage,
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
  submitAppVersion,
  withdrawReachRequest,
} from "../src/index";
import { addMember, type Fixture, setup } from "./fixtures";

const tool = (made: "query" | "mutation", more = "") =>
  `${made}({ description: "Does it", input: z.object({}), output: z.any()${more} }, async (ctx) => ctx.caller.person ?? null)`;
const LIST = { list: tool("query") };
const SKILL = "---\nname: refunds\ndescription: How refunds are made\n---\nAsk for the receipt first.\n";
/** An app with a page and these tools. */
const appOf = (orders: Record<string, string>, more: Record<string, string> = {}) => ({
  "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
void mutation, query, z;
export default defineApp({ name: "Orders", description: "Keeps orders", language: "en", tools: { orders: { ${Object.entries(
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
) {
  const by = { userId };
  const files = source(appOf(orders, more));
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

test("whoever manages apps finds an app with a page alone among those made here, to take back who uses it", async () => {
  await version({}, 1);
  expect(await appsWithTools(f.db, { orgId: f.org.id, userId: bia })).toMatchObject([{ handle: "orders", tools: 0 }]);
});
