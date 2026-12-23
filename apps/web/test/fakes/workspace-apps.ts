/**
 * Test fake — a Workspace app's page (ADR 0410), same shapes as the server's `…/workspace-apps/{app}/page` routes. The
 * kit is a script that says the page is ready, and draws what `page.script` left in the document's body.
 */
import {
  type ApiClient,
  ApiError,
  type AppPageAnswer,
  type AppPageAsk,
  type AppPageNews,
  type WorkspaceAppPage,
  type WorkspaceAppTool,
  type WorkspaceAppTools,
} from "@agenteschat/client";

type Answer = AppPageAnswer & AppPageNews;
export interface FakeWorkspaceApp extends WorkspaceAppPage {
  /** What its tools answer. Unset: nothing at all. */
  answer?: (ask: AppPageAsk) => Answer | Promise<Answer>;
  /** The Version that went live after the page was opened. */
  newer?: number;
}

export const READY = '{"agentes":1,"type":"ready","wire":1}';
const KIT = `globalThis.agentesKit = { open: () => parent.postMessage(${JSON.stringify(READY)}, "*") };`;

export function fakeWorkspaceApp(over: Partial<FakeWorkspaceApp> = {}): FakeWorkspaceApp {
  return {
    app: { id: "app-orders", handle: "orders", name: "Orders", draft: true },
    viewer: { id: "u-walter", name: "Walter", level: "edit" },
    standing: { state: "live" },
    seen: "v1.page",
    page: {
      version: 1,
      language: "en",
      reads: ["list_orders"],
      script: 'document.body.textContent = "Orders";',
      kit: {
        major: 1,
        frame: "/api/app-kit/frame",
        scripts: ["/api/app-kit/core.js"],
        styles: ["/api/app-kit/core.css"],
      },
    },
    without: null,
    ...over,
  };
}

/** An app's tools as its list shows them (ADR 0409): one offered that reads, and two that aren't yet. */
export interface FakeAppTools extends WorkspaceAppTools {
  ownerName?: string;
}
export const fakeAppTool = (over: Partial<WorkspaceAppTool> = {}): WorkspaceAppTool => ({
  tool: "orders.list",
  title: "List the orders",
  description: "The orders of the shop, the newest first.",
  kind: "read",
  choice: "never",
  decides: false,
  offered: false,
  agents: { count: 0, ids: [] },
  ...over,
});
export const fakeAppTools = (over: Partial<FakeAppTools> = {}): FakeAppTools => ({
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  ownerName: "Walter Neto",
  manages: true,
  tools: [
    fakeAppTool({ offered: true }),
    fakeAppTool({ tool: "orders.cancel", title: "Cancel an order", kind: "internal", choice: "app", decides: true }),
    fakeAppTool({ tool: "orders.pay", title: "Send a payment", kind: "external", choice: "ask" }),
  ],
  pageOnly: [{ tool: "orders.tidy", title: "Tidy the list" }],
  ...over,
});

export function createFakeWorkspaceApps(
  log: (method: string, ...args: unknown[]) => void,
  apps: () => FakeWorkspaceApp[],
  refusal: () => ApiError | undefined,
  withTools: () => FakeAppTools[],
): ApiClient["workspaceApps"] {
  const toolsOf = (id: string) => {
    const found = withTools().find(({ app }) => app.id === id || app.handle === id);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  const find = (app: string) => {
    const found = apps().find((one) => one.app.id === app || one.app.handle === app);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  return {
    page: async (orgId, app) => {
      log("workspaceApps.page", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      const { answer: _, newer: __, ...page } = find(app);
      return structuredClone(page);
    },
    now: async (orgId, app) => {
      log("workspaceApps.now", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      const { page, newer, standing, seen } = find(app);
      return structuredClone({ version: newer ?? page?.version ?? null, standing, seen });
    },
    call: async (orgId, app, ask) => {
      log("workspaceApps.call", orgId, app, ask);
      return (await find(app).answer?.(ask)) ?? { ok: true };
    },
    reportError: async (orgId, app, error) => log("workspaceApps.reportError", orgId, app, error),
    withTools: async (orgId) => {
      log("workspaceApps.withTools", orgId);
      return withTools().map(({ app, ownerName = null, tools }) => ({
        ...app,
        ownerName,
        tools: tools.length,
        offered: tools.filter(({ offered }) => offered).length,
      }));
    },
    tools: async (orgId, app) => {
      log("workspaceApps.tools", orgId, app);
      return structuredClone(toolsOf(app));
    },
    decideTool: async (orgId, app, tool, decision) => {
      log("workspaceApps.decideTool", orgId, app, tool, decision);
      const refused = refusal();
      if (refused) throw refused;
      const found = toolsOf(app);
      found.tools = found.tools.map((one) =>
        one.tool === tool
          ? {
              ...one,
              offered: decision.offered,
              choice: decision.approval ?? one.choice,
              agents: decision.offered ? one.agents : { count: 0, ids: [] },
            }
          : one,
      );
      return structuredClone(found);
    },
    kitFile: async (path) => {
      log("workspaceApps.kitFile", path);
      return path.endsWith(".js") ? KIT : "body { font: 16px sans-serif; margin: 24px; }";
    },
  };
}
