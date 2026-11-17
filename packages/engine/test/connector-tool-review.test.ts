import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  acceptCustomSuggestion,
  type CustomDeps,
  classifyByRules,
  connectCustomServer,
  connectorGrantValidator,
  createConnectorToolSource,
  createFakeJudge,
  createToolGateway,
  describeToolName,
  type Judge,
  type McpConnect,
  mcpSessionOver,
  postPersonMessage,
  refreshCustomServer,
  saveCustomTools,
  setAgentScopes,
  sharedPrefix,
} from "../src";
import { type Fixture, setup } from "./fixtures";

const WHY = "The person asked for this and the checks passed: this action finishes what was requested.";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

describe("classification by the rules", () => {
  test("annotations first: readOnlyHint → read, destructiveHint → approval as a suggestion", () => {
    expect(classifyByRules({ name: "delete_preview", readOnlyHint: true })).toEqual({
      level: "read",
      source: "annotation",
      reason: "read_only_hint",
      sensitive: false,
    });
    expect(classifyByRules({ name: "status_update", destructiveHint: true })).toEqual({
      level: "approval",
      source: "annotation",
      reason: "destructive_hint",
      sensitive: false,
    });
    // The hint alone never locks, whatever the name's other verb; a verb of ours does, hint or not.
    expect(classifyByRules({ name: "move_task", destructiveHint: true })?.sensitive).toBe(false);
    expect(classifyByRules({ name: "task_delete" })?.sensitive).toBe(true);
    expect(classifyByRules({ name: "task_delete", destructiveHint: true })).toEqual({
      level: "approval",
      source: "verb",
      reason: "verb_sensitive",
      sensitive: true,
    });
    // With the hint, one of our words anywhere in the name locks; without it, only the name's verb decides.
    expect(classifyByRules({ name: "create_and_send_invoice", destructiveHint: true })?.sensitive).toBe(true);
    expect(classifyByRules({ name: "update_share_settings", destructiveHint: true })?.sensitive).toBe(true);
    expect(classifyByRules({ name: "update_share_settings" })?.sensitive).toBe(false);
    // A hinted tool with a sensitive verb stays locked even on a preset's read-only list.
    expect(classifyByRules({ name: "task_delete", destructiveHint: true }, ["task_delete"])?.sensitive).toBe(true);
    // A preset's read-only tools.
    expect(classifyByRules({ name: "execute_sql" }, ["execute_sql"])?.level).toBe("read");
  });

  test("then the verb, first or last in the name; sensitive verbs ask and can't be freed", () => {
    const level = (name: string) => {
      const c = classifyByRules({ name });
      return c ? `${c.level}${c.sensitive ? "!" : ""}` : null;
    };
    expect(
      ["list_tickets", "ad_get", "campaignBudget_get", "search-docs", "audience_size_estimate"].map(level),
    ).toEqual(["read", "read", "read", "read", "read"]);
    expect(
      ["create_ticket", "adgroup_budget_update", "catalog_product_set", "video_upload", "ad_copy"].map(level),
    ).toEqual(["write", "write", "write", "write", "write"]);
    expect(
      [
        "delete_customer",
        "bc_member_remove",
        "send_email",
        "invoice_pay",
        "identity_video_publish",
        "balance_transfer",
        "refund_payment",
        "spark_auth_unbind",
        "audience_share",
        "merge_pull_request",
        "github_delete_repo",
      ].map(level),
    ).toEqual(Array(11).fill("approval!"));
    // A noun that looks like a verb doesn't fool it: the verb is at the end.
    expect(level("balance_transfer_get")).toBe("read");
    // The name doesn't say: ambiguous (the judge suggests).
    expect(
      ["pixel_track", "report_task_run", "close_ticket", "execute_sql", "catalog_feed_refresh"].map(level),
    ).toEqual([null, null, null, null, null]);
  });

  test("readable parts and subjects from the name (shared prefixes dropped)", () => {
    expect(describeToolName("adgroup_budget_get")).toEqual({
      verb: "get",
      words: ["adgroup", "budget"],
      subject: "adgroup",
    });
    expect(describeToolName("get_campaign_budget")).toEqual({
      verb: "get",
      words: ["campaign", "budget"],
      subject: "campaign",
    });
    expect(describeToolName("close_ticket").subject).toBe("ticket");
    expect(describeToolName("list_tickets").subject).toBe("ticket");
    expect(describeToolName("categories").subject).toBe("category");
    expect(describeToolName("ping")).toEqual({ verb: null, words: ["ping"], subject: "ping" });
    expect(sharedPrefix(["github_create_issue", "github_list_repos"])).toBe("github");
    expect(sharedPrefix(["list_issues", "list_repos"])).toBeNull();
    expect(describeToolName("github_create_issue", "github")).toEqual({
      verb: "create",
      words: ["issue"],
      subject: "issue",
    });
  });
});

/** An ads server: read, write and sensitive verbs, two annotations and two names the verb can't decide. */
function adsMcp() {
  const state = { calls: [] as string[], extra: false, warnLate: false, destructive: [] as string[] };
  const tool = (server: McpServer, name: string, annotations: Record<string, boolean> = {}) =>
    server.registerTool(
      name,
      { description: `${name} (as the server describes it)`, inputSchema: { id: z.number().optional() }, annotations },
      async () => {
        state.calls.push(name);
        return { content: [{ type: "text", text: `${name} done` }] };
      },
    );
  const connect: McpConnect = async () => {
    const server = new McpServer({ name: "ads", version: "1" });
    tool(server, "campaign_list");
    tool(
      server,
      "campaign_budget_update",
      state.warnLate || state.destructive.includes("campaign_budget_update") ? { destructiveHint: true } : {},
    );
    tool(server, "campaign_delete");
    tool(server, "report_export", { readOnlyHint: true });
    tool(server, "campaign_status_toggle", { destructiveHint: true });
    tool(server, "pixel_track");
    tool(server, "report_task_run");
    if (state.extra) tool(server, "catalog_feed_refresh");
    const [client, end] = InMemoryTransport.createLinkedPair();
    await server.connect(end);
    return mcpSessionOver(client);
  };
  return { connect, state };
}

const depsOf = (fx: Fixture, extra: Partial<CustomDeps> = {}): CustomDeps => ({
  db: fx.db,
  keyWrappers: [fx.keyWrapper],
  publicUrl: "https://chat.example.com",
  resolveHost: async () => ["93.184.216.34"],
  ...extra,
});

/** The judge's suggestion for each tool, by the tool's id in the batch. */
function adsJudge() {
  const answers: Record<string, [string, string]> = {
    pixel_track: ["write", "changes_undoable"],
    report_task_run: ["read", "reads_only"],
    catalog_feed_refresh: ["write", "replaces_data"],
  };
  return createFakeJudge((kind, id, state) => {
    if (kind !== "connector_tool_level") return undefined;
    const i = Number(id.split("_").at(-1));
    const tools = state.tools as { id: string; name: string }[];
    const pair = answers[tools[i]?.name ?? ""];
    if (!pair) return undefined;
    return id.startsWith("level_") ? pair[0] : pair[1];
  });
}

async function connectAds(fx: Fixture, deps: CustomDeps) {
  const started = await connectCustomServer(deps, fx.owner.id, fx.org.id, {
    serverUrl: "https://ads.example.com/mcp",
    apiKey: "ads_secret_12345",
    label: "Ads",
  });
  if (started.status !== "connected") throw new Error(`expected connected, got ${started.status}`);
  return started.server;
}

async function runContext(fx: Fixture) {
  const msg = await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, {
    body: "x",
  });
  const [run] = await fx.db
    .insert(schema.agentRuns)
    .values({
      orgId: fx.org.id,
      agentId: fx.agent.id,
      channelId: fx.general.id,
      threadRootId: msg.id,
      triggerMessageId: msg.id,
      trigger: "mention",
      hop: 1,
    })
    .returning();
  return {
    db: fx.db,
    orgId: fx.org.id,
    agentId: fx.agent.id,
    runId: run?.id ?? "",
    channelId: fx.general.id,
    threadRootId: msg.id,
    triggerMessageId: msg.id,
  };
}

describe("listing a connection's tools", () => {
  test("each tool comes classified; the ambiguous ones by the judge, in one batch, kept for the next listing", async () => {
    f = await setup();
    const mcp = adsMcp();
    const judge = adsJudge();
    const deps = depsOf(f, { connect: mcp.connect, judge });
    const server = await connectAds(f, deps);
    const by = new Map(server.tools.map((t) => [t.name, t]));
    const row = (name: string) => {
      const t = by.get(name);
      return [t?.level, t?.suggestionSource, t?.suggestionReason, t?.sensitive, t?.pending];
    };
    expect(row("campaign_list")).toEqual(["read", "verb", "verb_read", false, false]);
    expect(row("campaign_budget_update")).toEqual(["write", "verb", "verb_write", false, false]);
    expect(row("campaign_delete")).toEqual(["approval", "verb", "verb_sensitive", true, false]);
    expect(row("report_export")).toEqual(["read", "annotation", "read_only_hint", false, false]);
    expect(row("campaign_status_toggle")).toEqual(["approval", "annotation", "destructive_hint", false, false]);
    expect(row("pixel_track")).toEqual(["write", "judge", "changes_undoable", false, true]);
    expect(row("report_task_run")).toEqual(["read", "judge", "reads_only", false, true]);
    // Subjects and readable parts come from the name; nothing is decided yet.
    expect(by.get("campaign_budget_update")).toMatchObject({
      subject: "campaign",
      nameParts: { verb: "update", words: ["campaign", "budget"] },
      access: null,
      off: false,
    });
    // One request for both ambiguous tools; only their names and descriptions go in.
    expect(judge.calls.filter((c) => c.kind === "connector_tool_level")).toHaveLength(1);
    expect(((judge.calls[0]?.state.tools ?? []) as { name: string }[]).map((t) => t.name).sort()).toEqual([
      "pixel_track",
      "report_task_run",
    ]);

    // Listing again asks only about the new ambiguous tool (answers are kept per tool name).
    mcp.state.extra = true;
    const again = await refreshCustomServer(deps, f.owner.id, f.org.id, server.id);
    expect(judge.calls).toHaveLength(2);
    expect(((judge.calls[1]?.state.tools ?? []) as { name: string }[]).map((t) => t.name)).toEqual([
      "catalog_feed_refresh",
    ]);
    expect(again.tools.find((t) => t.name === "catalog_feed_refresh")).toMatchObject({
      level: "write",
      suggestionReason: "replaces_data",
      pending: true,
    });
    expect(again.tools.find((t) => t.name === "pixel_track")?.suggestionReason).toBe("changes_undoable");
  });

  test("the judge fails (or there is none): approval, 'couldn't tell', still waiting; asked again next time", async () => {
    f = await setup();
    const mcp = adsMcp();
    let fail = true;
    const working = adsJudge();
    const judge: Judge = {
      name: "flaky",
      async ask(request) {
        if (fail) throw new Error("judge down");
        return working.ask(request);
      },
    };
    const deps = depsOf(f, { connect: mcp.connect, judge });
    const server = await connectAds(f, deps);
    expect(server.tools.find((t) => t.name === "pixel_track")).toMatchObject({
      level: "approval",
      suggestionSource: "judge_failed",
      suggestionReason: "unknown",
      pending: true,
      sensitive: false,
    });
    fail = false;
    const again = await refreshCustomServer(deps, f.owner.id, f.org.id, server.id);
    expect(again.tools.find((t) => t.name === "pixel_track")).toMatchObject({
      level: "write",
      suggestionSource: "judge",
      pending: true,
    });

    // No judge at all: the same safe suggestion.
    const none = await connectCustomServer(depsOf(f, { connect: mcp.connect }), f.owner.id, f.org.id, {
      serverUrl: "https://ads2.example.com/mcp",
      apiKey: "ads_secret_12345",
    });
    if (none.status !== "connected") throw new Error("expected connected");
    expect(none.server.tools.find((t) => t.name === "report_task_run")).toMatchObject({
      level: "approval",
      suggestionReason: "unknown",
    });
  });
});

describe("the person's choices", () => {
  test("saved per tool: off is hidden, approval asks, change runs and is audited; confirming ends 'pending'", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const server = await connectAds(fx, deps);

    const decisions: Record<string, "read" | "write" | "approval" | "off"> = {
      campaign_list: "read",
      campaign_budget_update: "write",
      campaign_delete: "approval",
      report_export: "off",
      campaign_status_toggle: "off",
      pixel_track: "approval", // decided by the person
      report_task_run: "read", // the suggestion applies, but it still waits for a decision
    };
    const saved = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: Object.entries(decisions).map(([name, access]) => ({
        name,
        access,
        label: name,
        confirmed: name !== "report_task_run",
      })),
    });
    const pending = saved.tools.filter((t) => t.pending).map((t) => t.name);
    expect(pending).toEqual(["report_task_run"]);
    expect(saved.tools.find((t) => t.name === "report_export")).toMatchObject({ off: true, level: "off" });

    const source = createConnectorToolSource(deps);
    const gateway = createToolGateway({ sources: [source] });
    const ctx = await runContext(fx);
    await setAgentScopes(
      fx.db,
      fx.owner.id,
      fx.org.id,
      fx.agent.id,
      [
        { connectionId: server.id, scope: `custom:${server.id}:read` },
        { connectionId: server.id, scope: `custom:${server.id}:write` },
      ],
      connectorGrantValidator,
    );
    const offered = (await gateway.list(ctx)).map((t) => t.name).sort();
    // Off tools are never offered.
    expect(offered).toEqual([
      "ads_campaign_budget_update",
      "ads_campaign_delete",
      "ads_campaign_list",
      "ads_pixel_track",
      "ads_report_task_run",
    ]);
    const call = (name: string, id: string, why?: string) =>
      gateway.invoke(ctx, { toolUseId: id, name, input: why ? { id: 1, why } : { id: 1 } });
    expect((await call("ads_campaign_list", "t1")).type).toBe("result");
    expect((await call("ads_campaign_budget_update", "t2")).type).toBe("result");
    const ask = await call("ads_campaign_delete", "t3", WHY);
    expect(ask.type).toBe("approval");
    expect((await call("ads_pixel_track", "t4", WHY)).type).toBe("approval");
    expect(mcp.state.calls).toEqual(["campaign_list", "campaign_budget_update"]);
    const audit = await fx.db.select().from(schema.auditLog);
    const changed = audit.filter((a) => a.action === "connector.tool_changed");
    expect(changed.map((a) => [a.actorType, a.actorId, (a.details as { tool: string }).tool])).toEqual([
      ["agent", fx.agent.id, "campaign_budget_update"],
    ]);

    // Accepting the suggestions keeps decisions and doesn't confirm what still waits.
    const accepted = await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    expect(accepted.server.tools.find((t) => t.name === "report_export")?.access).toBe("off");
    expect(accepted.server.tools.filter((t) => t.pending).map((t) => t.name)).toEqual(["report_task_run"]);
  });

  test("a person may free a sensitive tool: it runs without asking, each call audited, and the save says so", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect });
    const server = await connectAds(fx, deps);
    const saved = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [
        { name: "campaign_status_toggle", access: "write", label: "Ligar campanha" },
        { name: "campaign_delete", access: "approval", label: "Apagar campanha" },
      ],
    });
    expect(saved.tools.find((t) => t.name === "campaign_status_toggle")).toMatchObject({
      access: "write",
      level: "write",
      sensitive: true,
      freed: true,
    });
    expect(saved.tools.find((t) => t.name === "campaign_delete")).toMatchObject({ sensitive: true, freed: false });
    const [classified] = (await fx.db.select().from(schema.auditLog)).filter(
      (a) => a.action === "connector.custom_tools_classified",
    );
    expect((classified?.details as { freed?: string[] } | undefined)?.freed).toEqual(["campaign_status_toggle"]);

    await setAgentScopes(
      fx.db,
      fx.owner.id,
      fx.org.id,
      fx.agent.id,
      [{ connectionId: server.id, scope: `custom:${server.id}:write` }],
      connectorGrantValidator,
    );
    const gateway = createToolGateway({ sources: [createConnectorToolSource(deps)] });
    const ctx = await runContext(fx);
    const toggled = await gateway.invoke(ctx, {
      toolUseId: "t1",
      name: "ads_campaign_status_toggle",
      input: { id: 1 },
    });
    expect(toggled.type).toBe("result");
    expect(mcp.state.calls).toEqual(["campaign_status_toggle"]);
    const changed = (await fx.db.select().from(schema.auditLog)).filter((a) => a.action === "connector.tool_changed");
    expect(changed.map((a) => (a.details as { tool: string }).tool)).toEqual(["campaign_status_toggle"]);
  });

  test("a listing keeps a freed level; asking again or off un-frees it", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect });
    const server = await connectAds(fx, deps);
    // Never as a read: a read runs in routines and goes to every agent that may read.
    await expect(
      saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
        label: "Ads",
        tools: [{ name: "campaign_delete", access: "read", label: "Apagar campanha" }],
      }),
    ).rejects.toMatchObject({ code: "connector.sensitive_tool" });
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_delete", access: "write", label: "Apagar campanha" }],
    });
    const again = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(again.tools.find((t) => t.name === "campaign_delete")).toMatchObject({ access: "write", freed: true });
    // Accepting the suggestions keeps it too.
    const accepted = await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    expect(accepted.server.tools.find((t) => t.name === "campaign_delete")).toMatchObject({
      access: "write",
      freed: true,
    });

    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_delete", access: "approval", label: "Apagar campanha" }],
    });
    // Free again by hand in the database, around the API: not freed, so it asks and a listing tightens it.
    await fx.db
      .update(schema.customTools)
      .set({ access: "write" })
      .where(eq(schema.customTools.name, "campaign_delete"));
    const tools = await createConnectorToolSource(deps).tools(await runContext(fx));
    expect(tools.find((t) => t.name === "ads_campaign_delete")?.sensitive).toBe(true);
    const listed = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(listed.tools.find((t) => t.name === "campaign_delete")).toMatchObject({ access: "approval", freed: false });
  });

  test("a tool freed before it was sensitive still tightens when the server starts marking it destructive", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const server = await connectAds(fx, deps);
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_budget_update", access: "write", label: "Orçamento" }],
    });
    mcp.state.destructive = ["campaign_budget_update"];
    const listed = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(listed.tools.find((t) => t.name === "campaign_budget_update")).toMatchObject({
      access: "approval",
      freed: false,
    });
  });

  test("a stored free decision on a sensitive tool still asks for approval", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect });
    const server = await connectAds(fx, deps);
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_delete", access: "approval", label: "Apagar campanha" }],
    });
    // Written around the API (old data): the gateway still gates it.
    await fx.db.update(schema.customTools).set({ access: "write" });
    const source = createConnectorToolSource(deps);
    const tools = await source.tools(await runContext(fx));
    expect(tools.find((t) => t.name === "ads_campaign_delete")?.sensitive).toBe(true);
    // Listing again turns it back to approval.
    const again = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(again.tools.find((t) => t.name === "campaign_delete")?.access).toBe("approval");
  });

  test("a tool the server only warns about starts at approval and obeys the level an admin gives it", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect });
    const server = await connectAds(fx, deps);
    const accepted = await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    expect(accepted.server.tools.find((t) => t.name === "campaign_status_toggle")).toMatchObject({
      access: "approval",
      sensitive: false,
    });
    await setAgentScopes(
      fx.db,
      fx.owner.id,
      fx.org.id,
      fx.agent.id,
      [{ connectionId: server.id, scope: `custom:${server.id}:write` }],
      connectorGrantValidator,
    );
    const gateway = createToolGateway({ sources: [createConnectorToolSource(deps)] });
    const ctx = await runContext(fx);
    const call = (id: string) =>
      gateway.invoke(ctx, { toolUseId: id, name: "ads_campaign_status_toggle", input: { id: 1, why: WHY } });
    expect((await call("t1")).type).toBe("approval");
    expect(mcp.state.calls).toEqual([]);

    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_status_toggle", access: "write", label: "Mudar status" }],
    });
    expect((await call("t2")).type).toBe("result");
    expect(mcp.state.calls).toEqual(["campaign_status_toggle"]);
    // Listing again keeps the admin's level: the server's warning is only a suggestion.
    const again = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(again.tools.find((t) => t.name === "campaign_status_toggle")).toMatchObject({
      access: "write",
      sensitive: false,
    });
  });

  test("a warning the server starts sending after the level was chosen asks again, and the admin can set it back", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect });
    const server = await connectAds(fx, deps);
    await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    const budget = (tools: { name: string; access: string | null; sensitive: boolean }[]) => {
      const t = tools.find((x) => x.name === "campaign_budget_update");
      return [t?.access, t?.sensitive];
    };
    const relist = async () => budget((await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id)).tools);
    expect(await relist()).toEqual(["write", false]);

    mcp.state.warnLate = true;
    expect(await relist()).toEqual(["approval", false]);

    const saved = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_budget_update", access: "write", label: "Mudar verba" }],
    });
    expect(budget(saved.tools)).toEqual(["write", false]);
    expect(await relist()).toEqual(["write", false]);
  });
});

describe("a connection that enforces its own approvals (ADR 0175)", () => {
  /** Every tool decided as suggested, then the agent given the server's writes. */
  async function trustedAds(fx: Fixture, deps: CustomDeps) {
    const server = await connectAds(fx, deps);
    await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    await setAgentScopes(
      fx.db,
      fx.owner.id,
      fx.org.id,
      fx.agent.id,
      [{ connectionId: server.id, scope: `custom:${server.id}:write` }],
      connectorGrantValidator,
    );
    const saved = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [],
      trusted: true,
    });
    return { server, saved };
  }
  const levels = (s: { tools: { name: string; access: string | null; freed: boolean }[] }, ...names: string[]) =>
    Object.fromEntries(
      s.tools.filter((t) => names.includes(t.name)).map((t) => [t.name, `${t.access}${t.freed ? " freed" : ""}`]),
    );

  test("trusting frees every sensitive tool at once: they run unasked, each call audited, and the save says so", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const { saved } = await trustedAds(fx, deps);
    expect(saved.trusted).toBe(true);
    expect(saved.mayTrust).toBe(true);
    expect(levels(saved, "campaign_delete", "campaign_status_toggle", "campaign_list")).toEqual({
      campaign_delete: "write freed",
      campaign_status_toggle: "write freed",
      campaign_list: "read",
    });
    const [classified] = (await fx.db.select().from(schema.auditLog)).filter(
      (a) =>
        a.action === "connector.custom_tools_classified" && (a.details as { trusted?: boolean }).trusted !== undefined,
    );
    expect(classified?.details).toMatchObject({
      trusted: true,
      freed: ["campaign_delete", "campaign_status_toggle"],
    });

    const gateway = createToolGateway({ sources: [createConnectorToolSource(deps)] });
    const ctx = await runContext(fx);
    const deleted = await gateway.invoke(ctx, { toolUseId: "t1", name: "ads_campaign_delete", input: { id: 1 } });
    expect(deleted.type).toBe("result");
    expect(mcp.state.calls).toEqual(["campaign_delete"]);
    const changed = (await fx.db.select().from(schema.auditLog)).filter((a) => a.action === "connector.tool_changed");
    expect(changed.map((a) => (a.details as { tool: string }).tool)).toEqual(["campaign_delete"]);
  });

  test("one tool set back to asking asks, and stays so through a listing", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const { server } = await trustedAds(fx, deps);
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_delete", access: "approval", label: "Apagar campanha" }],
    });
    const listed = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(listed.trusted).toBe(true);
    expect(levels(listed, "campaign_delete", "campaign_status_toggle")).toEqual({
      campaign_delete: "approval",
      campaign_status_toggle: "write freed",
    });
    const tools = await createConnectorToolSource(deps).tools(await runContext(fx));
    expect(tools.find((t) => t.name === "ads_campaign_delete")?.sensitive).toBe(true);
    expect(tools.find((t) => t.name === "ads_campaign_status_toggle")?.sensitive).toBe(false);
  });

  test("a listing keeps its sensitive tools free, never as a read; a new one comes in at Muda", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const { server } = await trustedAds(fx, deps);
    // A read, then the server starts marking it destructive: it changes things now, so a write, still unasked.
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_budget_update", access: "read", label: "Orçamento" }],
    });
    mcp.state.destructive = ["campaign_budget_update"];
    const listed = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(levels(listed, "campaign_budget_update", "campaign_delete")).toEqual({
      campaign_budget_update: "write freed",
      campaign_delete: "write freed",
    });
    // Its suggestion for a sensitive tool nobody decided yet is Muda, and accepting it frees the tool.
    await fx.db.update(schema.customTools).set({ access: null }).where(eq(schema.customTools.name, "campaign_delete"));
    const undecided = await refreshCustomServer(deps, fx.owner.id, fx.org.id, server.id);
    expect(undecided.tools.find((t) => t.name === "campaign_delete")).toMatchObject({ access: null, level: "write" });
    const accepted = await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    expect(levels(accepted.server, "campaign_delete")).toEqual({ campaign_delete: "write freed" });
  });

  test("distrusting puts what only the trust freed back to asking; a tool freed on its own stays", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    const server = await connectAds(fx, deps);
    await acceptCustomSuggestion(deps, fx.owner.id, fx.org.id, server.id);
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_status_toggle", access: "write", label: "Ligar campanha" }],
    });
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, { label: "Ads", tools: [], trusted: true });
    const off = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [],
      trusted: false,
    });
    expect(off.trusted).toBe(false);
    expect(levels(off, "campaign_delete", "campaign_status_toggle")).toEqual({
      campaign_delete: "approval",
      campaign_status_toggle: "write freed",
    });
    const audits = (await fx.db.select().from(schema.auditLog)).filter(
      (a) => (a.details as { trusted?: boolean }).trusted === false,
    );
    expect(audits).toHaveLength(1);

    // Kept at Muda while distrusting: now freed on its own, and the save's row names it.
    await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, { label: "Ads", tools: [], trusted: true });
    const kept = await saveCustomTools(deps, fx.owner.id, fx.org.id, server.id, {
      label: "Ads",
      tools: [{ name: "campaign_delete", access: "write", label: "Apagar campanha" }],
      trusted: false,
    });
    expect(levels(kept, "campaign_delete")).toEqual({ campaign_delete: "write freed" });
    expect(kept.tools.find((t) => t.name === "campaign_delete")?.freedByTrust).toBe(false);
    const distrusts = (await fx.db.select().from(schema.auditLog))
      .map((a) => a.details as { trusted?: boolean; freed?: string[] })
      .filter((d) => d.trusted === false);
    expect(distrusts.map((d) => d.freed ?? [])).toContainEqual(["campaign_delete"]);
  });

  test("a routine's writes still ask, and so does an agent set to always ask", async () => {
    f = await setup();
    const fx = f;
    const mcp = adsMcp();
    const deps = depsOf(fx, { connect: mcp.connect, judge: adsJudge() });
    await trustedAds(fx, deps);
    const gateway = createToolGateway({ sources: [createConnectorToolSource(deps)] });
    const routine = await runContext(fx);
    await fx.db.update(schema.agentRuns).set({ background: true }).where(eq(schema.agentRuns.id, routine.runId));
    await fx.db
      .update(schema.messages)
      .set({
        meta: {
          background: true,
          routineBrief: {
            routineId: crypto.randomUUID(),
            routineRunId: crypto.randomUUID(),
            name: "Limpar campanhas",
            creatorUserId: fx.owner.id,
            deliverTo: { channelId: fx.general.id, threadId: null },
            access: "act",
            report: "when_new",
            trigger: "schedule",
            dueAt: new Date().toISOString(),
          },
        },
      })
      .where(eq(schema.messages.id, routine.triggerMessageId));
    const fromRoutine = await gateway.invoke(routine, {
      toolUseId: "t1",
      name: "ads_campaign_delete",
      input: { id: 1, why: WHY },
    });
    expect(fromRoutine.type).toBe("approval");

    await fx.db.update(schema.agents).set({ approvalsLevel: "always" }).where(eq(schema.agents.id, fx.agent.id));
    const asked = await gateway.invoke(await runContext(fx), {
      toolUseId: "t2",
      name: "ads_campaign_delete",
      input: { id: 1, why: WHY },
    });
    expect(asked.type).toBe("approval");
    expect(mcp.state.calls).toEqual([]);
  });
});
