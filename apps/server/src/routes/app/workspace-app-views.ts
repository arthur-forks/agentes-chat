import {
  type AppViewState,
  appView,
  lendView,
  takeBackView,
  VIEW_READ_KINDS,
  VIEW_STARTER_ENDS,
  type ViewRead,
  viewReads,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const View = z
  .object({
    label: z.string().nullable().openapi({
      description: "What the app says it is for. `null`: it can't be lent now, for the app asks for no such thing",
    }),
    lent: z
      .object({
        away: z.boolean().openapi({ description: "Also while I'm away, and not only while I use it" }),
        history: z.boolean().openapi({ description: "What was there before too" }),
        readsFrom: z.string().openapi({ description: "Without its history: from when on it reads" }),
        lentAt: z.string(),
      })
      .nullable(),
    takenBackAt: z.string().nullable().openapi({ description: "When I took it back, while I lend none" }),
  })
  .openapi("WorkspaceAppView");
const viewJson = ({ label, lent, takenBackAt }: AppViewState): z.infer<typeof View> => ({
  label,
  lent: lent && { ...lent, readsFrom: lent.readsFrom.toISOString(), lentAt: lent.lentAt.toISOString() },
  takenBackAt: takenBackAt?.toISOString() ?? null,
});

const Kind = z.enum(VIEW_READ_KINDS);
const Read = z
  .object({
    id: z.string(),
    day: z.string().openapi({ description: "`2026-03-14`, in UTC" }),
    lastAt: z.string(),
    kind: Kind,
    channel: z.object({ id: z.string(), name: z.string().nullable() }).nullable().openapi({
      description: "`name` null: one I am in no more. `null`: the list of the channels I am in",
    }),
    reads: z.number().int().openapi({ description: "How often" }),
    items: z.number().int().openapi({ description: "How many messages, files, pages or tasks it was given" }),
    away: z
      .object({
        by: z.enum(["execution", "schedule", "webhook", "listener", "event", "agent"]),
        name: z.string().openapi({ description: "As the app's code calls it. Empty: there is one of it" }),
        ended: z.enum(VIEW_STARTER_ENDS).nullable().openapi({
          description: "How the last one came out. `null`: that isn't kept any more, or never was",
        }),
      })
      .nullable()
      .openapi({ description: "What started it while I was away. `null`: I was using the app" }),
  })
  .openapi("WorkspaceAppViewRead");
const readJson = ({ lastAt, ...one }: ViewRead): z.infer<typeof Read> => ({ ...one, lastAt: lastAt.toISOString() });

/**
 * What a person lets a Workspace app read of the workspace in their name (ADR 0409 §7, §8): how they lend it, how they take
 * it back, and what was read. Each answers whoever asks about their own and about nobody else's.
 */
export function workspaceAppViewsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const params = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });
  const path = "/organizations/{orgId}/workspace-apps/{app}/view";
  const lending = { db: deps.db, pubsub: deps.adapters.pubsub };

  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "What I let an app read in my name",
      request: { params },
      responses: { 200: json(View), ...errors },
    }),
    async (c) => c.json(viewJson(await appView(deps.db, { ...c.req.valid("param"), userId: c.get("user").id })), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path,
      tags,
      security,
      summary: "Let an app read in my name what I can see, or let it otherwise",
      description:
        "The channels I am in and the files, wiki pages and tasks I may see, never a direct conversation nor a confidential thread, and only to read. 409 `workspace_app.view_not_asked` when the app asks for no such thing, `workspace_app.views_full` when it reads in as many names as it may. An audit entry.",
      request: {
        params,
        body: {
          content: {
            "application/json": {
              schema: z
                .strictObject({
                  away: z.boolean().openapi({ description: "Also while I'm away, and not only while I use it" }),
                  history: z.boolean().openapi({ description: "What is there already too, not only what comes" }),
                })
                .openapi("WorkspaceAppViewLend"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(View), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      await lendView(lending, asking, c.req.valid("json"));
      return c.json(viewJson(await appView(deps.db, asking)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path,
      tags,
      security,
      summary: "Stop an app reading in my name",
      description: "At once, a read that is on its way too. What the app copied stays with it. An audit entry.",
      request: { params },
      responses: { 200: json(View), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      await takeBackView(lending, asking);
      return c.json(viewJson(await appView(deps.db, asking)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: `${path}/reads`,
      tags,
      security,
      summary: "What an app read in my name",
      description:
        "By place and day, the newest first, for 90 days. Nobody else reads this: not whoever owns the app, nor whoever manages the workspace.",
      request: {
        params,
        query: z.object({
          kind: Kind.optional(),
          search: z.string().max(200).optional().openapi({
            description: "Of a channel's name, or of what started it",
          }),
          after: z.string().max(2000).optional().openapi({ description: "`next` of the page before" }),
        }),
      },
      responses: { 200: json(z.object({ reads: z.array(Read), next: z.string().nullable() })), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const { reads, next } = await viewReads(deps.db, asking, c.req.valid("query"));
      return c.json({ reads: reads.map(readJson), next }, 200);
    },
  );

  return app;
}
