/**
 * Test fake — a Workspace app's page (ADR 0410), same shapes as the server's `…/workspace-apps/{app}/page` routes. The
 * kit is a script that says the page is ready, and draws what `page.script` left in the document's body.
 */
import { type ApiClient, ApiError, type AppPageAnswer, type WorkspaceAppPage } from "@agenteschat/client";

export interface FakeWorkspaceApp extends WorkspaceAppPage {
  /** What its tools answer. Unset: nothing at all. */
  answer?: (ask: { tool: string; input: unknown; watch: boolean }) => AppPageAnswer | Promise<AppPageAnswer>;
}

export const READY = '{"agentes":1,"type":"ready","wire":1}';
const KIT = `globalThis.agentesKit = { open: () => parent.postMessage(${JSON.stringify(READY)}, "*") };`;

export function fakeWorkspaceApp(over: Partial<FakeWorkspaceApp> = {}): FakeWorkspaceApp {
  return {
    app: { id: "app-orders", handle: "orders", name: "Orders", draft: true },
    viewer: { id: "u-walter", name: "Walter", level: "edit" },
    standing: { state: "live" },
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

export function createFakeWorkspaceApps(
  log: (method: string, ...args: unknown[]) => void,
  apps: () => FakeWorkspaceApp[],
  refusal: () => ApiError | undefined,
): ApiClient["workspaceApps"] {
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
      const { answer: _, ...page } = find(app);
      return structuredClone(page);
    },
    call: async (orgId, app, ask) => {
      log("workspaceApps.call", orgId, app, ask);
      return (await find(app).answer?.(ask)) ?? { ok: true };
    },
    reportError: async (orgId, app, error) => log("workspaceApps.reportError", orgId, app, error),
    kitFile: async (path) => {
      log("workspaceApps.kitFile", path);
      return path.endsWith(".js") ? KIT : "body { font: 16px sans-serif; margin: 24px; }";
    },
  };
}
