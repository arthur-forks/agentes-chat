import {
  APP_ACCOUNTS,
  APP_AUDIENCE,
  APP_HOSTS,
  APP_LISTENERS,
  APP_PLACES,
  APP_REACH_WHY_CHARS,
  APP_WEBHOOKS,
} from "@agenteschat/adapters/app-guards";
import {
  appAccess,
  changeAppAccess,
  decideReachRequest,
  NotFoundError,
  type ReachRequest,
  reachRequest,
  requestedSkill,
  sendReachRequest,
  type WorkspaceAppAccess,
  withdrawReachRequest,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { AppScheduleLine } from "./workspace-app-activity";
import { AgentWorkLevel, AgentWorkShare } from "./workspace-app-assignments";
import { AppMakes, AppPlaceKind } from "./workspace-app-places";
import { AppToolApproval, AppToolKind } from "./workspace-app-tools";
import { AppComputer } from "./workspace-app-visits";
import { AppWebhookCheck } from "./workspace-app-webhooks";

const Level = z.enum(["use", "edit"]).openapi({
  description: "`use`: opens the app and uses it. `edit`: may have it changed too.",
});
const Who = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("everyone") }),
    z.object({ type: z.literal("role"), id: z.uuid() }),
    z.object({ type: z.literal("person"), id: z.string().max(200) }),
  ])
  .openapi("WorkspaceAppSubject", { description: "Everyone in the workspace, whoever holds a role, or a person" });
const Named = z.object({ id: z.string(), name: z.string() });

const Host = z.string().openapi({
  description:
    "An outside host the app calls: a name, with a port where it isn't 443, or `*.example.com` for one label",
});
const PostReads = z.boolean().openapi({ description: "A tool that only reads may `POST` to it too" });

const Reads = z
  .array(z.number().int())
  .openapi({ description: "How often, each of the last fourteen days, today last" });

const Common = {
  id: z.string().openapi({ description: "Of this piece, for `decide`" }),
  anywhere: z.literal(true).optional().openapi({
    description: "It lets the app reach any address: a person ticks it by itself, and no button ticks it with others.",
  }),
};
const Piece = z
  .discriminatedUnion("kind", [
    z.object({
      ...Common,
      kind: z.literal("audience"),
      who: Who,
      level: Level,
      from: Level.optional().openapi({ description: "What they may do already" }),
      privately: z
        .object({
          places: z.array(z.string().nullable()).openapi({ description: "`null`: one whose name you may not know" }),
          more: z.number().int().openapi({ description: "How many people the app isn't open to yet" }),
          member: z.boolean().openapi({ description: "You are a member of each: only such a person approves it" }),
        })
        .optional()
        .openapi({ description: "The private channels the app reads, which they may come to see through it" }),
    }),
    z.object({ ...Common, kind: z.literal("notify"), person: z.string() }).openapi({
      description: "Someone the app isn't open to, whom it may notify: they read its words and get no way in",
    }),
    z.object({
      ...Common,
      kind: z.literal("tool"),
      tool: z.string(),
      title: z.string(),
      description: z.string(),
      does: AppToolKind,
      choice: AppToolApproval,
      decides: z.boolean().openapi({ description: "Its code decides at each call, so that `app` can be chosen." }),
    }),
    z.object({
      ...Common,
      kind: z.literal("account"),
      account: z.string().openapi({ description: "Its name in the app" }),
      hosts: z.array(z.string()).openapi({ description: "The addresses its secret goes to, and no other" }),
      readable: z.array(z.string()).openapi({ description: "The fields the app's code reads itself" }),
      adds: z
        .object({ hosts: z.array(z.string()), readable: z.array(z.string()) })
        .optional()
        .openapi({ description: "What of that is new, where less was approved before" }),
      own: z.literal(true).optional().openapi({
        description: "Each person connects their own and lends it, or doesn't. Absent: the workspace shares one",
      }),
      fields: z.array(
        z.object({
          name: z.string(),
          label: z.string().nullable(),
          kind: z.enum(["secret", "plain", "certificate"]),
          readable: z.boolean(),
        }),
      ),
    }),
    z.object({ ...Common, kind: z.literal("host"), host: Host, postReads: PostReads.optional() }),
    z.object({ ...Common, kind: z.literal("web") }).openapi({ description: "Any public site" }),
    z.object({
      ...Common,
      kind: z.literal("webhook"),
      webhook: z.string().openapi({ description: "Its name in the app" }),
      methods: z.array(z.string()).openapi({ description: "What outside services may call it with" }),
      unsigned: z.literal(true).optional().openapi({ description: "The platform checks nobody who calls it" }),
      adds: z
        .object({ methods: z.array(z.string()), unsigned: z.boolean() })
        .optional()
        .openapi({ description: "What of that is new, where less was approved before" }),
      check: AppWebhookCheck,
      respond: z.array(z.string()).openapi({ description: "The methods its own code answers" }),
    }),
    z.object({
      ...Common,
      kind: z.literal("listener"),
      listener: z.string().openapi({ description: "Its name in the app" }),
      hosts: z.array(z.string()).openapi({
        description:
          "Outside hosts that the app declares, to which it may hold a connection open. `*`: any public site.",
      }),
    }),
    z.object({
      ...Common,
      kind: z.literal("place"),
      need: z.string().openapi({ description: "Its name in the app" }),
      is: AppPlaceKind,
      label: z.string().openapi({ description: "What the app says it is for" }),
      history: z
        .literal(true)
        .optional()
        .openapi({ description: "Of a channel: it asks for what was said before too" }),
      posts: z
        .literal(true)
        .optional()
        .openapi({ description: "Of a channel: it posts there, and hears the answers to its posts" }),
      reads: z.literal(false).optional().openapi({ description: "Of a channel: it reads nothing else of it" }),
      adds: z
        .array(z.enum(["read", "history", "post"]))
        .optional()
        .openapi({ description: "It was given a channel for this already, and asks for these too" }),
      now: z.string().optional().openapi({ description: "The channel it was given for this already" }),
    }),
    z
      .object({
        ...Common,
        kind: z.literal("view"),
        label: z.string().openapi({ description: "What the app says it is for" }),
      })
      .openapi({
        description: "It asks each person who uses it to let it read what they can see. Each says yes for themselves.",
      }),
    z
      .object({
        ...Common,
        kind: z.literal("agent"),
        need: z.string().openapi({ description: "Its name in the app" }),
        label: z.string().openapi({ description: "What the app says it is for" }),
      })
      .openapi({
        description: "It gives an agent work. Whoever approves it chooses which one, and how far it may go.",
      }),
    z
      .object({
        ...Common,
        kind: z.literal("browser"),
        need: z.string().openapi({ description: "Its name in the app" }),
        label: z.string().openapi({ description: "What the app says it is for" }),
        sites: z.array(z.string()).openapi({ description: "The sites it opens, and no other" }),
        adds: z.array(z.string()).optional().openapi({
          description: "The new ones, where it was approved before. None, where only a certificate is new",
        }),
        certificates: z.array(z.string()).optional().openapi({
          description: "The accounts whose certificate it shows, each key on that computer for as long as it is open",
        }),
        now: z.string().optional().openapi({ description: "The id of the computer the app has already" }),
      })
      .openapi({
        description:
          "It drives a browser on a connected computer. Whoever approves it chooses which one (`…/workspace-app-computers`). It is a full browser, and only the page's own address is held to the sites.",
      }),
    z
      .object({
        ...Common,
        kind: z.literal("person"),
        need: z.string().openapi({ description: "Its name in the app" }),
        label: z.string().openapi({ description: "What the app says it is for" }),
      })
      .openapi({
        description:
          "It asks a person to come to a page of a browser it drives. Whoever approves it chooses whom, and the app learns nothing of who that is.",
      }),
    z.object({
      ...Common,
      kind: z.literal("makes"),
      what: AppMakes,
      label: z.string().openapi({ description: "What the app says it makes them for" }),
    }),
  ])
  .openapi("WorkspaceAppReachPiece");

const Request = z
  .object({
    id: z.uuid(),
    status: z.enum(["pending", "approved", "declined", "superseded", "withdrawn"]).openapi({
      description: "`superseded`: something else is asked now, by `next`. `withdrawn`: nothing is asked any more.",
    }),
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    version: z.number().int().openapi({ description: "The number of the Version it is for" }),
    newer: z.number().int().nullable().openapi({
      description: "The app's newest Version, where that is a later one. The request stays for the one it names.",
    }),
    opens: z.number().int().nullable().openapi({
      description:
        "The live Version, where that is a later one: approving opens it, and `pieces` and `skills` tell of it.",
    }),
    why: z.string().nullable(),
    askedBy: z.object({ userId: z.string().nullable(), agentId: z.string().nullable() }),
    createdAt: z.string(),
    sent: z.boolean().openapi({ description: "Whether it is in the inbox of whoever manages the workspace's apps" }),
    pieces: z.array(Piece),
    skills: z
      .array(z.object({ name: z.string(), description: z.string() }))
      .openapi({ description: "The App skills that come with the tools it asks for" }),
    decides: z.boolean().openapi({ description: "Whether I may decide it" }),
    decider: Named.nullable().openapi({ description: "Who decides, where only one person may" }),
    decidedBy: Named.nullable(),
    decidedAt: z.string().nullable(),
    approved: z.array(z.string()).openapi({ description: "The ids of the pieces that were approved" }),
    next: z.object({ id: z.uuid(), version: z.number().int() }).nullable(),
  })
  .openapi("WorkspaceAppReachRequest");

const Access = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string(), draft: z.boolean() }),
    owner: Named.nullable(),
    decides: z.boolean(),
    decider: Named.nullable(),
    audience: z.array(z.object({ who: Who, level: Level, approvedAt: z.string() })),
    hosts: z.array(z.object({ host: Host, postReads: PostReads, approvedAt: z.string(), used: z.boolean() })).openapi({
      description: "What it may call outside. `*`: any public site. `used`: its live Version calls it.",
    }),
    hostsMissing: z.array(z.object({ host: Host, postReads: PostReads, asked: z.boolean() })).openapi({
      description:
        "What its live Version calls and nobody approves any more, so that such a call is refused. `asked`: its open request asks for it.",
    }),
    accounts: z
      .array(z.object({ account: z.string(), hosts: z.array(z.string()), approvedAt: z.string(), used: z.boolean() }))
      .openapi({ description: "The accounts of outside services it may use. `used`: its live Version uses it." }),
    accountsMissing: z
      .array(z.object({ account: z.string(), hosts: z.array(z.string()), asked: z.boolean() }))
      .openapi({ description: "What its live Version uses and nobody approves any more, as with `hostsMissing`" }),
    webhooks: z
      .array(
        z.object({
          webhook: z.string(),
          methods: z.array(z.string()),
          unsigned: z.boolean(),
          approvedAt: z.string().nullable(),
          used: z.boolean(),
          pausedAt: z.string().nullable().openapi({ description: "Since when it is paused: its calls kept failing" }),
          halted: z.number().int().openapi({ description: "Its calls that wait for a person's decision" }),
        }),
      )
      .openapi({
        description:
          "What outside services may call. `approvedAt` null: taken back, and listed while calls of it wait for a person.",
      }),
    webhooksMissing: z
      .array(z.object({ webhook: z.string(), methods: z.array(z.string()), unsigned: z.boolean(), asked: z.boolean() }))
      .openapi({ description: "What its live Version has and nobody approves any more, as with `hostsMissing`" }),
    listeners: z
      .array(
        z.object({
          listener: z.string(),
          approvedAt: z.string(),
          used: z.boolean(),
          keys: z.number().int().openapi({ description: "How many of its keys the app has started" }),
        }),
      )
      .openapi({ description: "What it may keep running all the time. `used`: its live Version has it." }),
    listenersMissing: z
      .array(z.object({ listener: z.string(), asked: z.boolean() }))
      .openapi({ description: "What its live Version has and nobody approves any more, as with `hostsMissing`" }),
    places: z
      .array(
        z.object({
          need: z.string().openapi({ description: "Its name in the app" }),
          is: AppPlaceKind,
          label: z.string().nullable().openapi({ description: "What the app says it is for" }),
          place: Named.nullable().openapi({ description: "`null`: gone, or a private channel you may not know of" }),
          everywhere: z.boolean().openapi({ description: "Of the Drive: every file shared with everyone" }),
          messages: z.boolean().openapi({ description: "Of a channel: it reads it, and does not only post there" }),
          history: z.boolean().openapi({ description: "Of a channel: what was said before it was approved too" }),
          posts: z.boolean().openapi({ description: "Of a channel: it posts there" }),
          hears: z.boolean().openapi({
            description:
              "Of a channel: its live Version is told of each message, or of the answers where it only posts",
          }),
          private: z.boolean(),
          member: z.boolean().openapi({ description: "You are a member of that channel" }),
          stopped: z.enum(["private", "gone"]).nullable().openapi({
            description: "Why it reads nothing there: the channel turned private since, or the place is gone",
          }),
          approvedAt: z.string(),
          used: z.boolean(),
          again: z.boolean().openapi({ description: "You may let it read there again (`placesOn`)" }),
          reads: Reads,
        }),
      )
      .openapi({ description: "The places of the workspace it was given to read. `used`: its live Version has it." }),
    otherReads: Reads.openapi({ description: "Searches, and whether someone sees something: of no one place" }),
    placesMissing: z
      .array(z.object({ need: z.string(), is: AppPlaceKind, label: z.string(), asked: z.boolean() }))
      .openapi({
        description: "What its live Version reads and nobody gave it, or not all of, as with `hostsMissing`",
      }),
    view: z
      .object({
        label: z.string().nullable(),
        approvedAt: z.string(),
        used: z.boolean(),
        hears: z.boolean().openapi({ description: "Its code is told of each message in those people's channels" }),
        lent: z.number().int().openapi({ description: "How many people let it, whom this says to nobody" }),
      })
      .nullable()
      .openapi({ description: "It may ask people to let it read in their name. `used`: its live Version does." }),
    viewMissing: z
      .object({ label: z.string(), asked: z.boolean() })
      .nullable()
      .openapi({ description: "Its live Version asks for that and nobody approves it any more" }),
    agents: z
      .array(
        AgentWorkShare.extend({
          need: z.string().openapi({ description: "Its name in the app" }),
          label: z.string().nullable().openapi({ description: "What the app says it is for" }),
          agent: z.object({
            id: z.uuid(),
            name: z.string().nullable().openapi({ description: "`null`: a private agent you may not know of" }),
            manages: z.boolean().openapi({ description: "You decide whether it takes the app's work" }),
          }),
          approvedAt: z.string(),
          used: z.boolean(),
        }),
      )
      .openapi({ description: "The agents it may give work to. `used`: its live Version does." }),
    agentsMissing: z.array(z.object({ need: z.string(), label: z.string(), asked: z.boolean() })).openapi({
      description: "What its live Version has of those and nobody approves any more, as with `hostsMissing`",
    }),
    browsers: z
      .array(
        z.object({
          need: z.string().openapi({ description: "Its name in the app" }),
          label: z.string().nullable().openapi({ description: "What the app says it is for" }),
          sites: z.array(z.string()),
          certificates: z.array(z.string()).openapi({ description: "The accounts whose certificate it shows" }),
          computer: AppComputer,
          approvedAt: z.string(),
          openedAt: z.string().nullable().openapi({ description: "When it last opened one" }),
          used: z.boolean(),
        }),
      )
      .openapi({ description: "The browsers it may drive on a connected computer. `used`: its live Version does." }),
    browsersMissing: z
      .array(z.object({ need: z.string(), label: z.string(), sites: z.array(z.string()), asked: z.boolean() }))
      .openapi({
        description: "What its live Version has of those and nobody approves any more, as with `hostsMissing`",
      }),
    people: z
      .array(
        z.object({
          need: z.string().openapi({ description: "Its name in the app" }),
          label: z.string().nullable().openapi({ description: "What the app says it is for" }),
          person: Named,
          approvedAt: z.string(),
          used: z.boolean(),
        }),
      )
      .openapi({
        description: "The people it may ask to come to a page of its browser. `used`: its live Version does.",
      }),
    peopleMissing: z.array(z.object({ need: z.string(), label: z.string(), asked: z.boolean() })).openapi({
      description: "What its live Version has of those and nobody approves any more, as with `hostsMissing`",
    }),
    makes: z
      .array(z.object({ what: AppMakes, label: z.string().nullable(), approvedAt: z.string(), used: z.boolean() }))
      .openapi({ description: "What it may make in the workspace. `used`: its live Version does." }),
    makesMissing: z
      .array(z.object({ what: AppMakes, label: z.string(), asked: z.boolean() }))
      .openapi({ description: "What its live Version makes and nobody approves any more, as with `hostsMissing`" }),
    schedules: z.array(AppScheduleLine).openapi({ description: "When its code runs by itself, which nobody approves" }),
    notifies: z
      .array(Named.extend({ approvedAt: z.string() }))
      .openapi({ description: "The people it isn't open to that it may notify" }),
    tools: z
      .object({ count: z.number().int(), offered: z.number().int() })
      .openapi({ description: "How many of its tools agents could be given, and how many are offered to them" }),
    request: Request.nullable().openapi({ description: "What it asks now" }),
  })
  .openapi("WorkspaceAppAccess");

const requestJson = ({
  askedBy,
  createdAt,
  decidedAt,
  approved,
  pieces,
  ...request
}: ReachRequest): z.infer<typeof Request> => ({
  ...request,
  askedBy: { userId: askedBy.userId, agentId: askedBy.agentId ?? null },
  createdAt: createdAt.toISOString(),
  decidedAt: decidedAt?.toISOString() ?? null,
  approved,
  pieces: pieces.map((piece) =>
    piece.kind === "webhook"
      ? {
          ...piece,
          check: { ...piece.check, made: piece.check.made && { at: piece.check.made.at?.toISOString() ?? null } },
        }
      : piece,
  ),
});
const accessJson = ({
  audience,
  hosts,
  accounts,
  webhooks,
  listeners,
  places,
  browsers,
  people,
  makes,
  notifies,
  agents,
  view,
  request,
  ...access
}: WorkspaceAppAccess): z.infer<typeof Access> => ({
  ...access,
  audience: audience.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  hosts: hosts.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  accounts: accounts.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  webhooks: webhooks.map((one) => ({
    ...one,
    approvedAt: one.approvedAt?.toISOString() ?? null,
    pausedAt: one.pausedAt?.toISOString() ?? null,
  })),
  listeners: listeners.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  places: places.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  notifies: notifies.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  agents: agents.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  browsers: browsers.map((one) => ({
    ...one,
    approvedAt: one.approvedAt.toISOString(),
    openedAt: one.openedAt?.toISOString() ?? null,
  })),
  people: people.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  makes: makes.map((one) => ({ ...one, approvedAt: one.approvedAt.toISOString() })),
  view: view && { ...view, approvedAt: view.approvedAt.toISOString() },
  request: request && requestJson(request),
});

/**
 * Who may use a Workspace app, and what it asks to reach (ADR 0401 §3 to §5): for its owner and whoever holds
 * `manage_apps`. The former asks and takes back, the latter decides too. To anyone else the app isn't there.
 */
export function workspaceAppReachRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const AppParams = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });
  const RequestParams = OrgParams.extend({ request: z.uuid() });
  const reach = { db: deps.db, pubsub: deps.adapters.pubsub };
  const withFiles = () => {
    const { appSandbox, appDatabases, artifacts } = deps.extras ?? {};
    const blobs = artifacts?.blobs;
    if (!blobs || !appSandbox) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    return { ...reach, blobs, appSandbox, appDatabases, rateLimiter: deps.adapters.rateLimiter, log: deps.log };
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/access",
      tags,
      security,
      summary: "Who may use an app, and what it asks to reach",
      request: { params: AppParams },
      responses: { 200: json(Access), ...errors },
    }),
    async (c) =>
      c.json(accessJson(await appAccess(deps.db, { ...c.req.valid("param"), userId: c.get("user").id })), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/access",
      tags,
      security,
      summary: "Change who may use an app and whom it may notify, or take back what it may reach",
      description:
        "What narrows is done at once. What widens is asked, piece by piece, in the app's request (`request`), beside what it asks already: it goes to the inbox of whoever manages the workspace's apps, unless you do. Anyone not named stays as they are. Each change is an audit entry.",
      request: {
        params: AppParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  changes: z
                    .array(z.object({ who: Who, level: Level.nullable().openapi({ description: "`null`: out" }) }))
                    .max(APP_AUDIENCE)
                    .default([]),
                  tools: z.boolean().optional().openapi({
                    description: "Whether it also asks to offer agents the tools they can't be given yet",
                  }),
                  hostsOut: z
                    .array(z.string().max(300))
                    .max(APP_HOSTS + 1)
                    .optional()
                    .openapi({
                      description: "Outside hosts it may call no more, each as `hosts` has it: a call in flight is cut",
                    }),
                  hostsAgain: z.array(z.string().max(300)).max(APP_HOSTS).optional().openapi({
                    description: "Outside hosts to ask for again, each as `hostsMissing` has it",
                  }),
                  accountsOut: z.array(z.string().max(200)).max(APP_ACCOUNTS).optional().openapi({
                    description:
                      "Accounts it may use no more, by name: what is connected is disconnected, and a call in flight is cut",
                  }),
                  accountsAgain: z.array(z.string().max(200)).max(APP_ACCOUNTS).optional().openapi({
                    description: "Accounts to ask for again, each as `accountsMissing` has it",
                  }),
                  webhooksOut: z.array(z.string().max(64)).max(APP_WEBHOOKS).optional().openapi({
                    description:
                      "Webhooks nobody may call any more, by name: their calls that aren't handled wait for a person",
                  }),
                  webhooksAgain: z.array(z.string().max(64)).max(APP_WEBHOOKS).optional().openapi({
                    description: "Webhooks to ask for again, each as `webhooksMissing` has it",
                  }),
                  listenersOut: z.array(z.string().max(64)).max(APP_LISTENERS).optional().openapi({
                    description: "Listeners it may keep running no more, by name: every key of theirs is stopped",
                  }),
                  listenersAgain: z.array(z.string().max(64)).max(APP_LISTENERS).optional().openapi({
                    description: "Listeners to ask for again, each as `listenersMissing` has it",
                  }),
                  placesOut: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "Places it may read no more, by their names in the app: a read in flight is cut",
                  }),
                  placesAgain: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "Places to ask for again, each as `placesMissing` has it",
                  }),
                  agentsOut: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description:
                      "Agents it may give work to no more, by their names in the app: what they work on for it is stopped",
                  }),
                  agentsAgain: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "Agents to ask for again, each as `agentsMissing` has it",
                  }),
                  browsersOut: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "Browsers it may drive no more, by their names in the app: one that is open closes",
                  }),
                  browsersAgain: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "Browsers to ask for again, each as `browsersMissing` has it",
                  }),
                  peopleOut: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description:
                      "People it may ask to come no more, by their names in the app: a page that waits for one closes",
                  }),
                  peopleAgain: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description: "People to ask for again, each as `peopleMissing` has it",
                  }),
                  viewOut: z.boolean().optional().openapi({
                    description: "It may ask people to let it read in their name no more: whoever let it, doesn't now",
                  }),
                  viewAgain: z.boolean().optional().openapi({ description: "Ask for that again (`viewMissing`)" }),
                  makesOut: z.array(AppMakes).max(3).optional().openapi({
                    description: "What it may make in the workspace no more. What it made stays.",
                  }),
                  makesAgain: z.array(AppMakes).max(3).optional().openapi({
                    description: "What to ask for again, each as `makesMissing` has it",
                  }),
                  placesOn: z.array(z.string().max(200)).max(APP_PLACES).optional().openapi({
                    description:
                      "Channels that turned private to let it read again: for a member of each who holds `manage_apps`",
                  }),
                  notify: z
                    .array(z.object({ person: z.string().max(200), on: z.boolean() }))
                    .max(APP_AUDIENCE)
                    .optional()
                    .openapi({ description: "People it isn't open to that it may notify, or no more (`on: false`)" }),
                  why: z.string().max(APP_REACH_WHY_CHARS).optional(),
                })
                .openapi("WorkspaceAppAccessChange"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Access), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(accessJson(await changeAppAccess(reach, asking, c.req.valid("json"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-requests/{request}",
      tags,
      security,
      summary: "What an app asks to reach",
      request: { params: RequestParams },
      responses: { 200: json(Request), ...errors },
    }),
    async (c) =>
      c.json(requestJson(await reachRequest(deps.db, { ...c.req.valid("param"), userId: c.get("user").id })), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-requests/{request}/skills/{name}",
      tags,
      security,
      summary: "An App skill that comes with the tools a request asks for",
      request: { params: RequestParams.extend({ name: z.string().max(200) }) },
      responses: {
        200: json(
          z
            .object({ name: z.string(), description: z.string(), text: z.string() })
            .openapi("WorkspaceAppSkill", { description: "What it tells agents, as Markdown" }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { name, ...asked } = c.req.valid("param");
      return c.json(await requestedSkill(withFiles(), { ...asked, userId: c.get("user").id }, name), 200);
    },
  );

  for (const [act, summary, run] of [
    ["send", "Send a request to the inbox of whoever manages the workspace's apps", sendReachRequest],
    ["withdraw", "Take back what an app asks", withdrawReachRequest],
  ] as const)
    app.openapi(
      createRoute({
        method: "post",
        path: `/organizations/{orgId}/workspace-app-requests/{request}/${act}`,
        tags,
        security,
        summary,
        request: { params: RequestParams },
        responses: { 200: json(Request), ...errors },
      }),
      async (c) => c.json(requestJson(await run(reach, { ...c.req.valid("param"), userId: c.get("user").id })), 200),
    );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-app-requests/{request}/decide",
      tags,
      security,
      summary: "Decide what an app asks to reach",
      description:
        'For whoever holds `manage_apps`. Each piece named is approved and every other declined: none named is "Not now". 409 `workspace_app.request_closed` when someone decided it first, or something else is asked now. Each piece is an audit entry.',
      request: {
        params: RequestParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  approve: z
                    .array(
                      z.object({
                        id: z.string().max(400),
                        approval: AppToolApproval.optional().openapi({
                          description: "Of a tool: whether an agent's call asks. Left out: as the row says.",
                        }),
                        place: z
                          .object({
                            channel: z.uuid().optional(),
                            folder: z
                              .union([z.uuid(), z.literal("everyone")])
                              .optional()
                              .openapi({
                                description: "A folder of the Drive, or every file shared with everyone",
                              }),
                            history: z.boolean().optional().openapi({
                              description: "Of a channel: what was said before too. Left out: from now on.",
                            }),
                          })
                          .optional()
                          .openapi({ description: "Of a place that is a channel or a folder: which one" }),
                        agent: z
                          .object({
                            id: z.uuid(),
                            level: AgentWorkLevel.optional().openapi({ description: "Left out: `look`" }),
                          })
                          .optional()
                          .openapi({ description: "Of an agent it gives work to: which one, and how far it may go" }),
                        computer: z.uuid().optional().openapi({
                          description: "Of a browser: which computer it runs on. Left out: the one the app has.",
                        }),
                        person: z.string().max(200).optional().openapi({
                          description: "Of a person it may ask to come to a page: whom, a member of the workspace",
                        }),
                        knowsPrivate: z.boolean().optional().openapi({
                          description:
                            "Of whom it opens to, where `privately` is there: you know that they may come to see those channels. Of a place that is a private channel: you know that it is, and that whoever uses the app may come to see what it shows from there",
                        }),
                      }),
                    )
                    .max(1000),
                })
                .openapi("WorkspaceAppReachDecision"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Request), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(requestJson(await decideReachRequest(withFiles(), asking, c.req.valid("json").approve)), 200);
    },
  );

  return app;
}
