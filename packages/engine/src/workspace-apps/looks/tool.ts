/**
 * `look_at_app` (ADR 0412 §6, §11): the agent that builds an app sees its page before it says it is done, as the person it
 * works for would. The page opens on the agent's own computer by an address that is good once (`state.ts`). What it shows
 * reaches the model as outside text and a picture, and is kept nowhere.
 */
import {
  APP_LOOK_TEXT_CHARS,
  APP_LOOKS_AN_HOUR,
  APP_PAGE_ROUTE_CHARS,
  limitHit,
  PAGE_LOOK_HEIGHTS,
  type PageLookState,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { ConflictError, TooManyError, ValidationError } from "../../errors";
import type { MachineCaller } from "../../machine-hub";
import { APPS_BUILD_SCOPE } from "../../tools/scopes";
import type { ToolContext, ToolDefinition, ToolOutput } from "../../tools/types";
import { untrustedBlock } from "../../untrusted";
import { accountsAsked } from "../accounts/service";
import type { WorkspaceApp } from "../apps";
import { inSourceOf } from "../in-source";
import { type OpenedApp, openAppPage } from "../page";
import { fitWords } from "../said";
import { openTestPage, type TestPageDeps } from "../tests/page";
import { testOf } from "../tests/state";
import { type AppVersion, refOf } from "../versions";
import type { PageLooker } from "./looker";
import { beginLook, endLook } from "./state";
import { lookAtVisit } from "./visit";

export interface LookToolDeps extends Omit<TestPageDeps, "db" | "watchers"> {
  watchers?: TestPageDeps["watchers"];
  /** This server's address, which the agent's computer opens the page at. */
  publicUrl?: string;
  computers?: { hub: MachineCaller };
  /** Left out: no agent of this server has a browser. */
  looker?: PageLooker;
}
interface Beside {
  guarded(run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>): ToolDefinition["execute"];
  /** The app the call names and who is behind the run, who may have it changed, with the Version it asks for. */
  named(
    input: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<{ userId: string; app: WorkspaceApp; version: AppVersion }>;
  appRef: Record<string, unknown>;
  deps: LookToolDeps;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** A page of the web app's build, which holds nothing: `apps/web/src/app-look/main.ts`. */
const LOOK_PAGE = "/app-look.html";
const WIDTHS = { window: 1280, phone: 390 } as const;
const HEIGHTS = { window: 900, phone: 844 } as const;
const INSTEAD =
  "Without a picture, go by what you do have: what the build checked, its tools tried with test_app, the errors its page reported to read_app and read_app_activity. Then ask the person who asked you to open the page and tell you what they see, and say to them that you haven't seen it.";
const HOW: Record<PageLookState, string> = {
  drawn: "",
  late: " It was still working as the picture was taken, so some of it may be missing.",
  failed: " It broke before there was anything to see.",
};

export function lookTool({ guarded, named, appRef, deps }: Beside): ToolDefinition {
  return {
    name: "look_at_app",
    description: `See a Workspace app's page as the person who asked you sees it: a picture, its text, and what went wrong in it. Do it before you say that a page is done, and after each change to it, at a phone's width too. The live Version shows the app's real data, and nothing that changes something is run there. A Version that isn't live opens as a test, on data of its own, where all it does is run: fill that with query_app_test_data first. With \`visit\`: instead, the web page that a test's Visit is on now. It needs your browser on a connected computer. ${APP_LOOKS_AN_HOUR} looks an hour for each app.`,
    scope: APPS_BUILD_SCOPE,
    inputSchema: {
      type: "object",
      properties: {
        app: appRef,
        version: {
          type: "integer",
          minimum: 1,
          maximum: 2_147_483_647,
          description: "The Version's number. Left out: the newest.",
        },
        route: {
          type: "string",
          minLength: 1,
          maxLength: APP_PAGE_ROUTE_CHARS,
          description: "Where in the app, as its own code names it, such as /expenses/new. Left out: /",
        },
        phone: { type: "boolean", description: `At a phone's width, ${WIDTHS.phone} px, and not a window's` },
        dark: { type: "boolean", description: "In the dark theme" },
        height: {
          type: "integer",
          minimum: PAGE_LOOK_HEIGHTS[0],
          maximum: PAGE_LOOK_HEIGHTS[1],
          description: "How much of a long page the picture holds, in px. Left out: one screen.",
        },
        visit: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "The Need of a Visit that is open in the test of this Version",
        },
      },
      required: ["app"],
      additionalProperties: false,
    },
    describe: (input) => ({ title: `Look at the app ${str(input.app)}`, detail: str(input.visit) || str(input.route) }),
    execute: guarded(async (input, ctx) => {
      const its = await named(input, ctx);
      return input.visit === undefined ? page(ctx, its, input) : visit(ctx, its, str(input.visit));
    }),
  };

  async function page(
    ctx: ToolContext,
    { userId, app, version }: Awaited<ReturnType<Beside["named"]>>,
    input: Record<string, unknown>,
  ): Promise<ToolOutput> {
    const { looker, publicUrl, watchers } = deps;
    const route = str(input.route) || "/";
    if (!route.startsWith("/"))
      throw new ValidationError("A route starts with a slash", "workspace_app.invalid_change");
    const why = looker && publicUrl && watchers ? await looker.whyNot(ctx) : "This server gives its agents no browser.";
    if (why || !looker || !publicUrl || !watchers) return unseen(why ?? "");
    await count(app);
    const at = { ...deps, watchers, db: ctx.db };
    const isLive = version.id === app.liveVersionId;
    const asking = { orgId: ctx.orgId, userId, app: app.id };
    const opened = isLive
      ? await openAppPage(at, { ...asking, isLook: true })
      : await openTestPage(at, asking, { version: version.number, agentId: ctx.agentId, signal: ctx.signal });
    if (!opened.page) throw noPage(opened);
    // Another may have gone live as this was asked for: what is said is of the one that was seen.
    const number = opened.page.version;
    const its = {
      orgId: ctx.orgId,
      app: opened.app.id,
      userId,
      agentId: ctx.agentId,
      run: opened.test?.run ?? undefined,
    };
    const { id, ticket } = await beginLook(ctx.db, its);
    const size = input.phone === true ? "phone" : "window";
    const height = typeof input.height === "number" ? input.height : HEIGHTS[size];
    const request = { url: addressOf(publicUrl, ticket, input, route), width: WIDTHS[size], height };
    const seen = await looker.look(ctx, { ...request, dark: input.dark === true }).catch(async (error) => {
      await endLook(ctx.db, id);
      throw error;
    });
    const { refused, faults } = await endLook(ctx.db, id);
    if ("why" in seen) return unseen(seen.why);
    const built = version.number === number ? version.id : undefined;
    const broke = await inSourceOf(
      at,
      ctx.orgId,
      faults.map((fault) => ({ ...fault, builtAs: built })),
    );
    const ran = opened.test ? await testOf(ctx.db, version) : null;
    const [text = "", ...errors] = await fit(ctx, ran ?? version, userId, opened, [
      seen.look.text,
      ...broke.map(({ message, stack }) =>
        stack?.includes(message) ? stack : [message, stack].filter(Boolean).join("\n"),
      ),
    ]);
    const where = opened.test ? "opened as a test, on data of its own" : "the live one, with the app's own data";
    return {
      content: [
        `The page of Version ${number} of ${app.handle}, ${where}, as ${opened.viewer.name} sees it at ${JSON.stringify(route)}, ${WIDTHS[size]} by ${height} px.${HOW[seen.state]}`,
        ...around(opened),
        ...(refused.length > 0
          ? [
              `By itself, as it opened, it called ${refused.map((name) => JSON.stringify(name)).join(", ")}, which changes something: nothing of that was run, for this is the live app. People's pages do run it.`,
            ]
          : []),
        untrustedBlock("the page of a Workspace app", text || "(no text)", APP_LOOK_TEXT_CHARS),
        ...(errors.length > 0
          ? ["What went wrong in it:", untrustedBlock("the errors of a Workspace app's page", errors.join("\n\n"))]
          : []),
      ].join("\n"),
      images: [{ mediaType: "image/jpeg", data: seen.look.picture }],
    };
  }

  async function visit(
    ctx: ToolContext,
    { userId, app, version }: Awaited<ReturnType<Beside["named"]>>,
    need: string,
  ): Promise<ToolOutput> {
    if (version.id === app.liveVersionId)
      throw new ConflictError(
        "That Version is live: what its Visits show is nobody's to look at. Try a Version that isn't, and look at its test's.",
        "workspace_app.is_live",
      );
    const tested = await testOf(ctx.db, version);
    if (!tested) return { content: "This Version has no test yet: run something of it with test_app.", isError: true };
    await count(app);
    const from = { db: ctx.db, hub: deps.computers?.hub, signal: ctx.signal };
    const seen = await lookAtVisit(from, refOf(tested), need);
    if ("why" in seen) return { content: seen.why, isError: true };
    const [text = ""] = await fit(ctx, tested, userId, null, [seen.look.text]);
    return {
      content: `The page that the test's Visit ${JSON.stringify(need)} is on now. What the platform typed there is covered.\n${untrustedBlock("a website", text || "(no text)", APP_LOOK_TEXT_CHARS)}`,
      images: [{ mediaType: "image/jpeg", data: seen.look.picture }],
    };
  }

  async function count(app: WorkspaceApp) {
    const rule = { limit: APP_LOOKS_AN_HOUR, windowMs: 60 * 60_000 };
    const { allowed, resetAt } = await deps.rateLimiter.consume(`workspace-app-look:${app.id}`, rule);
    if (allowed) return;
    const { words, retryAfter } = limitHit(rule, resetAt);
    throw new TooManyError(`Too many looks at this app: at most ${words}`, "rate_limited", { retryAfter, words });
  }

  /** What is shown to a person may still not reach a model: a value of the app's accounts, an address of its webhooks. */
  async function fit(
    ctx: ToolContext,
    version: AppVersion,
    userId: string,
    opened: OpenedApp | null,
    words: string[],
  ): Promise<string[]> {
    const { users } = schema;
    const [person] = opened
      ? [opened.viewer]
      : await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId));
    const asked = accountsAsked(version.declaration, { via: "page", person: person ?? { id: userId, name: "" } });
    const said = await fitWords(deps, refOf(version), asked, words);
    return said.map((one) => one ?? "(left out: a secret of the app's accounts stood in it)");
  }
}

/** The ticket goes after the `#`, which no browser sends: neither a log nor a proxy on the way has it. */
function addressOf(publicUrl: string, ticket: string, input: Record<string, unknown>, route: string): string {
  const url = new URL(LOOK_PAGE, publicUrl);
  url.hash = new URLSearchParams({ ticket, route, theme: input.dark === true ? "dark" : "light" }).toString();
  return url.href;
}

const unseen = (why: string): ToolOutput => ({ content: `${why} ${INSTEAD}`.trim(), isError: true });

const WITHOUT: Record<NonNullable<OpenedApp["without"]>, string> = {
  archived: "The app is archived: nobody sees a page of it.",
  held: "agentes.chat paused this app: nobody sees a page of it.",
  nothing_live: "The app has no live Version, so it has no page.",
  no_page: "This Version has no page: there is nothing to look at. Try its tools with test_app.",
  files_lost: "The server's storage lost what this Version was built into: submit it again with change_app.",
  needs_update:
    "The page can't be opened: it was built for an App kit this server no longer has. Submit the app again and it is built for the one there is.",
};
const noPage = ({ without }: OpenedApp) => new ConflictError(WITHOUT[without ?? "no_page"], "workspace_app.no_page");

/** What stands around the page on the person's screen, which the picture hasn't. */
function around({ standing, lending, test }: OpenedApp): string[] {
  return [
    ...(standing.state === "paused" ? ["The app is Paused: its page reads and does nothing else, and says so."] : []),
    ...(lending?.shows === "card"
      ? [
          "They were never asked to lend what this app asks of each person: on their screen a card that asks stands before this page.",
        ]
      : []),
    ...(test?.lends ? ["What the app asks each person to lend, a test never has."] : []),
  ];
}
