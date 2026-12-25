import { APP_PAGE_NAMES } from "@agenteschat/adapters";
import { pageNames, pagePeople } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";
import { AppParams, pageDeps } from "./workspace-apps";

const tags = ["Workspace apps"];
const name = {
  name: z.string(),
  picture: z.string().optional().openapi({ description: "Of a person: their photo made small, a WebP in base64" }),
};

/** What stands on an app's page for the ids it holds (ADR 0410 §3, §6). Its host asks: the page itself reaches none. */
export function workspaceAppPageLookupRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/lookup",
      tags,
      summary: "The names of people and things that an app's page shows by their ids",
      description:
        "Only of what the app itself may read, and of the people it is open to. The rest is `null`, for one reason or another: what you may see yourself changes nothing here.",
      security,
      request: {
        params: AppParams,
        body: body(
          z.object({
            things: z
              .array(
                z.object({
                  kind: z.enum(["person", "channel", "file", "wiki", "task"]),
                  id: z.string().min(1).max(200),
                }),
              )
              .min(1)
              .max(APP_PAGE_NAMES),
          }),
        ),
      },
      responses: { 200: json(z.object({ names: z.array(z.object(name).nullable()) })), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json({ names: await pageNames(pageDeps(deps), asking, c.req.valid("json").things) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/people",
      tags,
      summary: "The people an app is open to, to pick one on its page",
      security,
      request: { params: AppParams, query: z.object({ q: z.string().max(200).default("") }) },
      responses: {
        200: json(
          z.object({
            people: z.array(z.object({ id: z.string(), handle: z.string().optional(), ...name })),
            more: z.boolean().openapi({ description: "There are others: `q` finds them, by any part of a name" }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await pagePeople(pageDeps(deps), asking, c.req.valid("query").q), 200);
    },
  );

  return app;
}
