import { appConversation, askBuilderToFix, openAppConversation } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";
import { AppPlaceSeen, Message } from "./schemas";
import { App } from "./workspace-app-activity";
import { AppParams, pageDeps } from "./workspace-apps";

const Conversation = z
  .object({
    app: App,
    conversation: z.object({ channelId: z.uuid(), rootId: z.uuid() }).nullable().openapi({
      description:
        "Where it is: its messages are the replies of `rootId`, read, posted and marked read as any thread's. `null`: nobody has opened it yet",
    }),
    count: z.number().int(),
    unread: z.number().int().openapi({
      description: "What you haven't read of it: everything where you follow it, else what mentions you",
    }),
    mentions: z.number().int(),
    working: z.boolean().openapi({ description: "An agent is at work in it now" }),
    readerIds: z.array(z.string()).openapi({ description: "Who reads it: whoever may have the app changed" }),
    builder: z.object({ id: z.uuid(), name: z.string(), handle: z.string() }).nullable().openapi({
      description: "The agent that what names nobody goes to. `null`: none builds this app now",
    }),
    isArchived: z.boolean().openapi({
      description:
        "The app is archived: the conversation is there to read, and a message is 409 `workspace_app.archived`",
    }),
  })
  .openapi("WorkspaceAppConversation");

/** An app's own conversation, beside the app (ADR 0412 §12, §13). */
export function workspaceAppConversationRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const common = { tags: ["Workspace apps"], security };
  const path = "/organizations/{orgId}/workspace-apps/{app}/conversation";
  const askingOf = (c: { get(key: "user"): { id: string } }, params: z.infer<typeof AppParams>) => ({
    ...params,
    userId: c.get("user").id,
  });

  app.openapi(
    createRoute({
      ...{ method: "get", path, ...common },
      summary: "An app's own conversation, for whoever may have the app changed",
      description: "403 `workspace_app.not_editor` for anybody else. It is in no list of conversations.",
      request: { params: AppParams },
      responses: { 200: json(Conversation), ...errors },
    }),
    async (c) => c.json(await appConversation(deps.db, askingOf(c, c.req.valid("param"))), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path, ...common },
      summary: "Open an app's conversation, made the first time",
      request: { params: AppParams },
      responses: { 200: json(Conversation), ...errors },
    }),
    async (c) => c.json(await openAppConversation(deps.db, askingOf(c, c.req.valid("param"))), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/fix`, ...common },
      summary: "Ask the agent that builds the app to fix what failed",
      description:
        "Posts in the app's conversation as you, with what the app failed with. Give `page`, `execution` or `rebuild`. 409 `workspace_app.no_builder`: no agent builds the app now; 409 `workspace_app.execution_not_halted`: there is nothing to fix any more, and so with 409 `workspace_app.no_failed_rebuild`.",
      request: {
        params: AppParams,
        body: body(
          z.union([
            z.object({ clientId: z.string().max(64).optional(), page: AppPlaceSeen }).strict(),
            z
              .object({
                clientId: z.string().max(64).optional(),
                execution: z.uuid().openapi({ description: "A Halted execution of the app's, or of a test of it" }),
              })
              .strict(),
            z
              .object({
                clientId: z.string().max(64).optional(),
                rebuild: z.literal(true).openapi({
                  description: "What agentes.chat built again for a newer App kit or protocol number, and failed",
                }),
              })
              .strict(),
          ]),
        ),
      },
      responses: { 200: json(Message), ...errors },
    }),
    async (c) => {
      const asking = askingOf(c, c.req.valid("param"));
      const judge = deps.extras?.context?.judge;
      const { pubsub } = deps.adapters;
      const asked = await askBuilderToFix({ ...pageDeps(deps), pubsub, judge }, asking, c.req.valid("json"));
      deps.wakeWorkers?.();
      return c.json(asked, 200);
    },
  );

  return app;
}
