import { BROWSER_LIMITS, type BrowserInputEvent, parseBrowserInputEvent } from "@agenteschat/adapters";
import { type AppHandOffs, NotFoundError, ValidationError } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const HandOff = z
  .object({
    id: z.uuid(),
    state: z.enum(["waiting", "held", "done", "given_up", "out_of_time", "stopped"]).openapi({
      description: "`held`: somebody has control. `stopped`: the browser closed, or the app may ask nobody any more.",
    }),
    doing: z.string().openapi({ description: "What the browser waits for, in the app's own words" }),
    computer: z.string().nullable().openapi({ description: "The computer it is on. `null`: it was removed" }),
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string(), ownerUserId: z.string().nullable() }),
    executionId: z.uuid(),
    visitId: z.uuid().openapi({ description: "The browser, to watch as whoever looks after the app" }),
    createdAt: z.string(),
    dueAt: z.string().openapi({ description: "Until when somebody may still come" }),
    controller: z.object({ id: z.string(), name: z.string() }).nullable().openapi({
      description: "Who has control, or had it as it ended",
    }),
    takenAt: z.string().nullable(),
    endedAt: z.string().nullable(),
    mine: z.boolean().openapi({ description: "You have control now" }),
  })
  .openapi("WorkspaceAppHandOff");

const Seen = z
  .union([
    z.object({
      look: z.object({
        mark: z.string().openapi({ description: "Stands for this picture: the `not` of your next question" }),
        data: z.string().openapi({ description: "A JPEG in base64, with dots where a typed secret would be" }),
        width: z.number().int().openapi({ description: "Of the page: where a press lands" }),
        height: z.number().int(),
        host: z.string(),
        title: z.string(),
      }),
    }),
    z.object({ same: z.literal(true) }).openapi({ description: "It shows the picture you have still. Ask again." }),
    z.object({ hidden: z.literal(true) }).openapi({ description: "A person has control, so nobody else sees it" }),
  ])
  .openapi("WorkspaceAppBrowserSeen");
const Not = z.object({
  not: z.string().max(100).optional().openapi({
    description: "The `mark` of the picture you have: answered as the page shows another, or with `same` in a while",
  }),
});

const Use = z
  .object({
    events: z
      .array(z.looseObject({ kind: z.enum(["mouse", "key", "touch", "text"]) }))
      .max(BROWSER_LIMITS.inputEvents)
      .openapi({ description: "In order, as `browser.input` has them" }),
    back: z.literal(true).optional().openapi({ description: "A step back in the page's history" }),
  })
  .openapi("WorkspaceAppHandOffUse");

/**
 * A page of an app's browser that waits for a person, and watching one (ADR 0411 §10). What waits is there for whoever it
 * asks and for nobody else; watching is for the app's owner, and for whoever manages the workspace's apps and drives its browsers.
 */
export function workspaceAppHandOffsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const one = "/organizations/{orgId}/workspace-app-hand-offs/{handOff}";
  const request = { params: OrgParams.extend({ handOff: z.uuid() }) };
  const responses = { 200: json(HandOff), ...errors };
  const its = (): AppHandOffs => {
    const handOffs = deps.extras?.appHandOffs;
    if (!handOffs) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    return handOffs;
  };

  app.openapi(
    createRoute({
      ...{ method: "get", path: one, tags, security, request, responses },
      summary: "A page of an app's browser that waits for you, or that you took",
    }),
    async (c) => c.json(await its().read({ ...c.req.valid("param"), userId: c.get("user").id }), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${one}/take`, tags, security, request, responses },
      summary: "Take control of it",
      description:
        "One person at a time: 409 `workspace_app.hand_off_taken` while another has it. Each time is an audit entry.",
    }),
    async (c) => c.json(await its().take({ ...c.req.valid("param"), userId: c.get("user").id }), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${one}/leave`, tags, security, responses },
      request,
      summary: "Go away from it, for somebody else to come",
    }),
    async (c) => c.json(await its().leave({ ...c.req.valid("param"), userId: c.get("user").id }), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${one}/end`, tags, security, responses },
      summary: "Say that you did it, or that you give up: the app goes on",
      request: {
        ...request,
        body: {
          content: { "application/json": { schema: z.object({ how: z.enum(["done", "given_up"]) }) } },
          required: true,
        },
      },
    }),
    async (c) =>
      c.json(await its().end({ ...c.req.valid("param"), userId: c.get("user").id }, c.req.valid("json").how), 200),
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${one}/look`, tags, security },
      summary: "What the page shows, while you have control",
      request: { ...request, query: Not },
      responses: { 200: json(Seen), ...errors },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await its().look(asking, c.req.valid("query").not), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${one}/use`, tags, security },
      summary: "Your keys and presses on the page, while you have control",
      request: { ...request, body: { content: { "application/json": { schema: Use } }, required: true } },
      responses: {
        200: json(
          z.object({
            kept: z.boolean().openapi({
              description: "Some of it would have changed what the platform typed, and did nothing",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { events, back } = c.req.valid("json");
      const read = events.map(parseBrowserInputEvent);
      if (read.includes(null)) throw new ValidationError("One of these is no key or press");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await its().use(asking, { events: read as BrowserInputEvent[], ...(back ? { back } : {}) }), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: "/organizations/{orgId}/workspace-apps/{app}/visits/{visit}/look", tags, security },
      summary: "What an open browser of an app's shows",
      description:
        "For the app's owner, and for whoever holds `manage_apps` and `control_browsers`. Nothing of theirs reaches the page.",
      request: {
        params: OrgParams.extend({
          app: z.string().max(64).openapi({ description: "Its handle or its id" }),
          visit: z.uuid(),
        }),
        query: Not,
      },
      responses: { 200: json(Seen), ...errors },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await its().watch(asking, c.req.valid("query").not), 200);
    },
  );

  return app;
}
