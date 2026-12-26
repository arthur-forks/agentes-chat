import { appProfilesOn, appsOnComputer, browserComputers, deleteAppProfiles } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const why = z.enum(["old_runner", "switched_off", "no_certificates"]).nullable();
/** A computer that an app's browser is on, or may be. */
export const AppComputer = z
  .object({
    id: z.uuid(),
    name: z.string(),
    online: z.boolean(),
    why: why.openapi({
      description:
        "Why it opens no browser for apps. `old_runner`: its agentes.chat has to be updated first. `switched_off`: whoever connected it lets no app. `no_certificates`: it doesn't serve the whole workspace in system mode, so it gets no key of a certificate that the browser shows.",
    }),
  })
  .openapi("WorkspaceAppComputer");

/** One that whoever approves a browser may choose. */
const AppComputerChoice = AppComputer.extend({
  whyNoCertificate: why.openapi({ description: "The same of a browser that shows a certificate" }),
}).openapi("WorkspaceAppComputerChoice");

/** The connected computers on which Workspace apps drive a browser (ADR 0411 §2). */
export function workspaceAppVisitsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const kept = { db: deps.db, hub: deps.extras?.sandbox?.machines?.hub };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-computers",
      tags,
      security,
      summary: "The computers an app's browser may run on, and why the others can't",
      description: "For whoever holds `manage_apps`, who chooses one as they approve it.",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ computers: z.array(AppComputerChoice) })), ...errors },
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

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/machines/{machineId}/workspace-app-profiles",
      tags,
      security,
      summary: "The browser profiles that apps keep on a computer",
      description:
        "For whoever connected it, and whoever looks after the workspace's computers. None of one in system mode, where each app has a user of its own.",
      request: { params: OrgParams.extend({ machineId: z.uuid() }) },
      responses: {
        200: json(
          z.object({
            apps: z.array(
              z.object({
                app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
                profiles: z
                  .array(z.object({ id: z.string(), usedAt: z.string(), bytes: z.number() }))
                  .nullable()
                  .openapi({ description: "The one used last first. Null: the computer is away, and only it knows." }),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { machineId, orgId } = c.req.valid("param");
      return c.json({ apps: await appProfilesOn(kept, { orgId, userId: c.get("user").id }, machineId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/machines/{machineId}/workspace-app-profiles/{appId}",
      tags,
      security,
      summary: "Deletes the browser profiles an app keeps on a computer, or one of them",
      request: {
        params: OrgParams.extend({ machineId: z.uuid(), appId: z.uuid() }),
        query: z.object({ profile: z.string().max(100).optional().openapi({ description: "Left out: all of them" }) }),
      },
      responses: {
        200: json(
          z.object({
            later: z.boolean().openapi({ description: "The computer is away: they go once it is back" }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { machineId, orgId, appId } = c.req.valid("param");
      const which = { app: appId, profile: c.req.valid("query").profile };
      return c.json(await deleteAppProfiles(kept, { orgId, userId: c.get("user").id }, machineId, which), 200);
    },
  );

  return app;
}
