import {
  APP_EXECUTION_STATES,
  APP_FAILURE_CAUSES,
  APP_FIRING_OUTCOMES,
  APP_HALTED_WHY,
  APP_LISTENER_ENDS,
  APP_LISTENER_STATES,
  appActivity,
  appExecution,
  appExecutionStep,
  appExecutionSteps,
  appExecutions,
  inSourceOf,
  joinAppAudience,
  NotFoundError,
  TEST_NOT_REACHED,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

/** What something failed with, as the page of an execution, a Step or a webhook's call says it. */
export const AppFailure = z
  .object({
    cause: z.enum(APP_FAILURE_CAUSES).openapi({ description: "In the platform's words" }),
    error: z
      .object({
        code: z.string(),
        what: z.string().optional(),
        reason: z.string().optional(),
        appCode: z.string().optional(),
        message: z.string().optional(),
      })
      .nullable()
      .openapi({
        description:
          "What the app's code said of it. `null` for whoever manages the workspace's apps and isn't in this one's audience.",
      }),
  })
  .openapi("WorkspaceAppFailure");

export const App = z.object({ id: z.uuid(), handle: z.string(), name: z.string() });
export const ReadsAll = z.boolean().openapi({
  description:
    "`false`: I manage the workspace's apps and am not in the app's audience, so whatever its code wrote is left out: titles, inputs, results, log lines and errors.",
});
const State = z.enum(APP_EXECUTION_STATES);
const Why = z.enum(APP_HALTED_WHY);
const Title = z.string().nullable().openapi({ description: "What the app's code calls it" });

const Line = {
  id: z.uuid(),
  function: z.string().openapi({ description: "Its Durable function" }),
  title: Title,
  state: State,
  version: z.number().int().openapi({ description: "The Version it is on" }),
  halted: z
    .object({ why: Why, step: z.string().nullable().openapi({ description: "The Step it Halted on" }) })
    .nullable(),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
};

/** When a schedule of an app's fires. */
export const AppTiming = z
  .union([
    z.object({ cron: z.string().openapi({ description: "Five fields" }), timezone: z.string() }),
    z.object({ every: z.number().openapi({ description: "Milliseconds, counted from the epoch" }) }),
  ])
  .openapi("WorkspaceAppTiming");
export const AppScheduleLine = z.object({
  schedule: z.string().openapi({ description: "Its name in the app" }),
  timing: AppTiming.nullable().openapi({ description: "`null`: the live Version has none of the name" }),
  nextAt: z.date().nullable().openapi({ description: "Its next slot. `null`: it is off, or not in the live Version" }),
  missed: z.number().int().openapi({
    description: "Slots nothing fired for yet. They become one firing once it goes on.",
  }),
  offAt: z.date().nullable().openapi({ description: "A person switched it off then" }),
  pausedAt: z.date().nullable().openapi({ description: "Since when it is paused: its firings kept failing" }),
  last: z
    .object({ slot: z.date(), outcome: z.enum(APP_FIRING_OUTCOMES) })
    .nullable()
    .openapi({ description: "Its last firing" }),
});

const ListenerEnd = z.enum(APP_LISTENER_ENDS);
const ListenerHalt = z.enum(["endings", "memory", "computing"]);
/** One key of a Listener of an app's. */
export const AppListenerLine = z.object({
  id: z.uuid(),
  listener: z.string().openapi({ description: "Its name in the app" }),
  key: z.string().nullable().openapi({ description: "`null`: it runs once, and has none" }),
  state: z.enum(APP_LISTENER_STATES).openapi({
    description: "`waiting`: it ended, and starts again at `nextAt`. `paused`: with the app.",
  }),
  since: z.date(),
  nextAt: z.date().nullable(),
  stoppedBy: z.enum(["person", "app", "approval"]).nullable().openapi({
    description: "Of one that is stopped. `approval`: nobody lets it keep running any more.",
  }),
  stopReason: z.string().nullable().openapi({
    description: "Why the app's code stopped it, as it says. `null` too where `readsAll` is false.",
  }),
  haltedFor: ListenerHalt.nullable().openapi({
    description: "Of one that is Halted: it kept ending, or the app's code kept being ended at a limit",
  }),
  restarts: z
    .number()
    .int()
    .openapi({ description: "How many times it ended in the last 24 hours with nobody stopping it" }),
  last: z.object({ at: z.date(), reason: ListenerEnd }).nullable().openapi({ description: "How it last ended" }),
  status: z.string().nullable().openapi({
    description: "What it says it is doing. `null` too where `readsAll` is false.",
  }),
});

const Activity = z
  .object({
    app: App,
    readsAll: ReadsAll,
    counts: z.record(State, z.number().int()).openapi({
      description: "Executions by state. One past 10,000 stands for all there are.",
    }),
    needs: z
      .object({
        rows: z.array(
          z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("executions"),
              function: z.string(),
              why: Why,
              step: z.string().nullable(),
              count: z.number().int(),
              since: z.date(),
              only: z.uuid().nullable().openapi({ description: "The one execution it is, where it is one" }),
            }),
            z.object({
              kind: z.literal("webhook"),
              webhook: z.string(),
              halted: z.number().int(),
              pausedAt: z.date().nullable(),
              since: z.date(),
            }),
            z.object({ kind: z.literal("schedule"), schedule: z.string(), since: z.date() }),
            z.object({
              kind: z.literal("messages").openapi({ description: "The messages it hears, paused: it kept failing" }),
              since: z.date(),
              skipped: z.number().int().openapi({ description: "Messages its code was never told of" }),
              failure: AppFailure.nullable(),
            }),
            z.object({
              kind: z.literal("account").openapi({ description: "What became of an account, and the app never took" }),
              account: z.string(),
              count: z.number().int(),
              since: z.date(),
              failure: AppFailure.nullable(),
            }),
            z.object({
              kind: z
                .literal("taken_back")
                .openapi({ description: "A place taken back: its code failed as it was told, so it may keep copies" }),
              need: z.string().nullable().openapi({
                description: "Its name in the app. `null`: what somebody let it read in their name",
              }),
              since: z.date(),
              failure: AppFailure.nullable(),
            }),
            z.object({
              kind: z.literal("listener"),
              listener: z.string().nullable().openapi({ description: "`null`: all of them, which Halted together" }),
              why: ListenerHalt,
              count: z.number().int().openapi({ description: "How many of its keys" }),
              since: z.date(),
              first: z.uuid().openapi({ description: "The key that has waited longest" }),
            }),
          ]),
        ),
        count: z.number().int().openapi({ description: "All there are, where `rows` leaves some out" }),
      })
      .openapi({ description: "What waits for a person to decide, the one that has waited longest first" }),
    away: z
      .object({ computer: z.string(), count: z.number().int(), since: z.date() })
      .nullable()
      .openapi({ description: "So many executions wait for the computer of its browsers, which is off" }),
    newest: z.array(z.object(Line)),
    webhooks: z.array(
      z.object({
        webhook: z.string(),
        approvedAt: z.date().nullable().openapi({ description: "`null`: taken back" }),
        pausedAt: z.date().nullable(),
        lastCallAt: z.date().nullable(),
      }),
    ),
    schedules: z.array(AppScheduleLine),
    listeners: z.array(AppListenerLine),
  })
  .openapi("WorkspaceAppActivity");

const List = z
  .object({
    executions: z.array(z.object({ ...Line, app: App })),
    next: z.string().nullable().openapi({
      description:
        "The `before` of the page after this one. A search may answer none and still have more to look through.",
    }),
    readsAll: ReadsAll,
    together: z
      .object({
        count: z.number().int().openapi({ description: "All there are, however many are listed" }),
        cancel: z.boolean(),
        retry: z.object({
          same: z.boolean().openapi({ description: "Some can go on with the Version they are on" }),
          current: z.number().int().nullable().openapi({
            description: "The live Version's number, where some are on another and can go on with it",
          }),
        }),
      })
      .nullable()
      .openapi({ description: "Asked for by what they Halted on: what may be decided on all of them at once" }),
  })
  .openapi("WorkspaceAppExecutions");

const Text = z
  .object({ text: z.string(), cut: z.boolean().openapi({ description: "There is more of it than is given here" }) })
  .nullable();
const Log = z
  .object({
    lines: z.array(z.object({ level: z.string(), text: z.string(), at: z.string() })),
    cut: z.boolean().openapi({ description: "It said more than is kept or given here" }),
  })
  .nullable();
const Other = z.object({ id: z.uuid(), function: z.string(), title: Title }).nullable();
const Version = z.number().int().nullable();

/** What an app did in a browser. */
export const Visits = z.array(
  z.object({
    at: z.string(),
    ms: z.number().int(),
    verb: z.string(),
    target: z.string().nullable().openapi({ description: "The element, as the app names it" }),
    error: z.string().nullable().openapi({ description: "Why it failed: one of the platform's codes" }),
  }),
);

/** What a test would have given people, as they would have had it. */
export const AppNotReached = z
  .object({
    what: z.enum(TEST_NOT_REACHED).openapi({
      description:
        "`notice_resolve`: a notice taken back. `hand_off`: a page of its browser, left to a person. `make…`: a file, a wiki page or a task, by `kind`",
    }),
    at: z.date(),
    kind: z.enum(["files", "pages", "tasks"]).nullable(),
    place: z.string().nullable().openapi({ description: "The place it was for, in the app's own words" }),
    to: z.enum(["audience", "use", "edit"]).nullable().openapi({
      description: "Whom it was for by what they may do with the app: everyone in its audience, or those of a level",
    }),
    people: z.array(z.string()).openapi({
      description: "By name: whom it tells, who has the task, whom it is shared with",
    }),
    said: z
      .object({
        title: z.string(),
        text: z.string(),
        link: z.string().openapi({ description: "A path of the app's page" }),
        waits: z.boolean(),
        files: z.array(z.object({ name: z.string(), size: z.number().nullable() })),
        folder: z.string(),
        labels: z.array(z.string()),
        due: z.string(),
        priority: z.string(),
        status: z.string(),
      })
      .partial()
      .nullable()
      .openapi({ description: "What the app's code wrote. `null` where `readsAll` is false." }),
  })
  .openapi("WorkspaceAppNotReached");

const Execution = z
  .object({
    ...Line,
    app: App,
    readsAll: ReadsAll,
    isTest: z.boolean().openapi({
      description: "Of the test of its Version, on data of its own. Then nothing is decided on it here.",
    }),
    notReached: z.array(AppNotReached).openapi({ description: "In a test, what people would have got of it" }),
    link: z.string().nullable().openapi({ description: "Where the app's own page shows it" }),
    halted: z
      .object({
        why: Why,
        step: z.string().nullable(),
        stepId: z.string().nullable(),
        at: z.date().nullable(),
        failure: AppFailure.nullable(),
      })
      .nullable(),
    startedBy: z.object({
      via: z.string(),
      person: z.string().nullable(),
      agent: z.string().nullable(),
      webhook: z.string().nullable(),
      schedule: z.string().nullable(),
      execution: Other.openapi({ description: "The one a Step of which started it" }),
    }),
    movesTo: Version.openapi({ description: "The Version it goes on with from its next pass" }),
    startsAt: z.date(),
    beganAt: z.date().nullable(),
    detailed: z.boolean().openapi({
      description: "`false`: it ended over 30 days ago, and its input, result, Steps and log are gone",
    }),
    input: Text,
    result: Text,
    log: Log.openapi({ description: "What its body logged. A Step's own is on the Step." }),
    steps: z.object({
      count: z.number().int(),
      notDone: z.number().int().openapi({ description: "Those that aren't plainly done" }),
    }),
    browsers: z
      .array(
        z.object({
          id: z.uuid(),
          computer: z.string(),
          openedAt: z.date(),
          held: z.enum(["waiting", "person", "agent"]).nullable().openapi({
            description: "Who has it in place of the app's code. `waiting`: somebody was asked, and nobody came yet",
          }),
          waitsFor: z.enum(["person", "agent"]).nullable().openapi({ description: "Whom, while it is `waiting`" }),
          heldBy: z.string().nullable().openapi({ description: "The name of who has it, where you may know it" }),
          heldAt: z.date().nullable(),
        }),
      )
      .openapi({ description: "The browsers it has open" }),
    watch: z.boolean().openapi({ description: "You may see what those browsers show (`…/visits/{visit}/look`)" }),
    acts: z
      .object({
        cancel: z.boolean(),
        retry: z.object({ same: Version, current: Version, before: Version }),
      })
      .openapi({ description: "What can be decided on it now. `retry`: the Versions it can go on with" }),
  })
  .openapi("WorkspaceAppExecution");

const StepLine = {
  id: z.uuid(),
  kind: z.enum(["do", "sleep", "wait", "cleanup"]),
  name: z
    .string()
    .nullable()
    .openapi({ description: "`null`: a wait for another execution to end, an agent's answer, or a person" }),
  nth: z.number().int().openapi({ description: "How many of its name came before it" }),
  state: z.enum(["running", "queued", "again", "browser", "sleeping", "waiting", "done", "failed", "left"]).openapi({
    description:
      "`again`: it failed and is tried again from `dueAt` on. `browser`: it waits for a computer that is off, or for a free browser there. `left`: the execution ended without it.",
  }),
  forAgent: z.boolean().openapi({ description: "It waits for an agent's answer" }),
  forPerson: z.boolean().openapi({ description: "It waits for a person to come to a page of its browser" }),
  aside: z.boolean().openapi({ description: "A retry took back what brought the execution to it" }),
  tries: z.number().int(),
  dueAt: z.date().nullable(),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
};
const Steps = z
  .object({ steps: z.array(z.object(StepLine)), next: z.string().nullable() })
  .openapi("WorkspaceAppExecutionSteps");
const Step = z
  .object({
    ...StepLine,
    readsAll: ReadsAll,
    failure: AppFailure.nullable(),
    result: Text,
    options: z
      .object({
        retries: z.object({
          limit: z.number().int(),
          delayMs: z.number(),
          backoff: z.enum(["constant", "linear", "exponential"]),
        }),
        timeoutMs: z.number(),
      })
      .nullable(),
    waitsFor: Other.openapi({ description: "The execution whose end it waits for" }),
    work: z
      .array(
        z.object({
          id: z.uuid(),
          need: z.string().openapi({ description: "What the app calls the agent" }),
          agent: z.string().nullable().openapi({ description: "`null`: gone, or a private one you may not know of" }),
          state: z
            .enum(["waiting", "running", "answered", "failed", "stopped", "out_of_budget", "unavailable"])
            .openapi({ description: "`waiting`: in line, for the agent works on others of the app's first" }),
          why: z
            .enum([
              ...(["answer_does_not_fit", "no_answer", "run_failed", "confidential", "visit_expired"] as const),
              ...(["person", "timed_out", "cancelled", "ended", "archived"] as const),
            ])
            .nullable()
            .openapi({ description: "Why it `failed`, or who or what stopped it" }),
          task: z.uuid().nullable().openapi({ description: "The agent's task (its run), where you may see it" }),
        }),
      )
      .openapi({ description: "The work it gave agents, or the one whose answer it waits for" }),
    calls: z
      .array(
        z.object({
          at: z.string(),
          ended: z.string().nullable().openapi({ description: "`null`: cut off, by no fault of its own" }),
          failure: AppFailure.nullable(),
          counted: z.boolean().openapi({ description: "Whether it is one of its retries" }),
          log: Log,
          changes: z.record(z.string(), z.number().int().nullable()).openapi({
            description: "Rows changed in each table. `null`: some, and nothing counted them.",
          }),
          visits: Visits.openapi({ description: "What it did in a browser, in order, never what it typed or read" }),
        }),
      )
      .openapi({ description: "Its tries, the newest first" }),
    outside: z.object({
      calls: z.array(
        z.object({
          host: z.string(),
          method: z.string(),
          status: z.number().int().nullable(),
          error: z.string().nullable(),
          ms: z.number().int(),
          at: z.date(),
        }),
      ),
      more: z.boolean(),
    }),
  })
  .openapi("WorkspaceAppExecutionStep");

/** What somebody reads of an app's activity, its errors and its log lines at the places of the app's source (ADR 0412 §7). */
export async function namedInSource<T>(deps: AppDeps, orgId: string, page: T): Promise<T> {
  const blobs = deps.extras?.artifacts?.blobs;
  return blobs ? inSourceOf({ db: deps.db, blobs }, orgId, page) : page;
}

/**
 * What an app does and did (ADR 0405 §10, §11): for its owner, and for whoever manages the workspace's apps. What the app's
 * code wrote is read by whoever of them is in its audience, and is left out here for anyone else.
 */
export function workspaceAppActivityRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const params = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });
  const one = params.extend({ execution: z.string().max(64) });
  const path = "/organizations/{orgId}/workspace-apps/{app}";
  const common = { tags: ["Workspace apps"], security };
  const atWork = () => {
    const at = deps.extras?.appExecutions?.deps;
    if (!at) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    return at;
  };

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/activity`, ...common, request: { params } },
      summary:
        "What an app does: what needs a person first, its executions, its Listeners, its webhooks and its schedules",
      responses: { 200: json(Activity), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await namedInSource(deps, asking.orgId, await appActivity(atWork(), asking)), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/audience/me`, ...common, request: { params } },
      summary: "Add me to an app's audience",
      description:
        "For whoever holds `manage_apps`, who then reads all of its activity. Nothing where the app is open to them already. An audit entry.",
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const { db, adapters } = deps;
      await joinAppAudience({ db, pubsub: adapters.pubsub }, { ...c.req.valid("param"), userId: c.get("user").id });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "post", path: `${path}/messages/resume`, ...common, request: { params } },
      summary: "Have an app told again of what its code kept failing on: messages, and the places it lost",
      description:
        "It is told of what was said meanwhile, up to 7 days back, and never of the ones it was skipped for, and once more of each place that was taken back. Nothing where nothing stopped. An audit entry.",
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const messages = deps.extras?.appMessages;
      if (!messages) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      await messages.resume({ ...c.req.valid("param"), userId: c.get("user").id });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: "/organizations/{orgId}/workspace-app-executions", ...common },
      summary: "Executions, the newest first: one app's, or every app's of the workspace",
      description: "Every app's is for whoever holds `manage_apps`.",
      request: {
        params: OrgParams,
        query: z.object({
          app: z.string().max(64).optional().openapi({ description: "Its handle or its id. Left out: every app's" }),
          state: State.optional(),
          title: z.string().max(200).optional().openapi({ description: "Part of a title" }),
          function: z.string().min(1).max(64).optional().openapi({
            description: "With `app` and `why`: those of this function that Halted on the same thing",
          }),
          why: Why.optional(),
          step: z.string().max(200).optional(),
          tests: z
            .union([z.literal("all"), z.coerce.number().int().min(1).max(2_147_483_647)])
            .optional()
            .openapi({
              description:
                "With `app`: those of the tests of its Versions, or of that one's by its number, and none of the app's own. Of one, for whoever may have the app changed too.",
            }),
          before: z.uuid().optional(),
        }),
      },
      responses: { 200: json(List), ...errors },
    }),
    async (c) => {
      const { app, function: name, why, step, ...asked } = c.req.valid("query");
      const asking = { orgId: c.req.valid("param").orgId, userId: c.get("user").id, app };
      const on = name && why ? { name, why, op: step } : undefined;
      return c.json(await appExecutions(atWork(), asking, { ...asked, on }), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/executions/{execution}`, ...common, request: { params: one } },
      summary: "One execution of an app",
      responses: { 200: json(Execution), ...errors },
    }),
    async (c) => {
      const { execution, ...asking } = c.req.valid("param");
      const page = await appExecution(atWork(), { ...asking, userId: c.get("user").id }, execution);
      return c.json(await namedInSource(deps, asking.orgId, page), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/executions/{execution}/steps`, ...common },
      summary: "An execution's Steps, sleeps and waits, in the order it came to them",
      request: {
        params: one,
        query: z.object({
          notDone: z.enum(["1"]).optional().openapi({ description: "Only those that aren't plainly done" }),
          after: z.uuid().optional(),
        }),
      },
      responses: { 200: json(Steps), ...errors },
    }),
    async (c) => {
      const { execution, ...asking } = c.req.valid("param");
      const { notDone, after } = c.req.valid("query");
      const asked = { notDone: notDone !== undefined, after };
      return c.json(await appExecutionSteps(atWork(), { ...asking, userId: c.get("user").id }, execution, asked), 200);
    },
  );

  app.openapi(
    createRoute({
      ...{ method: "get", path: `${path}/executions/{execution}/steps/{step}`, ...common },
      summary: "One Step: its tries, what they logged and changed, and the outside calls they made",
      request: { params: one.extend({ step: z.string().max(64) }) },
      responses: { 200: json(Step), ...errors },
    }),
    async (c) => {
      const { execution, step, ...asking } = c.req.valid("param");
      const page = await appExecutionStep(atWork(), { ...asking, userId: c.get("user").id }, { execution, step });
      return c.json(await namedInSource(deps, asking.orgId, page), 200);
    },
  );

  return app;
}
