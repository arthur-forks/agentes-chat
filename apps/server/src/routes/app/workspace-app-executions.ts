import { APP_EXECUTION_ACTS, APP_HALTED_WHY, decideExecutions, NotFoundError } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const Which = z.union([
  z.object({ id: z.uuid().openapi({ description: "One execution" }) }).strict(),
  z
    .object({
      name: z.string().min(1).max(64).openapi({ description: "Their Durable function" }),
      why: z.enum(APP_HALTED_WHY).openapi({ description: "Why they Halted, as their notice's `reason` says it" }),
      op: z.string().max(200).nullish().openapi({ description: "The Step they Halted on, its notice's `step`" }),
    })
    .strict()
    .openapi({ description: "All that Halted on the same thing: what one notice tells of" }),
]);

/** What a person decides on an app's Durable executions (ADR 0405 §6, §7): for its owner, and whoever manages the workspace's apps. */
export function workspaceAppExecutionsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/executions/decide",
      tags: ["Workspace apps"],
      security,
      summary: "Try Halted executions again, or cancel executions",
      description:
        "`retry` is for Halted ones, `cancel` for any that has not ended. `count` is how many it was for: one that somebody else decided on meanwhile, or that ended, isn't counted. For one execution alone, 409 `workspace_app.only_cancel` where it would be Halted again at once, and `workspace_app.version_unfit` where the Version it is to go on with can't run it. Each is an audit entry.",
      request: {
        params: OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) }),
        body: {
          content: {
            "application/json": {
              schema: z.object({
                act: z.enum(APP_EXECUTION_ACTS),
                which: Which,
                on: z.enum(["current", "before"]).optional().openapi({
                  description:
                    "With `retry`, the Version it goes on with: the live one, or the one it was on before it moved. Left out: its own.",
                }),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(z.object({ count: z.number().int() })), ...errors },
    }),
    async (c) => {
      const executions = deps.extras?.appExecutions;
      if (!executions) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await decideExecutions(executions.deps, asking, c.req.valid("json")), 200);
    },
  );

  return app;
}
