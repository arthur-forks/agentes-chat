import { appsOnComputer, browserComputers } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

/** A computer that an app's browser is on, or may be. */
export const AppComputer = z
  .object({
    id: z.uuid(),
    name: z.string(),
    online: z.boolean(),
    why: z.enum(["system", "old_runner", "switched_off"]).nullable().openapi({
      description:
        "Why it opens no browser for apps. `system`: it runs each agent as its own user, where apps have none yet. `old_runner`: its agentes.chat has to be updated first. `switched_off`: whoever connected it lets no app.",
    }),
  })
  .openapi("WorkspaceAppComputer");

/** The connected computers on which Workspace apps drive a browser (ADR 0411 §2). */
export function workspaceAppVisitsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-computers",
      tags,
      security,
      summary: "The computers an app's browser may run on, and why the others can't",
      description: "For whoever holds `manage_apps`, who chooses one as they approve it.",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ computers: z.array(AppComputer) })), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json({ computers: await browserComputers(deps.db, asking) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/machines/{machineId}/workspace-apps",
      tags,
      security,
      summary: "The apps that drive a browser on a computer",
      description: "For whoever connected it, and whoever looks after the workspace's computers.",
      request: { params: OrgParams.extend({ machineId: z.uuid() }) },
      responses: {
        200: json(
          z.object({
            apps: z.array(
              z.object({
                app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
                openedAt: z.date().nullable().openapi({ description: "When it last opened a browser there" }),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { machineId, orgId } = c.req.valid("param");
      return c.json({ apps: await appsOnComputer(deps.db, { orgId, userId: c.get("user").id }, machineId) }, 200);
    },
  );

  return app;
}
