import {
  type AppVersionDeps,
  type AppVersionLine,
  appVersionFile,
  appVersionPage,
  appVersions,
  makeVersionLive,
  NotFoundError,
  setGoesLiveAlone,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppToolApproval, AppToolKind } from "./workspace-app-tools";
import { AppStandingSchema } from "./workspace-apps";

const VersionNumber = z.number().int().min(1).max(2_147_483_647);
const Named = z.object({ id: z.string(), name: z.string() });

const head = {
  app: z.object({ id: z.uuid(), handle: z.string(), name: z.string(), draft: z.boolean() }),
  manages: z.boolean().openapi({ description: "Whether I make its Versions live. Otherwise I read them." }),
  alone: z.boolean().openapi({
    description: "Whether its new Versions go live by themselves. A Draft's always do.",
  }),
  standing: AppStandingSchema,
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
  })
  .openapi("WorkspaceAppVersionLine");
const Versions = z
  .object({
    ...head,
    versions: z.array(Line),
    next: z.number().int().nullable().openapi({ description: "More of them come with `before` this number." }),
  })
  .openapi("WorkspaceAppVersions");

const turned = <T extends z.ZodType>(of: T) => z.object({ from: of, to: of }).optional();
const Change = z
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
  ])
  .openapi("WorkspaceAppVersionChange");

const Version = z
  .object({
    ...head,
    version: Line,
    against: z.number().int().nullable().openapi({
      description: "The number of the Version it is compared with. `null`: there is none.",
    }),
    changes: z.array(Change),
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
    endsForAgents: z.array(z.string()).openapi({
      description:
        "Its tools, by name, that agents have now and lose as it goes live: they came to do more than was approved.",
    }),
    waitsFor: z.array(
      z.object({
        kind: z.enum(["account", "host", "need", "webhook", "listener"]),
        name: z.string().nullable(),
        need: z.object({ is: z.string(), label: z.string() }).optional(),
      }),
    ),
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

const LiveAnswer = z
  .object({
    state: z.enum(["live", "going", "not_live"]).openapi({
      description:
        "`going`: its App migrations still run, and it goes live once they are done. `not_live`: `problem` says why, and nothing changed.",
    }),
    problem: z
      .object({
        why: z.enum(["source", "server", "full"]).openapi({
          description:
            "`source`: a new Version has to mend it. `server`: the same may work in a moment. `full`: the app's data has no room.",
        }),
        text: z.string(),
        file: z.string().optional(),
      })
      .optional(),
  })
  .openapi("WorkspaceAppVersionLive");

/** How long a request waits for a Version to go live: a connection nothing is said on is closed after two minutes. */
const WAIT_MS = 90_000;

const lineJson = ({ createdAt, liveAt, ...line }: AppVersionLine): z.infer<typeof Line> => ({
  ...line,
  createdAt: createdAt.toISOString(),
  liveAt: liveAt?.toISOString() ?? null,
});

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
  const withBuilds = (): AppVersionDeps => {
    const { appSandbox, appDatabases, artifacts } = deps.extras ?? {};
    if (!appSandbox || !artifacts?.blobs)
      throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    const { pubsub, rateLimiter } = deps.adapters;
    return { db: deps.db, blobs: artifacts.blobs, appSandbox, appDatabases, pubsub, rateLimiter, log: deps.log };
  };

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
      const { versions, ...more } = await appVersions(deps.db, asking, c.req.valid("query").before);
      return c.json({ ...more, versions: versions.map(lineJson) }, 200);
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
        "409 `workspace_app.live_changed` where another went live since you looked. Its App migrations run first, all or none; going back undoes none.",
      request: {
        params: VersionParams,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                live: VersionNumber.nullable().openapi({
                  description: "The number of the live Version as you read it",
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
      const going = makeVersionLive(withBuilds(), asking, { version, live: c.req.valid("json").live });
      const late = Symbol();
      const answer = await Promise.race([going, Bun.sleep(waitMs).then(() => late)]);
      if (answer === late) {
        going.then(
          (problem) => problem && deps.log?.warn("a Version didn't go live after all", { app: of.app, version }),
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
      const problem = answer as Awaited<typeof going>;
      return c.json(problem ? { state: "not_live" as const, problem } : { state: "live" as const }, 200);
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
      const { versions, ...more } = await appVersions(deps.db, asking);
      return c.json({ ...more, versions: versions.map(lineJson) }, 200);
    },
  );

  return app;
}
