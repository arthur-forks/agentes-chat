import { deleteWorkspaceApp } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, requireSession, security } from "./context";
import { AppParams, pageDeps } from "./workspace-apps";

/** Deleting a Workspace app (ADR 0414 §6). */
export function workspaceAppDeletionRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/workspace-apps/{app}",
      tags: ["Workspace apps"],
      security,
      summary: "Delete an app, at once and for good",
      description:
        "For its owner and whoever manages the workspace's apps, also under a hold. Its data, files, Versions and accounts go, and nothing brings them back. Its posts stay, marked as from a deleted app, and so do what it made in the workspace, the audit log and its usage counts. Where the app logs out of a service by itself, the answer waits for that, up to a minute. An audit entry.",
      request: { params: AppParams },
      responses: {
        200: json(
          z.object({
            notLoggedOut: z.array(z.string()).openapi({
              description:
                "The services that the app should have logged out of and could not. It is deleted all the same.",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { pubsub } = deps.adapters;
      // A server that has turned its App sandbox off deletes one too, with none of its code run.
      const running = deps.extras?.appSandbox ? pageDeps(deps) : {};
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await deleteWorkspaceApp({ ...running, db: deps.db, pubsub }, asking), 200);
    },
  );

  return app;
}
