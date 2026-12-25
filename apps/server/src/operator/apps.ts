import { APP_KILL_REASONS } from "@agenteschat/adapters";
import {
  APP_EXECUTION_STATES,
  APP_FAILURE_CAUSES,
  APP_HALTED_WHY,
  APP_LISTENER_ENDS,
  APP_LISTENER_STATES,
  APP_PAUSE_REASONS,
  APP_REFUSAL_CODES,
  APP_REFUSAL_LIMITS,
  APP_WAYS,
  getOperatorApp,
  listOperatorApps,
  OPERATOR_APP_DAYS,
  OPERATOR_APP_DAYS_MAX,
  OPERATOR_APP_REACH,
  OPERATOR_APP_STATES,
  OPERATOR_SOCKET_CLOSINGS,
  OPERATOR_WEBHOOK_CALL_STATES,
  OPERATOR_WEBHOOK_CALL_WHY,
  type OperatorApp,
  operatorAppExecutions,
  operatorAppWebhookCalls,
  operatorOrgSockets,
  operatorSockets,
  setAppHold,
} from "@agenteschat/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../http/errors";
import { body, iso, json, OrgParams } from "../routes/app/context";
import type { OperatorDeps } from "./app";
import { Next, paging } from "./lookups";
import { Count, Time } from "./runs";
import { StandingNotice } from "./standing";

const tags = ["Operator"];
const errors = {
  400: errorResponse("Invalid request"),
  401: errorResponse("Missing or wrong token"),
  404: errorResponse("Not found"),
};

const State = z.enum(OPERATOR_APP_STATES);
const AppParams = OrgParams.extend({ appId: z.uuid().openapi({ param: { name: "appId", in: "path" } }) });

/** Each word of a list that was counted at least once, the most first. */
const counts = <const W extends readonly [string, ...string[]]>(words: W, description: string) =>
  z.array(z.object({ word: z.enum([...words, "other"]), count: Count })).openapi({
    description: `${description} The most first, the ones that are zero left out. \`other\`: of a word this version doesn't know.`,
  });

const Hold = z
  .object({
    heldAt: Time,
    reason: z.string().nullable().openapi({ description: "The operator's own: never shown to the workspace." }),
    notice: StandingNotice,
  })
  .nullable();

const App = z
  .object({
    id: z.uuid(),
    createdAt: Time,
    state: State.openapi({
      description: "`live`; `paused`: it does nothing by itself, for one of `reasons`; `archived`: people put it away.",
    }),
    reasons: z.array(z.enum(APP_PAUSE_REASONS)).openapi({
      description:
        "Everything that pauses it now, first what its page says. `app_hold`: this API holds it. `deleting`, `workspace_hold`: its workspace. `database`: its database failed the standing check. `files`: the storage lost what it runs on. `outdated`: built for a protocol this server doesn't speak any more. `killed`: its code kept being ended at a limit. `computing`: the workspace's apps used the day's computing. `owner_left`, `owner_away`: a Draft whose owner is gone, or can't sign in. `person`: somebody paused it.",
    }),
    hold: Hold.openapi({ description: "Null: this API doesn't hold it." }),
    draft: z.boolean().openapi({ description: "Nobody but its owner may use it." }),
    ownerUserId: z.string().nullable().openapi({ description: "Null: its owner is gone and nobody took it on yet." }),
    liveVersion: z.number().int().nullable().openapi({ description: "Its live Version's number; null: it has none." }),
    versions: Count.openapi({ description: "How many Versions it had: they are numbered from 1." }),
    bytes: z
      .object({
        database: Count.openapi({ description: "As it was last read, within the hour." }),
        files: Count.openapi({ description: "The files it keeps, on this server's storage and the workspace's own." }),
        source: Count.openapi({ description: "Its Versions' source and what they were built to." }),
      })
      .openapi({ description: "Bytes it keeps." }),
  })
  .openapi("OperatorWorkspaceApp");

const AppPage = z.object({ apps: z.array(App), next: Next }).openapi("OperatorWorkspaceAppPage");

const Failure = z.enum(APP_FAILURE_CAUSES).nullable();
const failures =
  "The kind of failure, in the server's words and never the code's. `threw`: the code did; `refused`: it said no; `ended`: its process ended under it. Null: it failed at nothing.";

const Execution = z
  .object({
    id: z.uuid(),
    createdAt: Time,
    state: z.enum(APP_EXECUTION_STATES).nullable(),
    haltedAt: Time.nullable().openapi({ description: "Since when it waits for a person." }),
    endedAt: Time.nullable(),
    version: z.number().int().openapi({ description: "The number of the Version it is on." }),
    webhookCallId: z.uuid().nullable().openapi({ description: "The call to one of its webhooks that started it." }),
    halt: z
      .object({ why: z.enum(APP_HALTED_WHY).nullable(), error: Failure.openapi({ description: failures }) })
      .nullable()
      .openapi({ description: "Why it stands still, or last did." }),
    failedSteps: z.array(z.object({ seq: Count, error: Failure })).openapi({
      description: "Its Steps that failed, the first 20: `seq` is what the reveal door reads one's error by.",
    }),
    logLines: Count.openapi({
      description: "The lines it logged that are kept, which the reveal door numbers from 0.",
    }),
  })
  .openapi("OperatorWorkspaceAppExecution");
const ExecutionPage = z
  .object({ executions: z.array(Execution), next: Next })
  .openapi("OperatorWorkspaceAppExecutionPage");

const WebhookCall = z
  .object({
    id: z.uuid(),
    receivedAt: Time,
    endedAt: Time.nullable(),
    state: z.enum(OPERATOR_WEBHOOK_CALL_STATES).nullable(),
    why: z
      .enum([...OPERATOR_WEBHOOK_CALL_WHY, "other"])
      .nullable()
      .openapi({ description: "Of a refused or a Halted one: why." }),
    error: Failure.openapi({ description: failures }),
    status: z.number().int().openapi({ description: "What the service was answered." }),
    times: Count.openapi({
      description: "How many calls this stands for: those refused in a minute for one reason are one.",
    }),
    bodyBytes: Count.openapi({ description: "How large its body was." }),
  })
  .openapi("OperatorWorkspaceAppWebhookCall");
const WebhookCallPage = z
  .object({ calls: z.array(WebhookCall), next: Next })
  .openapi("OperatorWorkspaceAppWebhookCallPage");

const AppDetail = App.extend({
  tools: Count.openapi({ description: "The tools its live Version has, or its newest where none is live." }),
  skills: Count.openapi({ description: "The App skills of the same Version." }),
  audience: Count.openapi({ description: "How many people may use it, its owner among them." }),
  reach: counts(
    OPERATOR_APP_REACH,
    "What people approved it for. `audience`: people, roles and agents it is open to, everyone counting as one; `notify`: people it may notify beyond them; `tool`: tools of its agents may be given; `account`: accounts it signs in to services with; `host`: outside addresses; `web`: any public address; `place`: channels and folders it reads; `view`: that it may ask people to let it read in their names; `webhook`: addresses outside services call it at; `listener`: code that keeps running; `agent`: agents it gives work to.",
  ),
  executions: z.object({
    states: counts(APP_EXECUTION_STATES, "Its Durable executions still kept, by state."),
    halts: z
      .array(z.object({ why: z.enum(APP_HALTED_WHY), error: Failure, count: Count }))
      .openapi({ description: `The Halted ones: why each stands still, and \`error\`. ${failures}` }),
  }),
  webhookCalls: z.object({
    states: counts(
      OPERATOR_WEBHOOK_CALL_STATES,
      "The calls its App webhooks got, still on record, by what became of them.",
    ),
    reasons: counts(OPERATOR_WEBHOOK_CALL_WHY, "Of the refused and the Halted ones: why."),
  }),
  listeners: z.object({
    states: counts(
      APP_LISTENER_STATES,
      "The keys of its Listeners, by state; of the stopped ones as many as its own list shows.",
    ),
    endings: counts(APP_LISTENER_ENDS, "How the copies on record of them ended."),
  }),
  used: z
    .object({
      days: Count,
      computingSeconds: z.number().openapi({ description: "Of processor time, its builds' among them." }),
      memoryBytes: Count.openapi({ description: "The most that one process of it held at once; 0: none ran." }),
      starts: Count.openapi({ description: "Of a process of its code." }),
      builds: Count,
      executions: Count.openapi({ description: "Durable executions started." }),
      assignments: Count.openapi({ description: "Work it gave agents." }),
      visits: Count.openapi({ description: "Browsers it opened on a connected computer." }),
      browserSeconds: Count.openapi({ description: "How long they were open, in all." }),
      outsideCalls: Count.openapi({ description: "Requests and sockets of its code to outside services." }),
      calls: counts(APP_WAYS, "Runs of its code, by what asked for each."),
      kills: counts(APP_KILL_REASONS, "Processes of it that were ended at a limit, by which."),
      refusals: z
        .array(
          z.object({
            word: z.enum(APP_REFUSAL_CODES),
            limit: z.enum(APP_REFUSAL_LIMITS).nullable(),
            count: Count,
          }),
        )
        .openapi({ description: "What it was refused, by why; `limit`: which one, where the word has several." }),
    })
    .openapi({ description: "What it used in the last `days` UTC days, today among them." }),
}).openapi("OperatorWorkspaceAppDetail");

const Sockets = z
  .object({
    open: Count.openapi({ description: "Open now." }),
    ending: Count.openapi({ description: "Closed at one end, with messages still on their way to the other." }),
    heldBytes: Count.openapi({ description: "Of messages waiting for an end that is slower than the other." }),
    closed: counts(
      OPERATOR_SOCKET_CLOSINGS,
      "How those that closed since this process started did: the server's reason, or whose it was.",
    ),
  })
  .openapi("OperatorAppSockets");
const AllSockets = Sockets.extend({
  orgs: z.array(Sockets.extend({ orgId: z.uuid() })).openapi({ description: "The workspaces with any." }),
}).openapi("OperatorAllAppSockets");

const AppHold = z
  .object({
    held: z.boolean(),
    heldAt: Time.nullable(),
    reason: z.string().nullable(),
    notice: StandingNotice.nullable().openapi({
      description: "What it stands at: `shown` once people were told, though it was asked to be `silent` since.",
    }),
  })
  .openapi("OperatorAppHold");

const appJson = ({ createdAt, hold, ...app }: OperatorApp) => ({
  ...app,
  createdAt: createdAt.toISOString(),
  hold: hold && { ...hold, heldAt: hold.heldAt.toISOString() },
});

/** What apps do, in facts alone, and the App hold (ADR 0414 §9, §10). */
export function registerOperatorApps(
  api: OpenAPIHono,
  { db, pubsub, standingSandbox, appSockets = null }: OperatorDeps,
) {
  api.openapi(
    createRoute({
      method: "get",
      path: "/orgs/{orgId}/workspace-apps",
      tags,
      summary: "The apps a workspace made (Workspace apps), newest first",
      description:
        "Each app's state, why it is paused and what it keeps, the Archived ones too. Never its name, its description or anything its code wrote.",
      request: { params: OrgParams, query: z.object({ state: State.optional(), ...paging }) },
      responses: { 200: json(AppPage), ...errors },
    }),
    async (c) => {
      const page = await listOperatorApps(db, c.req.valid("param").orgId, c.req.valid("query"));
      if (!page) return apiError(c, 404, "not_found", "No workspace with this id");
      return c.json({ apps: page.apps.map(appJson), next: page.next }, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/orgs/{orgId}/workspace-apps/{appId}",
      tags,
      summary: "One Workspace app: what it may reach, what its work came to and what it used",
      description:
        "Counts beside words of this server's own lists. Never a name, a host, a table, a tool, a Step, a Listener's key or a line its code logged: what a person needs of those to answer a fault or a report goes through the reveal door.",
      request: {
        params: AppParams,
        query: z.object({
          days: z.coerce.number().int().min(1).max(OPERATOR_APP_DAYS_MAX).default(OPERATOR_APP_DAYS).openapi({
            description: "How many UTC days `used` counts, today among them.",
          }),
        }),
      },
      responses: { 200: json(AppDetail), ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const app = await getOperatorApp(db, orgId, appId, c.req.valid("query"));
      if (!app) return apiError(c, 404, "not_found", "No app with this id in this workspace");
      return c.json({ ...app, ...appJson(app) }, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/orgs/{orgId}/workspace-apps/{appId}/hold",
      tags,
      summary: "Hold one Workspace app, or let it go",
      description:
        "Held, nothing of the app runs and nothing of it shows, people's reads included: its code and its sockets end at once wherever they run, its page says only that agentes.chat paused it, its webhooks answer 404, and agents have none of its tools or skills. Nobody in the workspace can let it go. Its owner and whoever manages the workspace's apps can still download its tables and files, and delete it. With the notice `shown` they are told and the audit log says it; `silent` leaves no entry. What was told once stays told: a `shown` hold isn't made `silent`. Let go, everything of it goes on as after a pause. Asked again, it finishes what was left undone and tells nobody twice.",
      request: {
        params: AppParams,
        body: body(
          z.object({
            held: z.boolean(),
            reason: z.string().trim().min(1).max(64).optional().openapi({
              description: "The operator's own: read here, never shown to the workspace.",
            }),
            notice: StandingNotice.default("shown"),
          }),
        ),
      },
      responses: { 200: json(AppHold), ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const { reason = null, ...change } = c.req.valid("json");
      const hold = await setAppHold({ db, pubsub, appSandbox: standingSandbox }, orgId, appId, { ...change, reason });
      if (!hold) return apiError(c, 404, "not_found", "No app with this id in this workspace");
      return c.json({ ...hold, held: hold.heldAt !== null, heldAt: iso(hold.heldAt) }, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/orgs/{orgId}/workspace-apps/{appId}/executions",
      tags,
      summary: "One Workspace app's Durable executions, newest first",
      description:
        "Where each stands, and which of its records failed, by number. Never its function's or a Step's name, what it was given or what it logged: a Halted one is the proof (`executionId`) by which the reveal door reads those of its words that a fault needs.",
      request: {
        params: AppParams,
        query: z.object({ state: z.enum(APP_EXECUTION_STATES).optional(), ...paging }),
      },
      responses: { 200: json(ExecutionPage), ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const page = await operatorAppExecutions(db, orgId, appId, c.req.valid("query"));
      if (!page) return apiError(c, 404, "not_found", "No app with this id in this workspace");
      const executions = page.executions.map(({ createdAt, haltedAt, endedAt, ...one }) => ({
        ...one,
        ...{ createdAt: createdAt.toISOString(), haltedAt: iso(haltedAt), endedAt: iso(endedAt) },
      }));
      return c.json({ executions, next: page.next }, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/orgs/{orgId}/workspace-apps/{appId}/webhook-calls",
      tags,
      summary: "The calls one Workspace app's webhooks got, still on record, newest first",
      description: "What became of each. Never which webhook, its address, or anything a call brought.",
      request: {
        params: AppParams,
        query: z.object({ state: z.enum(OPERATOR_WEBHOOK_CALL_STATES).optional(), ...paging }),
      },
      responses: { 200: json(WebhookCallPage), ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const page = await operatorAppWebhookCalls(db, orgId, appId, c.req.valid("query"));
      if (!page) return apiError(c, 404, "not_found", "No app with this id in this workspace");
      const calls = page.calls.map(({ receivedAt, endedAt, ...one }) => ({
        ...one,
        ...{ receivedAt: receivedAt.toISOString(), endedAt: iso(endedAt) },
      }));
      return c.json({ calls, next: page.next }, 200);
    },
  );

  const ofThisProcess =
    "Counted by the server process that answers since it started, never written down: with several, each answers for its own. All zero where Workspace apps are off. Never a host.";
  api.openapi(
    createRoute({
      method: "get",
      path: "/workspace-app-sockets",
      tags,
      summary: "The sockets Workspace apps hold open to outside services through this process",
      description: ofThisProcess,
      responses: { 200: json(AllSockets), 401: errors[401] },
    }),
    (c) => c.json(operatorSockets(appSockets), 200),
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/orgs/{orgId}/workspace-app-sockets",
      tags,
      summary: "The sockets one workspace's apps hold open to outside services through this process",
      description: ofThisProcess,
      request: { params: OrgParams },
      responses: { 200: json(Sockets), ...errors },
    }),
    async (c) => {
      const sockets = await operatorOrgSockets(db, appSockets, c.req.valid("param").orgId);
      if (!sockets) return apiError(c, 404, "not_found", "No workspace with this id");
      return c.json(sockets, 200);
    },
  );
}
