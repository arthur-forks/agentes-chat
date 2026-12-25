import { APP_AGENT_SHARES } from "@agenteschat/adapters/app-guards";
import { agentAppWorks, changeAgentAppWork } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

export const AgentWorkLevel = z.enum(["look", "act"]).openapi({
  description:
    "`look`: the agent looks and answers, and changes nothing. `act`: it may change things too, within its own permissions; a write to a connected app and any sensitive action still ask a person.",
});
/** What an agent's manager says of an app that may give it work. */
export const AgentWorkShare = z.object({
  isOn: z.boolean().nullable().openapi({ description: "`null`: its manager said nothing yet, and it waits for them" }),
  share: z.number().int().openapi({ description: "The most of the agent's month it may spend, of a hundred" }),
  level: AgentWorkLevel,
  approved: AgentWorkLevel.openapi({ description: "How far it was approved to go. `level` is never further." }),
});

const Works = z
  .object({
    manages: z.boolean().openapi({ description: "Whether I decide" }),
    onPlan: z.boolean().openapi({ description: "The agent thinks on a plan, whose own limits hold" }),
    apps: z.array(
      AgentWorkShare.extend({
        app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
        used: z.number().openapi({ description: "How much of what it may spend it did this month, of a hundred" }),
        cost: z
          .object({ spentNanoUsd: z.number(), limitNanoUsd: z.number() })
          .nullable()
          .openapi({ description: "The same as money, for whoever sees what the workspace spends" }),
        working: z.number().int().openapi({ description: "What the agent works on for it now" }),
        waiting: z.number().int().openapi({ description: "What stands in line behind that" }),
      }),
    ),
  })
  .openapi("AgentWorkspaceApps");

/** The Workspace apps that may give an agent work (ADR 0409 §12), as whoever manages the agent reads and decides it. */
export function workspaceAppAssignmentsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const params = OrgParams.extend({ agentId: z.uuid() });
  const path = "/organizations/{orgId}/agents/{agentId}/workspace-apps";

  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "The Workspace apps that may give an agent work",
      description: "For whoever sees how the agent works.",
      request: { params },
      responses: { 200: json(Works), ...errors },
    }),
    async (c) => c.json(await agentAppWorks(deps.db, { ...c.req.valid("param"), userId: c.get("user").id }), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: `${path}/{appId}`,
      tags,
      security,
      summary: "Let a Workspace app give an agent work, or stop it",
      description:
        "For whoever manages the agent. What isn't named stays. Switched off, what the agent works on for the app is stopped. An audit entry.",
      request: {
        params: params.extend({ appId: z.uuid() }),
        body: {
          content: {
            "application/json": {
              schema: z
                .strictObject({
                  isOn: z.boolean().optional(),
                  share: z.union(APP_AGENT_SHARES.map((share) => z.literal(share))).optional(),
                  level: AgentWorkLevel.optional(),
                })
                .openapi("AgentWorkspaceAppChange"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Works), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const reach = { db: deps.db, pubsub: deps.adapters.pubsub };
      return c.json(await changeAgentAppWork(reach, asking, c.req.valid("json")), 200);
    },
  );

  return app;
}
