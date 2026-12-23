import { type AppTools, appsWithTools, appTools, decideAppTool, tellOfRequests } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

export const AppToolKind = z.enum(["read", "internal", "external"]).openapi({
  description:
    "What the tool may do: only read, change the app's own data, or act outside the workspace. Worked out from the app's live Version.",
});
export const AppToolApproval = z.enum(["ask", "app", "never"]).openapi({
  description:
    "Whether an agent's call asks a person first: every time, as the app's own code says at each call, or never. `never` lifts neither the app's own refusal nor the workspace's protections.",
});

const Apps = z
  .object({
    apps: z.array(
      z.object({
        id: z.uuid(),
        handle: z.string(),
        name: z.string(),
        ownerName: z.string().nullable(),
        tools: z.number().int().openapi({ description: "How many tools its live Version has." }),
        offered: z.number().int().openapi({ description: "How many of them agents may be given." }),
      }),
    ),
  })
  .openapi("WorkspaceAppsWithTools");

const Tools = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    manages: z.boolean().openapi({
      description: "Whether I may decide any of it. The app's owner reads, and may only stop offering a tool.",
    }),
    tools: z.array(
      z.object({
        tool: z.string().openapi({ description: "As the app's code names it: `orders.list`." }),
        title: z.string(),
        description: z.string(),
        kind: AppToolKind,
        choice: AppToolApproval,
        decides: z.boolean().openapi({
          description: "Whether its code decides at each call, so that `app` can be chosen.",
        }),
        offered: z.boolean(),
        agents: z
          .object({ count: z.number().int(), ids: z.array(z.string()) })
          .openapi({ description: "The agents that have it: how many, and those among them I may see." }),
      }),
    ),
    pageOnly: z
      .array(z.object({ tool: z.string(), title: z.string() }))
      .openapi({ description: "The ones the app keeps for its own page." }),
  })
  .openapi("WorkspaceAppTools");

const Decision = z
  .object({
    kind: AppToolKind,
    offered: z.boolean(),
    approval: AppToolApproval.optional().openapi({ description: "Left out: as it stands." }),
  })
  .openapi("WorkspaceAppToolDecision");

const AppParams = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });

const answer = (tools: AppTools): z.infer<typeof Tools> => tools;

/**
 * Which of a Workspace app's tools the workspace's agents may be given, and whether a call asks first (ADR 0409 §2).
 * Read by the app's owner and by whoever holds `manage_apps`, decided by the latter. Which agent has which tool is
 * that agent's access (`…/agents/{agentId}/access`).
 */
export function workspaceAppToolsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-tools",
      tags,
      security,
      summary: "The apps made here that I look after",
      description: "Those with a live Version: my own, and every one of the workspace for whoever manages its apps.",
      request: { params: OrgParams },
      responses: { 200: json(Apps), ...errors },
    }),
    async (c) =>
      c.json(
        { apps: await appsWithTools(deps.db, { orgId: c.req.valid("param").orgId, userId: c.get("user").id }) },
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/tools",
      tags,
      security,
      summary: "An app's tools, and which of them agents may be given",
      request: { params: AppParams },
      responses: { 200: json(Tools), ...errors },
    }),
    async (c) => c.json(answer(await appTools(deps.db, { ...c.req.valid("param"), userId: c.get("user").id })), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/tools/{tool}",
      tags,
      security,
      summary: "Offer one of an app's tools to agents, or stop",
      description:
        "For whoever manages the workspace's apps (`manage_apps`). The app's owner may only stop offering a tool. `kind` is what the tool did when it was looked at: 409 `workspace_app.tool_changed` when a new Version made it something else. One no longer offered is taken from every agent that has it. Each change is an audit entry.",
      request: {
        params: AppParams.extend({ tool: z.string().max(200) }),
        body: { content: { "application/json": { schema: Decision } }, required: true },
      },
      responses: { 200: json(Tools), ...errors },
    }),
    async (c) => {
      const { orgId, app: asked, tool } = c.req.valid("param");
      const asking = { orgId, app: asked, userId: c.get("user").id };
      const tools = await decideAppTool(deps.db, asking, { tool, ...c.req.valid("json") });
      // A tool offered here is asked for no more, which may have been all that an open request asked.
      await tellOfRequests({ db: deps.db, pubsub: deps.adapters.pubsub }, { orgId, appId: tools.app.id });
      return c.json(answer(tools), 200);
    },
  );

  return app;
}
