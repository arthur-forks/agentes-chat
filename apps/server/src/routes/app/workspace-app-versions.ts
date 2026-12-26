import {
  type AppVersionDeps,
  type AppVersionLine,
  type AppVersions,
  appVersionFile,
  appVersionPage,
  appVersions,
  makeVersionLive,
  NotFoundError,
  setGoesLiveAlone,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppTiming } from "./workspace-app-activity";
import { AppMakes, AppPlaceKind } from "./workspace-app-places";
import { AppStanding } from "./workspace-app-states";
import { AppToolApproval, AppToolKind } from "./workspace-app-tools";

export const VersionNumber = z.number().int().min(1).max(2_147_483_647);
const Named = z.object({ id: z.string(), name: z.string() });

const head = {
  app: z.object({ id: z.uuid(), handle: z.string(), name: z.string(), draft: z.boolean() }),
  manages: z.boolean().openapi({ description: "Whether I make its Versions live. Otherwise I read them." }),
  alone: z.boolean().openapi({
    description: "Whether its new Versions go live by themselves. A Draft's always do.",
  }),
  standing: AppStanding,
  live: z.number().int().nullable().openapi({ description: "The number of the live Version" }),
};
const Line = z
  .object({
    number: z.number().int(),
    message: z.string().openapi({ description: "What changed in it, in its maker's words" }),
    state: z.enum(["live", "ready", "held", "waits", "past"]).openapi({
      description:
        "`ready`: made after the live one, it can go live. `held`: its builder still tries it. `waits`: something in it has to be approved first. `past`: it was live, or another went live over it.",
    }),
    by: z.object({ user: Named.nullable(), agent: Named.nullable() }),
    createdAt: z.string(),
    liveAt: z.string().nullable().openapi({ description: "When it last went live" }),
    rebuiltOf: z.number().int().nullable().openapi({
      description:
        "The platform built it by itself, from the source of this Version and for a newer App kit or protocol.",
    }),
  })
  .openapi("WorkspaceAppVersionLine");
const Versions = z
  .object({
    ...head,
    rebuild: z
      .object({
        version: z.number().int().openapi({ description: "The live Version, built for what there is a newer one of" }),
        made: z.number().int().nullable().openapi({
          description: "The Version made of the same source, to make live. `null`: it couldn't be built.",
        }),
        problems: z
          .array(z.string())
          .openapi({ description: "What in the source has to change, in the build's words" }),
        until: z.string().nullable().openapi({ description: "When the live Version stops working" }),
      })
      .nullable(),
    versions: z.array(Line),
    next: z.number().int().nullable().openapi({ description: "More of them come with `before` this number." }),
  })
  .openapi("WorkspaceAppVersions");

const turned = <T extends z.ZodType>(of: T) => z.object({ from: of, to: of }).optional();
export const AppVersionChanges = z
  .union([
    z.object({ what: z.enum(["name", "description", "language"]), from: z.string(), to: z.string() }),
    z.object({ what: z.literal("page"), change: z.enum(["added", "removed"]) }),
    z.object({
      what: z.literal("tool"),
      change: z.enum(["added", "removed"]),
      name: z.string(),
      title: z.string(),
      does: AppToolKind,
      agents: z.boolean(),
    }),
    z.object({
      what: z.literal("tool"),
      change: z.literal("changed"),
      name: z.string(),
      title: z.string(),
      agents: z.boolean(),
      does: turned(AppToolKind),
      asks: turned(AppToolApproval),
      offers: turned(z.boolean()),
    }),
    z.object({
      what: z.enum(["skill", "durable"]),
      change: z.enum(["added", "removed", "changed"]),
      name: z.string(),
    }),
    z.object({
      what: z.literal("host"),
      change: z.enum(["added", "removed", "changed"]),
      name: z.string().nullable().openapi({ description: "An outside address. `null`: any public site." }),
      postReads: z.boolean().openapi({ description: "Whether its tools that only read may `POST` to it" }),
    }),
    z.object({
      what: z.literal("account"),
      change: z.enum(["added", "removed"]),
      name: z.string(),
      hosts: z.array(z.string()).openapi({ description: "The addresses its secret goes to" }),
      own: z.literal(true).optional().openapi({ description: "Each person connects theirs" }),
    }),
    z.object({
      what: z.literal("account"),
      change: z.literal("changed"),
      name: z.string(),
      hosts: z.object({ added: z.array(z.string()), removed: z.array(z.string()) }),
      readable: z.array(z.string()).openapi({ description: "The secret fields its code came to read itself" }),
    }),
    z.object({
      what: z.literal("webhook"),
      change: z.enum(["added", "removed"]),
      name: z.string(),
      methods: z.array(z.string()),
      signed: z.boolean().openapi({ description: "Whether the platform checks who calls it" }),
    }),
    z.object({
      what: z.literal("webhook"),
      change: z.literal("changed"),
      name: z.string(),
      methods: z.object({ added: z.array(z.string()), removed: z.array(z.string()) }),
      signed: turned(z.boolean()).optional(),
    }),
    z.object({
      what: z.literal("schedule"),
      change: z.enum(["added", "removed"]),
      name: z.string(),
      timing: AppTiming,
    }),
    z.object({
      what: z.literal("schedule"),
      change: z.literal("changed"),
      name: z.string(),
      timing: turned(AppTiming),
    }),
    z.object({
      what: z.literal("listener"),
      change: z.enum(["added", "removed"]),
      name: z.string(),
      keyed: z.boolean().openapi({ description: "Whether it runs once for each key its code starts" }),
    }),
    z.object({
      what: z.literal("listener"),
      change: z.literal("changed"),
      name: z.string(),
      keyed: turned(z.boolean()),
    }),
    z.object({
      what: z.literal("place"),
      change: z.enum(["added", "removed", "changed"]),
      name: z.string(),
      is: AppPlaceKind,
      history: z.literal(true).optional().openapi({ description: "Of a channel: what was said before too" }),
      posts: z.literal(true).optional().openapi({ description: "Of a channel: it posts there" }),
      reads: z
        .literal(false)
        .optional()
        .openapi({ description: "Of a channel it posts in: it reads nothing else of it" }),
    }),
    z
      .object({ what: z.literal("browser"), change: z.enum(["added", "removed", "changed"]), name: z.string() })
      .openapi({ description: "A browser it drives on a computer. `changed`: it opens other sites there." }),
    z.object({ what: z.literal("agent"), change: z.enum(["added", "removed"]), name: z.string() }).openapi({
      description: "An agent it gives work to",
    }),
    z.object({ what: z.literal("person"), change: z.enum(["added", "removed"]), name: z.string() }).openapi({
      description: "A person it may ask to come to a page of a browser it drives",
    }),
    z.object({ what: z.literal("view"), change: z.enum(["added", "removed"]) }).openapi({
      description: "Whether it asks people to let it read in their name",
    }),
    z.object({ what: z.literal("makes"), change: z.enum(["added", "removed"]), name: AppMakes }).openapi({
      description: "What it makes in the workspace",
    }),
  ])
  .openapi("WorkspaceAppVersionChange");

/** Something a person has to approve before a Version goes live. */
export const AppVersionWaitsFor = z.object({
  kind: z.enum(["account", "host", "need", "webhook", "listener", "view", "makes"]),
  name: z.string().nullable(),
  need: z.object({ is: z.string(), label: z.string() }).optional(),
  postReads: z.literal(true).optional(),
  unsigned: z.literal(true).optional().openapi({
    description: "Of a webhook: the platform checks nobody who calls it.",
  }),
  unserved: z.literal(true).optional().openapi({
    description: "Of an account or a need: this server gives none of its kind yet, so nobody can be asked for it.",
  }),
});

const Version = z
  .object({
    ...head,
    version: Line,
    older: z.object({ against: z.boolean(), live: z.boolean() }).openapi({
      description: "Whether the one it is compared with, or the live one, comes after it: making it live goes back.",
    }),
    against: z.number().int().nullable().openapi({
      description: "The number of the Version it is compared with. `null`: there is none.",
    }),
    changes: z.array(AppVersionChanges),
    between: z.array(z.object({ number: z.number().int(), message: z.string() })).openapi({
      description:
        "What the Versions between the two said of themselves, the newest first: those it brings, or going back takes away",
    }),
    betweenMore: z.number().int(),
    tables: z
      .object({ runs: z.array(z.string()), stays: z.array(z.string()), problem: z.string().nullable() })
      .openapi({
        description:
          "App migrations, by their files: which run as it goes live, which made after it stay, and the one that keeps it from going live. Going back undoes none.",
      }),
    executions: z
      .array(
        z.object({
          name: z.string(),
          count: z.number().int().openapi({ description: "Those that go on by themselves" }),
          halted: z.number().int().openapi({
            description: "Those that wait for a person's decision. They stay as they are whatever goes live.",
          }),
          moves: z.boolean().nullable().openapi({
            description:
              "Whether they move to it at their next Step unless `moving` says otherwise. `null`: they can't, it has no such function.",
          }),
        }),
      )
      .openapi({
        description: "What the app has in flight on other Versions, by its Durable function. Empty for the live one.",
      }),
    endsForAgents: z.array(z.string()).openapi({
      description:
        "Its tools, by name, that agents have now and lose as it goes live: they came to do more than was approved.",
    }),
    opens: z
      .array(z.object({ webhook: z.string(), methods: z.array(z.string()), unsigned: z.boolean() }))
      .openapi({ description: "The webhooks outside services may call once it goes live, and can't on the live one" }),
    starts: z
      .array(
        z.object({
          schedule: z.string(),
          timing: AppTiming,
          was: AppTiming.nullable().openapi({ description: "`null`: the live Version has none of the name" }),
          off: z.boolean().openapi({ description: "A person switched one of the name off, and it stays so" }),
        }),
      )
      .openapi({ description: "The schedules that start once it goes live, or fire at other times" }),
    listeners: z
      .array(
        z.object({
          listener: z.string(),
          keys: z.number().int().openapi({ description: "How many of its keys that is" }),
          does: z.enum(["restarts", "stops", "starts"]),
        }),
      )
      .openapi({ description: "Its Listeners that start again once it goes live, end for good, or start" }),
    waitsFor: z
      .array(AppVersionWaitsFor)
      .openapi({ description: "What a person has to approve before it can go live, as the app stands now" }),
    request: z.uuid().nullable().openapi({
      description:
        "The app's open request that asks for all of that, for whoever makes its Versions live. It may name another Version.",
    }),
    mayAsk: z.boolean().openapi({
      description: "Whether making it live asks for that: it was live, and an address of it was taken back since.",
    }),
    tries: z.boolean().openapi({
      description: "Whether I may open its page as a test (`…/test`): I may have the app changed, and it isn't live.",
    }),
    built: z.boolean().openapi({ description: "If not, it is built again as it goes live." }),
    description: z.string(),
    tools: z.array(
      z.object({
        name: z.string(),
        title: z.string(),
        description: z.string(),
        does: AppToolKind,
        asks: AppToolApproval,
        agents: z.boolean(),
      }),
    ),
    skills: z.array(z.object({ name: z.string(), description: z.string() })),
    packages: z.array(z.object({ name: z.string(), version: z.string() })),
    packagesMore: z.number().int(),
    files: z.array(
      z.object({
        path: z.string(),
        size: z.number().int(),
        change: z.enum(["added", "changed", "removed"]).nullable(),
      }),
    ),
  })
  .openapi("WorkspaceAppVersion");

const Side = z
  .object({
    version: z.number().int(),
    size: z.number().int(),
    text: z.string().nullable().openapi({ description: "`null`: it isn't text" }),
    cut: z.boolean().openapi({ description: "The file goes on after `text`." }),
  })
  .nullable();
const VersionFile = z
  .object({
    app: head.app,
    path: z.string(),
    now: Side,
    against: z.number().int().nullable(),
    before: Side,
  })
  .openapi("WorkspaceAppVersionFile");

/** Why a Version isn't live, though it was built. */
export const AppNotLive = z.object({
  why: z.enum(["source", "server", "full"]).openapi({
    description:
      "`source`: a new Version has to mend it. `server`: the same may work in a moment. `full`: the app's data has no room.",
  }),
  text: z.string(),
  file: z.string().optional(),
});

const LiveAnswer = z
  .object({
    state: z.enum(["live", "going", "not_live", "asked"]).openapi({
      description:
        "`going`: its App migrations still run, and it goes live once they are done. `not_live`: `problem` says why, and nothing changed. `asked`: an address of it was taken back since it was live. `request` asks for that, and it goes live as that is approved.",
    }),
    request: z.uuid().optional(),
    problem: AppNotLive.optional(),
  })
  .openapi("WorkspaceAppVersionLive");

/** How long a request waits for a Version to go live: a connection nothing is said on is closed after two minutes. */
const WAIT_MS = 90_000;

const lineJson = ({ createdAt, liveAt, ...line }: AppVersionLine): z.infer<typeof Line> => ({
  ...line,
  createdAt: createdAt.toISOString(),
  liveAt: liveAt?.toISOString() ?? null,
});

const versionsJson = ({ versions, rebuild, ...more }: AppVersions): z.infer<typeof Versions> => ({
  ...more,
  rebuild: rebuild && { ...rebuild, until: rebuild.until?.toISOString() ?? null },
  versions: versions.map(lineJson),
});

/** What builds Versions and reads them, where this server runs apps. */
export function withAppBuilds(deps: AppDeps): AppVersionDeps {
  const { appSandbox, appDatabases, artifacts } = deps.extras ?? {};
  if (!appSandbox || !artifacts?.blobs)
    throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
  const { pubsub, rateLimiter } = deps.adapters;
  return { db: deps.db, blobs: artifacts.blobs, appSandbox, appDatabases, pubsub, rateLimiter, log: deps.log };
}

/**
 * An app's Versions (ADR 0403 §6, §13): read by its owner, whoever may have it changed and whoever holds `manage_apps`,
 * and made live by the first and the last. To anyone else the app isn't there.
 */
export function workspaceAppVersionsRoutes(deps: AppDeps, waitMs = WAIT_MS) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const AppParams = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });
  const VersionParams = AppParams.extend({ version: z.coerce.number().pipe(VersionNumber) });
  const Against = z.object({
    against: z.coerce
      .number()
      .pipe(VersionNumber)
      .optional()
      .openapi({ description: "The number of the Version it is compared with: the live one where it is left out" }),
  });
  const withBuilds = () => withAppBuilds(deps);

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions",
      tags,
      security,
      summary: "An app's Versions, the newest first",
      request: { params: AppParams, query: z.object({ before: z.coerce.number().pipe(VersionNumber).optional() }) },
      responses: { 200: json(Versions), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(versionsJson(await appVersions(deps.db, asking, c.req.valid("query").before)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions/{version}",
      tags,
      security,
      summary: "One Version of an app: what it changes, what agents are told, its packages and its files",
      request: { params: VersionParams, query: Against },
      responses: { 200: json(Version), ...errors },
    }),
    async (c) => {
      const { version: number, ...of } = c.req.valid("param");
      const asking = { ...of, userId: c.get("user").id };
      const { version, ...page } = await appVersionPage(withBuilds(), asking, number, c.req.valid("query").against);
      return c.json({ ...page, version: lineJson(version) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions/{version}/file",
      tags,
      security,
      summary: "One file of a Version's source, with how it stands in the one it is compared with",
      request: { params: VersionParams, query: Against.extend({ path: z.string().min(1).max(1024) }) },
      responses: { 200: json(VersionFile), ...errors },
    }),
    async (c) => {
      const { version, ...of } = c.req.valid("param");
      const asking = { ...of, userId: c.get("user").id };
      return c.json(await appVersionFile(withBuilds(), asking, version, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions/{version}/live",
      tags,
      security,
      summary: "Make a Version live, or go back to an older one",
      description:
        "409 `workspace_app.live_changed` where another went live since you looked, `workspace_app.needs_approval` where something in it has to be approved first. Its App migrations run first, all or none; going back undoes none.",
      request: {
        params: VersionParams,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                live: VersionNumber.nullable().openapi({
                  description: "The number of the live Version as you read it",
                }),
                moving: z
                  .record(z.string().min(1).max(64), z.boolean())
                  .refine((chosen) => Object.keys(chosen).length <= 1000)
                  .optional()
                  .openapi({
                    description:
                      "By Durable function, whether its executions in flight move to this Version at their next Step or stay on theirs. One left out does as the Version declares.",
                  }),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(LiveAnswer), ...errors },
    }),
    async (c) => {
      const { version, ...of } = c.req.valid("param");
      const asking = { ...of, userId: c.get("user").id };
      // It goes on whatever becomes of the connection: half of it is nothing anybody wants.
      const going = makeVersionLive(withBuilds(), asking, { version, ...c.req.valid("json") });
      const late = Symbol();
      const answer = await Promise.race([going, Bun.sleep(waitMs).then(() => late)]);
      if (answer === late) {
        going.then(
          (problem) =>
            problem &&
            "why" in problem &&
            deps.log?.warn("a Version didn't go live after all", { app: of.app, version }),
          (error) =>
            deps.log?.warn("a Version didn't go live after all", {
              app: of.app,
              version,
              // A refusal's words may quote the app's source.
              error: error?.code ?? String(error),
            }),
        );
        return c.json({ state: "going" as const }, 200);
      }
      const came = answer as Awaited<typeof going>;
      if (!came) return c.json({ state: "live" as const }, 200);
      if ("request" in came) return c.json({ state: "asked" as const, request: came.request }, 200);
      return c.json({ state: "not_live" as const, problem: came }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions/alone",
      tags,
      security,
      summary: "Choose whether an app's new Versions go live by themselves",
      request: {
        params: AppParams,
        body: { content: { "application/json": { schema: z.object({ alone: z.boolean() }) } }, required: true },
      },
      responses: { 200: json(Versions), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      await setGoesLiveAlone({ db: deps.db, pubsub: deps.adapters.pubsub }, asking, c.req.valid("json").alone);
      return c.json(versionsJson(await appVersions(deps.db, asking)), 200);
    },
  );

  return app;
}
