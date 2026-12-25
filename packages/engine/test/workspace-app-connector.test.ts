/**
 * A Connector an agent makes (ADR 0408 §11): the Building guide's own example, from an agent that writes it to another that
 * uses it. The service is one server on this computer, met by a name only this test's DNS knows.
 */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { request as httpRequest } from "node:http";
import type { request as httpsRequest } from "node:https";
import { createMemoryBlobStore, createMemoryRateLimiter, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, schema } from "@agenteschat/db";
import {
  type AppOutbound,
  appAccess,
  appTools,
  connectAppAccount,
  createAgentRuns,
  createAppAccounts,
  createAppAgentToolSource,
  createAppOutbound,
  createAppToolSource,
  createLocalKeyWrapper,
  createSetupToolSource,
  createToolGateway,
  decideReachRequest,
  insertMessage,
  listAppAccounts,
  listWorkspaceApps,
  managedApps,
  setAgentAccess,
  setAppsOn,
  type ToolContext,
} from "../src/index";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";

const guide = await Bun.file(new URL("../../app/skills/connector.md", import.meta.url)).text();
const INDEX = /```ts\n([\s\S]*?)```/.exec(guide)?.[1] ?? "";
const KEY = "a-made-up-helpdesk-key";

/** The helpdesk: what it was sent, and whether it still takes the key. */
let seen: { method: string; path: string; key: string | null; body: string }[] = [];
let takesKey = true;
const service = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname, search } = new URL(req.url);
    const key = req.headers.get("authorization");
    seen.push({ method: req.method, path: pathname + search, key, body: await req.text() });
    if (!takesKey || key !== `Bearer ${KEY}`) return new Response("no", { status: 401 });
    if (pathname === "/v1/me") return Response.json({ as: "Shop support" });
    if (pathname === "/v1/tickets")
      return Response.json([{ id: "T-1", subject: "Broken chair", from: "Ada", open: true, internalScore: 9 }]);
    if (pathname === "/v1/tickets/T-1/messages")
      return Response.json(
        req.method === "POST" ? {} : [{ from: "Ada", text: "A leg is missing", sentAt: "2026-01-05T10:00:00Z" }],
      );
    return new Response("nothing here", { status: 404 });
  },
});
const request = (({ hostname, method, path, headers }: Record<string, unknown>, onAnswer: (res: unknown) => void) =>
  httpRequest(
    {
      ...{ hostname: "127.0.0.1", port: service.port, method, path, agent: false },
      headers: { host: hostname, ...(headers as object) },
    } as never,
    onAnswer,
  )) as unknown as typeof httpsRequest;

const sandbox = createFakeAppSandbox();
afterAll(async () => {
  await service.stop(true);
  await sandbox.close();
});

let f: Fixture;
let outbound: AppOutbound;
let deps: Parameters<typeof decideReachRequest>[0] & Parameters<typeof connectAppAccount>[0];
let gateway: ReturnType<typeof createToolGateway>;
beforeEach(async () => {
  setAppsOn(true);
  [seen, takesKey] = [[], true];
  f = await setup();
  const wrapper = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");
  const accounts = createAppAccounts({ db: f.db, keyWrappers: [wrapper] });
  outbound = createAppOutbound({
    db: f.db,
    rateLimiter: createMemoryRateLimiter(),
    accounts,
    request,
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  const all = {
    db: f.db,
    pubsub: f.pubsub,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: sandbox,
    outbound,
    accounts,
    keyWrapper: wrapper,
    keyWrappers: [wrapper],
    rateLimiter: createMemoryRateLimiter(),
  };
  deps = all as never;
  gateway = createToolGateway({
    sources: [
      createAppToolSource(all as never),
      createAppAgentToolSource(all as never),
      createSetupToolSource({ pubsub: f.pubsub }),
    ],
  });
});
afterEach(async () => {
  await outbound.settled();
  setAppsOn(false);
  await f.close();
});

async function addAgent(handle: string, name: string) {
  const values = { orgId: f.org.id, name, handle, role: "", instructions: "", model: "claude-sonnet-5-5" };
  const [made] = await f.db.insert(schema.agents).values(values).returning();
  if (!made) throw new Error("no agent");
  // Asked in a channel it isn't in, an agent is offered nothing that comes back later.
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: made.id });
  return made.id;
}
const letBuild = (agentId: string) =>
  f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId, scope: "apps:build" });
/** A run of the agent that the person asked for. */
async function runOf(agentId: string, userId = f.owner.id): Promise<ToolContext> {
  const where = { orgId: f.org.id, channelId: f.general.id };
  const trigger = await insertMessage(f.db, { ...where, author: { type: "person", userId }, body: "The helpdesk" });
  const [run] = await f.db.transaction((tx) => createAgentRuns(tx, trigger, [agentId], "mention"));
  if (!run) throw new Error("no run");
  const at = { threadRootId: trigger.id, triggerMessageId: trigger.id };
  return { db: f.db, ...where, agentId, runId: run.id, ...at };
}
const invoke = (ctx: ToolContext, name: string, input: Record<string, unknown>) =>
  gateway.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input });
async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const result = await invoke(ctx, name, input);
  if (result.type !== "result") throw new Error(`not a result: ${result.type}`);
  return result.output;
}
/** A person who manages the workspace's apps approves all that the app asks now. */
async function approveAll(app: string) {
  const asking = { orgId: f.org.id, userId: f.owner.id, app };
  const { request } = await appAccess(f.db, asking);
  if (!request) throw new Error("nothing is asked");
  await decideReachRequest(
    deps,
    { ...asking, request: request.id },
    request.pieces.map(({ id }) => ({ id })),
  );
  return request.pieces.map(({ id }) => id);
}

test("an agent writes the guide's example, people approve and connect it, and another agent uses the tools it was given", async () => {
  await letBuild(f.agent.id);
  const lia = await addAgent("lia", "Lia");
  const building = await runOf(f.agent.id);
  expect((await call(building, "create_app", { name: "Helpdesk" })).isError).toBeFalsy();
  const changes = [{ op: "write", path: "index.ts", text: INDEX }];
  const built = await call(building, "change_app", { app: "helpdesk", message: "Reads the helpdesk", changes });
  expect(built.content).toContain('approve the account "helpdesk" first');
  expect(built.data).toMatchObject({ workspaceApp: { state: "waiting", accounts: ["helpdesk"] } });

  expect(await approveAll("helpdesk")).toEqual(["account:helpdesk"]);
  const asking = { orgId: f.org.id, userId: f.owner.id, app: "helpdesk" };
  const failed = await connectAppAccount(deps, asking, "helpdesk", {
    ...{ over: null, unchecked: false },
    fields: { key: { value: KEY } },
  });
  expect(failed).toBeNull();
  expect(await listAppAccounts(f.db, asking)).toMatchObject([{ state: "connected", connectedAs: "Shop support" }]);

  await call(building, "share_app", { app: "helpdesk", agents: true, why: "Lia answers the customers" });
  expect(await approveAll("helpdesk")).toEqual(["tool:find", "tool:read", "tool:answer"]);
  expect((await appTools(f.db, asking)).tools.map(({ tool, kind, choice }) => [tool, kind, choice])).toEqual([
    ["find", "read", "never"],
    ["read", "read", "never"],
    ["answer", "external", "ask"],
  ]);

  // The agent's page has it among the connectors, and takes two of its three tools.
  const [app] = await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id });
  if (!app) throw new Error("not listed");
  const allow = ["helpdesk_find", "helpdesk_read"].map((name) => ({ connectionId: app.id, name }));
  await setAgentAccess(f.db, f.owner.id, f.org.id, lia, {
    ...{ all: false, connectors: {}, scopes: [] },
    tools: { allow, deny: [] },
  });

  const working = await runOf(lia);
  expect((await gateway.list(working)).map(({ name }) => name).filter((name) => name.startsWith("helpdesk"))).toEqual([
    "helpdesk_find",
    "helpdesk_read",
  ]);
  // Only what the example names: the service's other fields stay behind.
  expect((await call(working, "helpdesk_find", { words: "chair" })).content).toContain(
    `\n${JSON.stringify([{ id: "T-1", subject: "Broken chair", from: "Ada", open: true }])}\n`,
  );
  expect((await call(working, "helpdesk_read", { id: "T-1" })).content).toContain("A leg is missing");
  // What goes wrong reaches the agent in the app's words.
  expect(await call(working, "helpdesk_read", { id: "T-9" })).toMatchObject({
    isError: true,
    content: expect.stringContaining("The helpdesk has no ticket with this id."),
  });
  seen = [];
  expect((await call(working, "helpdesk_answer", { id: "T-1", text: "On its way" })).content).toContain("Not allowed");
  // Nor does the agent that wrote it get any of them.
  expect((await call(building, "helpdesk_find", { words: "chair" })).content).toBe("Unknown tool helpdesk_find");
  expect(seen).toEqual([]);

  // It is one of the workspace's connectors, and in nobody's sidebar.
  expect(app).toMatchObject({ handle: "helpdesk", hasPage: false, tools: 3 });
  expect(await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id })).toMatchObject([{ offered: 3, agents: 1 }]);
  expect((await listWorkspaceApps(f.db, f.org.id, f.owner.id)).apps).toEqual([]);

  // Asked for the same service, an agent hears of the one that is here before any offer to make another: the one that
  // has it, one that doesn't, and never one whose person can't use it.
  await f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: lia, scope: "setup:write" });
  const asked = async (agentId: string, userId = f.owner.id) =>
    (await call(await runOf(agentId, userId), "offer_connect_app", { app: "Acme Helpdesk", why: "x" })).content;
  expect(await asked(lia)).toContain("you have tools of it: find them with find_tools");
  expect(await asked(f.agent.id)).toMatch(/^Helpdesk is a connector made in this workspace: .* not given to you/);
  const search = async (userId?: string) =>
    (await call({ ...(await runOf(f.agent.id, userId)), loadedGroups: [] }, "find_tools", { query: "acme helpdesk" }))
      .content;
  expect(await search()).toContain("- Helpdesk: ");
  expect(await search()).not.toContain("a connector you make");
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  expect(await search(bia.id)).not.toContain("- Helpdesk: ");
  expect(await asked(f.agent.id, bia.id)).not.toContain("Helpdesk is a connector");

  // A key the service stops taking is said once, and the account waits for a person.
  takesKey = false;
  expect((await call(working, "helpdesk_find", { words: "chair" })).content).toContain("connect the account again");
  const [account] = await f.db
    .select()
    .from(schema.workspaceAppAccounts)
    .where(and(eq(schema.workspaceAppAccounts.appId, app.id)));
  expect(account?.broken).toBe("app");
});

test("an agent asked for a service nothing connects is told how one is made, or who makes it", async () => {
  const told = async (userId = f.owner.id) =>
    (await call(await runOf(f.agent.id, userId), "offer_connect_app", { app: "Acme Helpdesk", why: "x" })).content;
  // The first way is always a connector somebody else keeps.
  expect(await told()).toContain("its MCP server's https address");
  expect(await told()).toContain('request_permission for "apps:build"');

  const lia = await addAgent("lia", "Lia");
  await letBuild(lia);
  expect(await told()).toContain("You may not build one, and @lia (Lia) may");
  const search = async () =>
    (await call({ ...(await runOf(f.agent.id)), loadedGroups: [] }, "find_tools", { query: "helpdesk tickets" }))
      .content;
  expect(await search()).toContain("You may not build one, and @lia (Lia) may");
  // One the person can't talk to isn't named.
  await f.db.update(schema.agents).set({ audienceMode: "people" }).where(eq(schema.agents.id, lia));
  expect(await told()).not.toContain("Lia");

  await letBuild(f.agent.id);
  expect(await told()).toContain("read its file connector.md before create_app");
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  await everyoneWithout(f.db, f.org.id, "build_apps");
  expect(await told(bia.id)).toContain("the person who asked may not have one built");

  setAppsOn(false);
  expect(await told()).not.toContain("Workspace app");
});
