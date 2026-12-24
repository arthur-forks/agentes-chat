import { APP_CALL_MS, type AppCallKind } from "@agenteschat/adapters";
import { APP_SOCKET_REASONS, appSockets } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const KINDS = Object.keys(APP_CALL_MS) as [AppCallKind, ...AppCallKind[]];
const Passed = z.object({ messages: z.number().int(), bytes: z.number().int() });
const Socket = z
  .object({
    id: z.uuid(),
    host: z.string(),
    openedIn: z.enum(KINDS).openapi({ description: "What of the app's code opened it" }),
    openedBy: z.string().openapi({ description: "Its name in the source" }),
    openedAt: z.date(),
    received: Passed,
    sent: Passed,
    closed: z
      .object({
        at: z.date(),
        by: z.enum(["app", "service", "server"]),
        code: z.number().int().nullable().openapi({ description: "`null`: a cut, or a close that said none" }),
        reason: z.enum(APP_SOCKET_REASONS).nullable().openapi({ description: "Why the server closed it" }),
      })
      .nullable()
      .openapi({ description: "`null`: it is open" }),
  })
  .openapi("WorkspaceAppSocket");
const Page = z
  .object({
    open: z.array(Socket).openapi({ description: "Every one that is open, on the first page alone" }),
    closed: z.array(Socket),
    next: z.string().nullable().openapi({ description: "The `before` of the page after this one" }),
  })
  .openapi("WorkspaceAppSockets");

/**
 * The connections an app's code opened to outside services (ADR 0408 §10), for the app's owner and whoever manages the
 * workspace's apps: where to, what went each way and why each closed. Never what was said over one.
 */
export function workspaceAppSocketsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  app.openapi(
    createRoute({
      ...{ method: "get", path: "/organizations/{orgId}/workspace-apps/{app}/sockets" },
      ...{ tags: ["Workspace apps"], security },
      summary: "The connections an app holds open and the ones that closed, the newest first",
      request: {
        params: OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) }),
        query: z.object({
          listener: z.uuid().optional().openapi({ description: "Only those of this key of a Listener" }),
          step: z.uuid().optional().openapi({ description: "Only those of this Step" }),
          before: z.uuid().optional(),
        }),
      },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await appSockets(deps.db, asking, c.req.valid("query")), 200);
    },
  );
  return app;
}
