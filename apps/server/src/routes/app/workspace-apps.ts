import { isAgentesCloud, NotFoundError, pinnedOwner } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { APP_DATABASE_REASONS, APP_DATABASE_WHY, databaseFault } from "../../app-database";
import { APP_SANDBOX_STATES } from "../../app-sandbox";
import { type AppDeps, createAppRouter, errors, json, requireSession, security } from "./context";

const WorkspaceApps = z
  .object({
    state: z.enum([...APP_SANDBOX_STATES, "database"]).openapi({
      description:
        "`off`: no `APP_SANDBOX_URL`. `unsupported`: the App sandbox answers and runs no apps, because its Linux is older than 6.7 or has no Landlock. `unreachable`: it doesn't answer. `database`: it would run them, and this server's database can't keep their data.",
    }),
    database: z
      .enum(APP_DATABASE_REASONS)
      .nullable()
      .openapi({ description: `Why it can't: ${APP_DATABASE_WHY}` }),
    kernel: z.string().nullable().openapi({ description: "The Linux the App sandbox runs on, while it answers." }),
  })
  .openapi("ServerWorkspaceApps");

/**
 * Whether this server runs Workspace apps, and why not (ADR 0402 §1, §14): for the installation's pinned owner, who can
 * do something about it, and never on agentes.chat itself.
 */
export function workspaceAppsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/workspace-apps", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/workspace-apps",
      tags: ["System"],
      summary: "Whether this server runs Workspace apps",
      description:
        "Asks the App sandbox now. 404 for everyone but the installation's owner (its first account, kept once it is gone), and on agentes.chat itself.",
      security,
      responses: { 200: json(WorkspaceApps), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      if (isAgentesCloud(deps.config.PUBLIC_URL) || (await pinnedOwner(deps.db)) !== c.get("user").id)
        throw new NotFoundError("Not found");
      const status = (await deps.extras?.appSandbox?.status()) ?? { state: "off" as const };
      const database = databaseFault(deps.extras?.appDatabases);
      const state = status.state === "on" && database ? ("database" as const) : status.state;
      return c.json({ state, database, kernel: "kernel" in status ? status.kernel : null }, 200);
    },
  );

  return app;
}
