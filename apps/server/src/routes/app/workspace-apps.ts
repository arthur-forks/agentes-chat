import {
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_ROUTE_CHARS,
  APP_PAGE_STACK_CHARS,
  APP_PAGE_WATCHES,
} from "@agenteschat/adapters/app-guards";
import {
  APP_PLACES,
  appPageNow,
  appPageRead,
  arrangeWorkspaceApps,
  callFromPage,
  isAgentesCloud,
  listWorkspaceApps,
  muteApp,
  NotFoundError,
  type OpenedApp,
  openAppPage,
  pinnedOwner,
  reportPageError,
  type StandingSandbox,
  type TestPageDeps,
  trackAppUsed,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { APP_DATABASE_REASONS, APP_DATABASE_WHY, databaseFault } from "../../app-database";
import { type AppKit, kitOf, ofMajor } from "../../app-kit";
import { APP_SANDBOX_STATES } from "../../app-sandbox";
import { SEEN_CHARS } from "../../realtime/app-pages";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  OrgParams,
  requireSession,
  security,
  surfaceOf,
} from "./context";
import { AppStanding } from "./workspace-app-states";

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

const AppPlace = z.enum(APP_PLACES).openapi({
  description: 'In sight in the sidebar, in its "More apps", or only on the page that lists every app',
});
const noticeCount = {
  waiting: z.number().int().openapi({ description: "What of it waits on me" }),
  unread: z.number().int().openapi({ description: "What only informs and I didn't read. None while it is muted." }),
  muted: z.boolean(),
};
const AppList = z
  .object({
    on: z.boolean().openapi({ description: "Whether this server runs Workspace apps" }),
    ask: z
      .object({ agentIds: z.array(z.string()) })
      .nullable()
      .openapi({ description: "The agents you may ask for an app, by name. `null`: you may not own one." }),
    apps: z.array(
      z.object({
        id: z.string(),
        handle: z.string(),
        name: z.string(),
        draft: z.boolean().openapi({ description: "Nobody but its owner may use it" }),
        level: z.enum(["use", "edit"]).openapi({ description: "What I may do with it" }),
        state: z.enum(["live", "paused"]).openapi({ description: "An Archived app is on no such list" }),
        place: AppPlace,
        ...noticeCount,
      }),
    ),
  })
  .openapi("WorkspaceAppList");
const Seen = z.string().openapi({
  description:
    "What it was read from, sealed for this server alone. Held on the realtime socket (`app.watch`), it says when that has changed.",
});

export const AppTestPairing = z
  .object({
    at: z.array(z.string()).openapi({ description: "The routes of its page where a person pairs one" }),
    until: z.date().nullable().openapi({ description: "It runs until then. `null`: nothing of it runs" }),
    startable: z.boolean().openapi({ description: "It ran and ended, and can be started for as long again" }),
  })
  .openapi("WorkspaceAppTestPairing");
const TestOfPage = z
  .object({
    of: z
      .uuid()
      .openapi({ description: "The app itself. `app.id` is the test's own, by which all it keeps is apart." }),
    version: z.number().int(),
    run: z.uuid().nullable().openapi({ description: "The Test run this page was opened as" }),
    pairing: AppTestPairing.nullable().openapi({
      description: "Of the accounts the app's code signs in to by itself. `null`: it has none",
    }),
    lends: z.object({ account: z.string().nullable() }).nullable().openapi({
      description:
        "Something it asks each person to lend it, by the account's name in the app. `account` null: what they see of the workspace. `null`: nothing of theirs",
    }),
  })
  .openapi("WorkspaceAppPageTest");
/** What the host of a test's page plays, and which Test run it was opened as. The app's own page has neither. */
const Played = z.object({
  run: z.uuid().optional(),
  level: z.enum(["use", "edit"]).optional().openapi({
    description: "Who is looking, as the app's code is told it. What I may really do stays as it is.",
  }),
});

/** What stands around an app's page, and may change while it is open. */
const around = {
  app: z.object({ id: z.string(), handle: z.string(), name: z.string(), draft: z.boolean() }),
  viewer: z.object({ id: z.string(), name: z.string(), level: z.enum(["use", "edit"]) }),
  manages: z.boolean().openapi({ description: "Whether I share it and take that back (`…/access`)" }),
  asks: z.boolean().openapi({ description: "Whether it asks to reach something now, where I manage it" }),
  lending: z
    .object({
      shows: z.enum(["card", "strip"]).openapi({
        description: "`card`: before the page, for I was never asked for some of it. `strip`: over the page",
      }),
      why: z.enum(["needs_reconnect", "new_host", "not_lent"]),
      account: z.string().nullable().openapi({
        description: "The one `why` is about, by its name in the app. `null`: what I can see of the workspace",
      }),
    })
    .nullable()
    .openapi({ description: "What it asks of mine and wasn't given. `null`: nothing" }),
  holds: z.boolean().openapi({
    description: "Whether it asks people for something of theirs, or holds something of mine: I may look at what",
  }),
  ready: z.number().int().nullable().openapi({
    description: "The number of a newer Version that could go live, where I may read it",
  }),
  standing: AppStanding,
  owner: z.object({ id: z.string(), name: z.string() }).nullable().openapi({ description: "`null`: nobody's" }),
  test: TestOfPage.nullable().openapi({ description: "Of a page opened as a test (`…/versions/{version}/test`)" }),
  seen: Seen,
};
export const AppPage = z
  .object({
    ...around,
    page: z
      .object({
        version: z.number().int(),
        language: z.string().openapi({ description: "The app's one language" }),
        reads: z.array(z.string()).openapi({ description: "Its tools that only read" }),
        script: z.string(),
        kit: z
          .object({
            major: z.number().int(),
            marks: z.boolean().openapi({ description: "Whether the person can mark an element of the page" }),
            frame: z.string().openapi({ description: "The empty document a browser draws the page in" }),
            scripts: z.array(z.string()),
            styles: z.array(z.string()),
          })
          .openapi({ description: "Addresses on this server, in the order they are written into the document" }),
      })
      .nullable(),
    without: z.enum(["held", "archived", "nothing_live", "no_page", "needs_update", "files_lost"]).nullable().openapi({
      description:
        "Why there is no page. `held`: agentes.chat paused the app, and nothing of it is shown to anyone. `needs_update`: it was built for an App kit this server no longer has. `files_lost`: the storage lost what it is made of.",
    }),
  })
  .openapi("WorkspaceAppPage");

const AppPageNow = z
  .object({ ...around, version: z.number().int().nullable().openapi({ description: "The live one" }) })
  .openapi("WorkspaceAppPageNow");

const news = {
  seen: Seen.optional(),
  again: z.number().int().optional().openapi({
    description: "With a Watch's that shows files: run it again in so many seconds, before what opens them ends",
  }),
  stale: z.array(z.number()).optional().openapi({
    description: "With a call that ran: which of `watches` to run again. Left out of one that ran: all of them.",
  }),
};
const AppPageAnswer = z
  .discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), value: z.unknown(), ...news }),
    z.object({
      ok: z.literal(false),
      ...news,
      error: z.object({
        code: z.string().openapi({ description: "One of the closed list of ADR 0410 §4" }),
        what: z.string().optional(),
        reason: z.string().optional(),
        appCode: z.string().optional(),
        message: z.string().optional().openapi({ description: "With `app_error`: the app's own words" }),
        seconds: z.number().optional(),
        retryable: z.boolean(),
      }),
    }),
  ])
  .openapi("WorkspaceAppPageAnswer");

export const AppParams = z.object({
  orgId: z.uuid(),
  app: z.string().min(1).max(64).openapi({ description: "Its handle, or its id" }),
});

/** A page with the addresses of the App kit it draws with, or why this server draws it no more. */
export async function withKit(kit: AppKit, opening: Promise<OpenedApp>) {
  const [{ page, ...opened }, list] = await Promise.all([opening, kit.list()]);
  if (!page) return { ...opened, page };
  const own = ofMajor(list, page.kit);
  if (!own) return { ...opened, page: null, without: "needs_update" as const };
  return { ...opened, page: { ...page, kit: kitOf(own, page.pieces, opened.viewer.level === "edit") } };
}

/** Everything an app's page is served with. */
export function pageDeps(deps: AppDeps): TestPageDeps & { appSandbox: StandingSandbox } {
  const { appSandbox, appDatabases, appExecutions, appOutbound: outbound, appWatchers: watchers } = deps.extras ?? {};
  const fileRefs = deps.extras?.appFileRefs;
  const accounts = deps.extras?.appAccounts;
  const blobs = deps.extras?.artifacts?.blobs;
  if (!appSandbox || !blobs || !watchers)
    throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
  const { rateLimiter } = deps.adapters;
  const executions = appExecutions?.deps;
  const { webhooks, places, speech } = executions ?? {};
  return {
    ...{ db: deps.db, blobs, appSandbox, appDatabases, executions, outbound, accounts, places, webhooks, watchers },
    speech,
    rateLimiter,
    fileRefs,
  };
}

/**
 * Workspace apps for the people who use them: an app's page and what it asks of the app (ADR 0410). And whether this
 * server runs Workspace apps, and why not (ADR 0402 §1, §14): for the installation's pinned owner, who can
 * do something about it, and never on agentes.chat itself.
 */
export function workspaceAppsRoutes(deps: AppDeps, kit: AppKit) {
  const app = createAppRouter(deps);
  app.use("/workspace-apps", requireSession(deps.auth));
  app.use("/organizations/*", requireSession(deps.auth));

  const pages = () => pageDeps(deps);
  const params = AppParams;
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps",
      tags,
      summary: "The Workspace apps with a page that you can use, in your own order",
      description: 'One you never placed comes last: in sight while fewer than six are, in "More apps" after.',
      security,
      request: { params: OrgParams },
      responses: { 200: json(AppList), ...errors },
    }),
    async (c) => c.json(await listWorkspaceApps(deps.db, c.req.valid("param").orgId, c.get("user").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/me/sidebar/workspace-apps",
      tags,
      summary: "Put your Workspace apps where you want them in your sidebar, in this order",
      description: "Yours alone, on every device. An app you can't use is left out, and one you don't name stays.",
      security,
      request: {
        params: OrgParams,
        body: {
          content: {
            "application/json": {
              schema: z.object({ apps: z.array(z.object({ id: z.uuid(), place: AppPlace })).max(1000) }),
            },
          },
        },
      },
      responses: { 200: json(AppList), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await arrangeWorkspaceApps(deps.db, orgId, c.get("user").id, c.req.valid("json").apps), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page",
      tags,
      summary: "What a Workspace app's page is written with, for one of the people it is open to",
      description:
        "403 `workspace_app.not_open` for anyone else in the workspace, naming the app and its owner. 404 `workspace_app.off` where this server runs no apps.",
      security,
      request: { params },
      responses: { 200: json(AppPage), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const opened = await withKit(kit, openAppPage(pages(), asking));
      // Nobody waits for it (ADR 0414 §13). Where a card stands before the page, it is used once that is answered.
      if (opened.page && !opened.test && opened.lending?.shows !== "card")
        trackAppUsed(deps.db, { id: opened.app.id, orgId: asking.orgId }, asking.userId, surfaceOf(c.req.raw.headers));
      return c.json(opened, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/now",
      tags,
      summary:
        "Which Version of an app is live, whether it is Paused and what I may do with it, while its page is open",
      description: "403 and 404 as its page: whoever could open it no longer may, or it is gone.",
      security,
      request: { params, query: Played },
      responses: { 200: json(AppPageNow), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id, played: c.req.valid("query") };
      return c.json(await appPageNow(pages(), asking), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/call",
      tags,
      summary: "Runs one of an app's tools for the person whose page asks",
      description: "What the app or the platform refuses is an answer too, with its code. Nothing is run twice.",
      security,
      request: {
        params,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                tool: z.string().min(1).max(200),
                input: z.unknown().optional(),
                watch: z
                  .boolean()
                  .openapi({ description: "The page keeps the answer fresh, which only a read can be" }),
                first: z.boolean().optional().openapi({
                  description: "With `watch`: somebody waits for this answer, so it goes ahead of the ones that don't",
                }),
                watches: z
                  .array(z.object({ id: z.number(), seen: z.string().max(SEEN_CHARS) }))
                  .max(APP_PAGE_WATCHES)
                  .optional()
                  .openapi({ description: "The page's Watches as they were last answered, for `stale`" }),
                played: Played.optional().openapi({ description: "Of a page opened as a test, by its host" }),
              }),
            },
          },
        },
      },
      responses: { 200: json(AppPageAnswer), ...errors },
    }),
    async (c) => {
      const { watches: held, tool, input, watch, first, played } = c.req.valid("json");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id, played };
      const call = { tool, input, watch, first, held, signal: c.req.raw.signal };
      return c.json(await callFromPage(pages(), asking, call), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/errors",
      tags,
      summary: "Keeps what went wrong in an app's page, for whoever builds it",
      security,
      request: {
        params,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                version: z.number().int().positive().max(2_147_483_647),
                kind: z.enum(["load", "draw", "code"]),
                message: z.string().max(APP_PAGE_ERROR_CHARS),
                stack: z.string().max(APP_PAGE_STACK_CHARS).optional(),
                route: z.string().max(APP_PAGE_ERROR_CHARS),
              }),
            },
          },
        },
      },
      responses: { 200: json(z.object({ kept: z.boolean() })), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json({ kept: await reportPageError(pages(), asking, c.req.valid("json")) }, 200);
    },
  );

  const notices = { db: deps.db, pubsub: deps.adapters.pubsub };
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/mute",
      tags,
      summary: "Mute an app for yourself, on every device, or hear from it again",
      description:
        "Muted it sends you no push and no banner and shows no quiet count. The inbox keeps everything, and what waits on you still counts.",
      security,
      request: { params, body: body(z.object({ muted: z.boolean() })) },
      responses: { 200: json(z.object(noticeCount)), ...errors },
    }),
    async (c) => {
      const person = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await muteApp(notices, person, c.req.valid("json").muted), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/opened",
      tags,
      summary: "I opened a page of the app: what only informs and links to it is read",
      security,
      request: { params, body: body(z.object({ route: z.string().min(1).max(APP_PAGE_ROUTE_CHARS) })) },
      responses: { 200: json(z.object({ read: z.number().int() })), ...errors },
    }),
    async (c) => {
      const person = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await appPageRead(notices, person, c.req.valid("json").route), 200);
    },
  );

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
