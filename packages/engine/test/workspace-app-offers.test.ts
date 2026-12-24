/** What of an app's tools the workspace's agents can be given (ADR 0409 §2), and how an offer ends. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AccessInput,
  type AppToolRow,
  type AppVersionDeps,
  accessMatrix,
  agentAppLevels,
  agentScopeNames,
  agentToolName,
  appTools,
  createRole,
  decideAppTool,
  editableApp,
  freshGrantedKeys,
  getAgentAccess,
  grantKey,
  listApprovalRules,
  managedApps,
  removeWorkspaceApp,
  renameAppHandle,
  setAgentAccess,
  setAppsOn,
  setConnectionLevel,
  setMemberRoles,
  submitAppVersion,
  usableConnectors,
} from "../src/index";
import { addMember, type Fixture, setup } from "./fixtures";

const tool = (made: "query" | "mutation", more = "") =>
  `${made}({ description: "Does it", input: z.object({}), output: z.string()${more} }, async () => "done")`;
const LIST = tool("query", ', title: "List the orders"');
/** An app whose tools are these, by the paths its code names them. */
const appOf = (orders: Record<string, string>) => ({
  "index.ts": `import { defineApp, mutation, query, z } from "@agenteschat/app";
void mutation, query;
export default defineApp({ name: "Orders", description: "Keeps orders", language: "en", tools: { orders: { ${Object.entries(
    orders,
  )
    .map(([name, made]) => `${name}: ${made}`)
    .join(", ")} } } });
`,
});
const FIRST = {
  list: LIST,
  add: tool("mutation"),
  cancel: tool("mutation", ', approval: "ask"'),
  refund: tool("mutation", ', approval: () => "ask"'),
  tidy: tool("mutation", ", agents: false"),
};

const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppVersionDeps;
let app: typeof schema.workspaceApps.$inferSelect;
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  deps = {
    db: f.db,
    blobs: singleStoreResolver(createMemoryBlobStore()),
    appSandbox: sandbox,
    rateLimiter: createMemoryRateLimiter(),
  };
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: f.owner.id })
    .returning();
  app = row as typeof app;
  await submit(FIRST, null);
});
afterEach(async () => {
  setAppsOn(false);
  await f.close();
});

async function submit(orders: Record<string, string>, base: number | null) {
  const kept = await submitAppVersion(deps, {
    orgId: f.org.id,
    appId: app.id,
    base,
    files: source(appOf(orders)),
    message: "A change",
    by: { userId: f.owner.id },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
}
const asking = (userId = f.owner.id) => ({ orgId: f.org.id, userId, app: "orders" });
const rowsOf = async (userId?: string) =>
  Object.fromEntries((await appTools(f.db, asking(userId))).tools.map((row) => [row.tool, row]));
const offer = async (name: string, more: Partial<Parameters<typeof decideAppTool>[2]> = {}, userId?: string) => {
  const kind = (await rowsOf())[`orders.${name}`]?.kind as AppToolRow["kind"];
  return decideAppTool(f.db, asking(userId), { tool: `orders.${name}`, kind, offered: true, ...more });
};
const grant = (scope: string) =>
  f.db.insert(schema.agentScopes).values({ orgId: f.org.id, agentId: f.agent.id, connectionId: app.id, scope });
const held = async () =>
  [...(await freshGrantedKeys(f.db, f.org.id, f.agent.id))].filter((key) => key.startsWith(grantKey(app.id, "")));

describe("offering an app's tools to agents", () => {
  test("none is offered to begin with, and each row says what the tool does and whether it asks", async () => {
    const { manages, pageOnly } = await appTools(f.db, asking());
    expect(manages).toBe(true);
    expect(pageOnly).toEqual([{ tool: "orders.tidy", title: "orders.tidy" }]);
    const none = { offered: false, agents: { count: 0, ids: [] } };
    expect(await rowsOf()).toMatchObject({
      "orders.list": { title: "List the orders", kind: "read", choice: "never", decides: false, ...none },
      "orders.add": { kind: "internal", choice: "never", ...none },
      "orders.cancel": { kind: "internal", choice: "ask", ...none },
      "orders.refund": { kind: "internal", choice: "app", decides: true, ...none },
    });
  });

  test("whoever manages the workspace's apps decides, its owner reads and takes back, and nobody else learns of it", async () => {
    const [ana, bia] = [
      await addMember(f.db, f.org.id, "member", "Ana"),
      await addMember(f.db, f.org.id, "member", "Bia"),
    ];
    const keepers = await createRole(f.db, f.owner.id, f.org.id, { name: "Keepers", permissions: ["manage_apps"] });
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia.id, [keepers.id]);
    await f.db.update(schema.workspaceApps).set({ ownerUserId: ana.id }).where(eq(schema.workspaceApps.id, app.id));
    const caio = await addMember(f.db, f.org.id, "member", "Caio");

    await offer("list", {}, bia.id);
    expect((await rowsOf(ana.id))["orders.list"]?.offered).toBe(true);
    expect((await appTools(f.db, asking(ana.id))).manages).toBe(false);
    await expect(offer("add", {}, ana.id)).rejects.toMatchObject({ code: "workspace_app.not_manager" });
    await expect(offer("list", { approval: "ask" }, ana.id)).rejects.toMatchObject({
      code: "workspace_app.not_manager",
    });
    await expect(offer("add", {}, caio.id)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await expect(appTools(f.db, asking(caio.id))).rejects.toMatchObject({ code: "workspace_app.not_found" });
    const seen = async (userId: string) => managedApps(f.db, { orgId: f.org.id, userId });
    expect(await seen(ana.id)).toMatchObject([{ handle: "orders", owner: { name: "Ana" }, tools: 5, offered: 1 }]);
    expect(await seen(bia.id)).toHaveLength(1);
    expect(await seen(caio.id)).toEqual([]);
    await offer("list", { offered: false }, ana.id);
    expect((await rowsOf(bia.id))["orders.list"]?.offered).toBe(false);

    setAppsOn(false);
    expect(await seen(bia.id)).toEqual([]);
    await expect(appTools(f.db, asking(bia.id))).rejects.toMatchObject({ code: "workspace_app.not_found" });
  });

  test("a Connector made here is listed to who may use it: what it is, its counts and whose it is", async () => {
    const [ana, bia] = [
      await addMember(f.db, f.org.id, "member", "Ana"),
      await addMember(f.db, f.org.id, "member", "Bia"),
    ];
    await f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: f.org.id, appId: app.id, userId: ana.id, level: "use" });
    await offer("list");
    await offer("add");
    await grant("tool:orders_orders_list");
    const seen = (userId: string) => usableConnectors(f.db, { orgId: f.org.id, userId });
    const row = { description: "Keeps orders", owner: { id: f.owner.id }, tools: 5, offered: 2, agents: 1 };
    expect(await seen(ana.id)).toEqual([
      {
        ...{ id: app.id, handle: "orders", name: "Orders", paused: false },
        ...{ ...row, owner: { id: f.owner.id, name: f.owner.name } },
      },
    ]);
    // An agent that isn't in Ana's lists isn't in the count she reads either.
    await f.db.update(schema.agents).set({ audienceMode: "people" }).where(eq(schema.agents.id, f.agent.id));
    expect(await seen(ana.id)).toMatchObject([{ agents: 0 }]);
    // Bia can't use it, and its owner has it among the ones they look after.
    expect(await seen(bia.id)).toEqual([]);
    expect(await seen(f.owner.id)).toEqual([]);
    expect(await managedApps(f.db, { orgId: f.org.id, userId: f.owner.id })).toMatchObject([row]);

    await f.db.update(schema.workspaceApps).set({ archivedAt: new Date() }).where(eq(schema.workspaceApps.id, app.id));
    expect(await seen(ana.id)).toEqual([]);
  });

  test("each decision is in the audit log, and one that changes nothing isn't", async () => {
    await offer("cancel");
    await offer("cancel", { approval: "never" });
    await offer("cancel", { approval: "never" });
    await offer("cancel", { offered: false });
    await offer("cancel", { offered: false });
    const said = (await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, app.id))).filter(
      ({ action }) => action.startsWith("workspace_app.tool_"),
    );
    expect(said.map(({ action, actorId, details }) => ({ action, actorId, ...details }))).toMatchObject([
      { action: "workspace_app.tool_offered", actorId: f.owner.id, tool: "orders.cancel", approval: "ask" },
      { action: "workspace_app.tool_approval_set", approval: "never", before: "ask" },
      { action: "workspace_app.tool_withdrawn", app: "Orders" },
    ]);
  });

  test("a tool for the page alone, one that isn't there and one that came to do something else are refused", async () => {
    for (const [name, kind] of [
      ["tidy", "internal"],
      ["nothing", "read"],
      ["list", "internal"],
    ] as const)
      await expect(offer(name, { kind })).rejects.toMatchObject({ code: "workspace_app.tool_changed" });
    await expect(offer("add", { approval: "app" })).rejects.toMatchObject({
      code: "workspace_app.tool_decides_nothing",
    });
  });

  test("a row names the agents that have the tool, whatever way they were given it", async () => {
    await offer("list");
    await offer("add");
    await grant("app:read");
    expect(await rowsOf()).toMatchObject({
      "orders.list": { agents: { count: 1, ids: [f.agent.id] } },
      "orders.add": { agents: { count: 0, ids: [] } },
    });
    await grant("tool:orders_orders_add");
    expect((await rowsOf())["orders.add"]?.agents.count).toBe(1);
  });
});

describe("a new Version", () => {
  test("adds a tool that isn't offered, and takes away what it removed, keeps to its page or lets do more", async () => {
    for (const name of ["list", "add", "cancel", "refund"]) await offer(name);
    for (const name of ["list", "add", "cancel", "refund"]) await grant(`tool:orders_orders_${name}`);
    for (const name of ["list", "add"])
      await f.db
        .insert(schema.approvalRules)
        .values({ orgId: f.org.id, agentId: f.agent.id, connectionId: app.id, tool: `orders.${name}` });
    await submit(
      {
        // From a read to a change.
        list: tool("mutation"),
        // Gone: cancel.
        add: tool("mutation"),
        refund: tool("mutation", ", agents: false"),
        ship: tool("mutation"),
      },
      1,
    );
    const rows = await rowsOf();
    expect(Object.entries(rows).map(([name, { offered }]) => [name, offered])).toEqual([
      ["orders.list", false],
      ["orders.add", true],
      ["orders.ship", false],
    ]);
    expect(await held()).toEqual([grantKey(app.id, "tool:orders_orders_add")]);
    const rules = await f.db.select().from(schema.approvalRules);
    expect(rules.map(({ tool }) => tool)).toEqual(["orders.add"]);
    // Back as it was, it waits for someone to offer it again.
    await submit(FIRST, 2);
    expect(Object.values(await rowsOf()).flatMap(({ tool, offered }) => (offered ? [tool] : []))).toEqual([
      "orders.add",
    ]);
  });

  test("that does less is held to it: doing more again needs a new offer", async () => {
    await offer("add");
    await submit({ add: LIST }, 1);
    expect((await rowsOf())["orders.add"]).toMatchObject({ kind: "read", offered: true });
    await submit({ add: tool("mutation") }, 2);
    expect((await rowsOf())["orders.add"]).toMatchObject({ kind: "internal", offered: false });
  });

  test("an ask the app no longer makes goes on until a person lifts it, and one it starts to make is made", async () => {
    await offer("cancel");
    await offer("add");
    await submit({ cancel: tool("mutation"), add: tool("mutation", ', approval: "ask"') }, 1);
    expect(await rowsOf()).toMatchObject({ "orders.cancel": { choice: "ask" }, "orders.add": { choice: "ask" } });
  });
});

test("what a routine does of an app's without asking goes by the tool's name now, and ends with the tool's offer", async () => {
  await offer("list");
  await offer("add");
  const ownActions = ["orders_orders_list", "orders_orders_add", "GMAIL_SEND_EMAIL"];
  const [routine] = await f.db
    .insert(schema.routines)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      name: "Morning",
      prompt: "Look at the orders",
      target: { type: "dm" },
      triggerType: "schedule",
      timezone: "UTC",
      createdByUserId: f.owner.id,
      ownActions,
    } as never)
    .returning();
  const kept = async () => {
    const [row] = await f.db
      .select()
      .from(schema.routines)
      .where(eq(schema.routines.id, routine?.id as string));
    return row?.ownActions;
  };
  await renameAppHandle({ db: f.db }, { ...app }, "sales");
  expect(await kept()).toEqual(["sales_orders_list", "sales_orders_add", "GMAIL_SEND_EMAIL"]);
  await decideAppTool(
    f.db,
    { orgId: f.org.id, userId: f.owner.id, app: "sales" },
    { tool: "orders.add", kind: "internal", offered: false },
  );
  expect(await kept()).toEqual(["sales_orders_list", "GMAIL_SEND_EMAIL"]);
  await removeWorkspaceApp(deps, { orgId: f.org.id, id: app.id });
  expect(await kept()).toEqual(["GMAIL_SEND_EMAIL"]);
});

test("a new handle takes what agents were given and denied with it, and an app that goes takes all of it", async () => {
  await offer("list");
  await grant("tool:orders_orders_list");
  await grant("deny:orders_orders_add");
  const found = await editableApp(f.db, { orgId: f.org.id, userId: f.owner.id, handle: "orders" });
  await renameAppHandle({ db: f.db }, found, "sales");
  expect((await held()).sort()).toEqual([
    grantKey(app.id, "deny:sales_orders_add"),
    grantKey(app.id, "tool:sales_orders_list"),
  ]);
  await f.db
    .insert(schema.approvalRules)
    .values({ orgId: f.org.id, agentId: f.agent.id, connectionId: app.id, tool: "orders.list" });
  await removeWorkspaceApp(deps, { orgId: f.org.id, id: app.id });
  expect(await held()).toEqual([]);
  expect(
    await f.db
      .select()
      .from(schema.approvalRules)
      .where(and(eq(schema.approvalRules.orgId, f.org.id), eq(schema.approvalRules.connectionId, app.id))),
  ).toEqual([]);
});

test("a tool's name for agents fits every provider and is one of its own", () => {
  const path = (last: string) => ({ path: ["orders", `${"very".repeat(10)}${last}`] });
  const names = ["One", "Two"].map((last) => agentToolName("a-handle-that-is-quite-long-too", path(last)));
  for (const name of names) expect(name).toMatch(/^a-handle-that-is-quite-long-too_[a-zA-Z0-9_-]{1,32}$/);
  expect(new Set(names).size).toBe(2);
  expect(agentToolName("orders", { path: ["orders", "list"] })).toBe("orders_orders_list");
});

describe("giving an agent an app's tools", () => {
  const branch = async (actorId = f.owner.id) =>
    (await getAgentAccess(f.db, actorId, f.org.id, f.agent.id)).connectors.find((c) => c.connectionId === app.id);
  const states = async () =>
    Object.fromEntries((await branch())?.scopes.flatMap((s) => s.tools.map((t) => [t.name, t.state])) ?? []);
  const save = (more: Partial<AccessInput>, actorId = f.owner.id) =>
    setAgentAccess(f.db, actorId, f.org.id, f.agent.id, {
      all: false,
      connectors: {},
      scopes: [],
      tools: { allow: [], deny: [] },
      ...more,
    });

  test('only what is offered can be given, whole, its reads or one by one, and "all tools" gives none of it', async () => {
    expect(await branch()).toBeUndefined();
    await offer("list");
    await offer("cancel");
    expect(await branch()).toMatchObject({ connector: "workspace_app", label: "Orders", state: "off" });
    expect((await branch())?.scopes).toMatchObject([
      { scope: "app:read", tools: [{ name: "orders_orders_list", label: "List the orders", readOnly: true }] },
      { scope: "app:write", tools: [{ name: "orders_orders_cancel", sensitive: true, readOnly: false }] },
    ]);

    await save({ all: true });
    expect(await states()).toEqual({ orders_orders_list: "off", orders_orders_cancel: "off" });
    await setConnectionLevel(f.db, f.owner.id, f.org.id, f.agent.id, app.id, "read");
    expect(await states()).toEqual({ orders_orders_list: "granted", orders_orders_cancel: "off" });
    await setConnectionLevel(f.db, f.owner.id, f.org.id, f.agent.id, app.id, "write");
    expect(await states()).toEqual({ orders_orders_list: "inherited", orders_orders_cancel: "inherited" });
    // Another's level spells "all tools" out, which must not reach the app either.
    await setConnectionLevel(f.db, f.owner.id, f.org.id, f.agent.id, app.id, "none");
    expect(await states()).toEqual({ orders_orders_list: "off", orders_orders_cancel: "off" });

    const names = ["orders_orders_list", "orders_orders_add"];
    await save({ tools: { allow: names.map((name) => ({ connectionId: app.id, name })), deny: [] } });
    // The one that isn't offered isn't kept for the day it is.
    expect(await held()).toEqual([grantKey(app.id, "tool:orders_orders_list")]);
    expect((await rowsOf())["orders.list"]?.agents.count).toBe(1);
    await expect(save({ scopes: [{ connectionId: app.id, scope: "app:everything" }] })).rejects.toThrow(
      "Unknown scope",
    );
  });

  test("an app shows on an agent's page to who could give it, and to everyone once the agent has it", async () => {
    await offer("list");
    const caio = await addMember(f.db, f.org.id, "member", "Caio");
    expect(await branch(caio.id)).toBeUndefined();
    await expect(save({ connectors: { [app.id]: true } }, caio.id)).rejects.toThrow();
    await save({ connectors: { [app.id]: true } });
    expect(await branch(caio.id)).toMatchObject({ label: "Orders", state: "granted" });
    const { tools, cells } = await accessMatrix(f.db, f.owner.id, f.org.id);
    const key = `${app.id}|orders_orders_list`;
    expect(tools.find((t) => t.key === key)).toMatchObject({ group: "Orders", label: "List the orders" });
    expect(cells[f.agent.id]?.[key]).toBe("inherited");
  });

  test("a save made while the app offers nothing, or apps are off, keeps what the agent was given of it", async () => {
    await offer("list");
    await save({ connectors: { [app.id]: true } });
    setAppsOn(false);
    expect(await branch()).toBeUndefined();
    await save({ scopes: [{ connectionId: null, scope: "drive:read" }] });
    setAppsOn(true);
    await offer("list", { offered: false });
    await save({});
    expect(await held()).toEqual([grantKey(app.id, "connector:*")]);
    await offer("list");
    expect(await states()).toEqual({ orders_orders_list: "inherited" });
    // What the page does show is the save's to take away.
    await save({});
    expect(await held()).toEqual([]);
  });

  test("a rule made with \"Aprovar sempre\" goes by the app's name and the tool's title", async () => {
    await offer("list");
    await f.db
      .insert(schema.approvalRules)
      .values({ orgId: f.org.id, agentId: f.agent.id, connectionId: app.id, tool: "orders.list", action: "" });
    expect(await listApprovalRules(f.db, f.owner.id, f.org.id, f.agent.id)).toMatchObject([
      { connector: "workspace_app", server: "Orders", tool: "orders.list", toolLabel: "List the orders" },
    ]);
  });

  test("other agents and the router read which apps an agent can use, by name", async () => {
    await offer("list");
    await save({ connectors: { [app.id]: true } });
    expect(await agentScopeNames(f.db, f.org.id, [f.agent.id])).toEqual([
      { agentId: f.agent.id, scope: "workspace_app:*" },
    ]);
    expect(await agentAppLevels(f.db, f.org.id, f.agent.id)).toEqual([{ label: "Orders", level: "write", off: [] }]);
  });
});
