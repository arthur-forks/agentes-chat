/** Test fake — what a Workspace app does and did (ADR 0405 §11), same shapes as the server's `…/activity` and `…/executions`. */
import {
  type ApiClient,
  ApiError,
  type AuditRow,
  type WorkspaceAppActivity,
  type WorkspaceAppExecution,
  type WorkspaceAppExecutionLine,
  type WorkspaceAppExecutionState,
  type WorkspaceAppFailure,
  type WorkspaceAppNeed,
  type WorkspaceAppStep,
  type WorkspaceAppStepLine,
  type WorkspaceAppStepTry,
  type WorkspaceAppTestRun,
} from "@agenteschat/client";
import { type FakeListener, listenerLine, listenerNeeds } from "./workspace-app-listeners";
import { type FakeSchedule, scheduleLine } from "./workspace-app-schedules";
import type { FakeWebhook } from "./workspace-app-webhooks";

type App = WorkspaceAppExecution["app"];
/** One execution as its page has it, with its Steps in the order it came to them. */
export interface FakeExecution {
  execution: WorkspaceAppExecution;
  steps: WorkspaceAppStep[];
}
export interface FakeAppActivity {
  /** The newest first, of any of the apps. */
  executions?: FakeExecution[];
  /** Handles of the apps whose audience I am not in, though I manage them. */
  outside?: string[];
  /** The apps' code kept failing as it was told that these places were taken back. */
  lost?: Omit<Extract<WorkspaceAppNeed, { kind: "taken_back" }>, "kind">[];
  /** The apps' code kept failing on messages: it hears them no more. */
  messages?: Omit<Extract<WorkspaceAppNeed, { kind: "messages" }>, "kind"> | undefined;
  /** What became of one of its accounts and its code never took. */
  changes?: Omit<Extract<WorkspaceAppNeed, { kind: "account" }>, "kind"> | undefined;
  /** So many of its executions wait for a computer that is off. */
  away?: WorkspaceAppActivity["away"];
  /** The Test runs of the apps' Versions, the newest first. */
  testRuns?: WorkspaceAppTestRun[];
  /** What keeps running of tests, each read as a run. */
  testListeners?: WorkspaceAppTestRun[];
  /** The apps' own entries of the audit log, the newest first: those about `orders`. */
  audit?: AuditRow[];
}

const ORDERS: App = { id: "app-orders", handle: "orders", name: "Orders" };
const AT = "2026-12-23T12:00:00.000Z";
const PAGE = 20;

export const fakeFailure = (message: string, over: Partial<WorkspaceAppFailure> = {}): WorkspaceAppFailure => ({
  cause: "threw",
  error: { code: "app_error", message },
  ...over,
});
export const fakeTry = (over: Partial<WorkspaceAppStepTry> = {}): WorkspaceAppStepTry => ({
  at: AT,
  ended: "2026-12-23T12:00:01.200Z",
  failure: null,
  counted: true,
  log: null,
  changes: {},
  ...over,
});
export const fakeStep = (name: string, over: Partial<WorkspaceAppStep> = {}): WorkspaceAppStep => ({
  id: `step-${name}`,
  kind: "do",
  name,
  nth: 0,
  state: "done",
  aside: false,
  tries: 1,
  dueAt: null,
  startedAt: AT,
  endedAt: "2026-12-23T12:00:01.200Z",
  readsAll: true,
  failure: null,
  result: null,
  options: { retries: { limit: 5, delayMs: 10_000, backoff: "exponential" }, timeoutMs: 600_000 },
  waitsFor: null,
  calls: [fakeTry()],
  outside: { calls: [], more: false },
  ...over,
});
/** An entry of the audit log about `orders`: what the app did by itself, unless `over` says who. */
export const fakeAppEntry = (id: string, over: Partial<AuditRow> = {}): AuditRow => ({
  id,
  at: AT,
  actor: { type: "app", id: ORDERS.id, name: ORDERS.name },
  action: "workspace_app.notified",
  target: { type: "workspace_app", id: ORDERS.id },
  details: { app: ORDERS.name, handle: ORDERS.handle, people: 1, waits: true },
  runId: null,
  channelId: null,
  channel: null,
  onBehalfOf: null,
  outcome: null,
  approval: null,
  secret: null,
  ...over,
});
/** A Step that failed on every try, with what its code said. */
export const fakeFailedStep = (name: string, message: string, over: Partial<WorkspaceAppStep> = {}): WorkspaceAppStep =>
  fakeStep(name, {
    state: "failed",
    tries: 2,
    failure: fakeFailure(message),
    calls: [fakeTry({ failure: fakeFailure(message) }), fakeTry({ failure: fakeFailure(message) })],
    ...over,
  });

/** What was tried of a Version of `orders`, unless `over` says of which app. */
export const fakeTestRun = (id: string, over: Partial<WorkspaceAppTestRun> = {}): WorkspaceAppTestRun => {
  const { notReached = [], calls = [] } = over;
  return {
    ...{ id, app: ORDERS, version: 8, does: "tool", name: "orders.add", at: AT, ms: 1200, person: "Ana Souza" },
    ...{ agent: null, failure: null, readsAll: true, given: null, answered: null, lines: [], notReached, calls },
    ...{ notDelivered: notReached.length, realCalls: calls.length },
    ...over,
  };
};
const factsOfRun = (run: WorkspaceAppTestRun): WorkspaceAppTestRun => ({
  ...{ ...run, readsAll: false, given: null, answered: null, lines: null, failure: bare(run.failure) },
  notReached: run.notReached.map((one) => ({ ...one, said: null })),
});

const ENDED = ["done", "cancelled"];
/** One execution. A Halted one Halted on the first of its Steps that failed. */
export function fakeExecution(
  id: string,
  { steps = [], ...over }: Partial<Omit<WorkspaceAppExecution, "steps">> & { steps?: WorkspaceAppStep[] } = {},
): FakeExecution {
  const { state = "done", version = 1 } = over;
  const failed = steps.find((step) => step.state === "failed");
  return {
    steps,
    execution: {
      id,
      app: ORDERS,
      function: "fulfil",
      title: `Order ${id}`,
      state,
      version,
      startedAt: AT,
      endedAt: ENDED.includes(state) ? "2026-12-23T12:03:00.000Z" : null,
      readsAll: true,
      link: null,
      halted:
        state === "halted"
          ? {
              why: failed ? "step_failed" : "body_failed",
              step: failed?.name ?? null,
              stepId: failed?.id ?? null,
              at: AT,
              failure: failed?.failure ?? fakeFailure("No stock left"),
            }
          : null,
      startedBy: { via: "page", person: "Joana Prado", agent: null, webhook: null, execution: null },
      movesTo: null,
      startsAt: AT,
      beganAt: AT,
      detailed: true,
      input: null,
      result: null,
      log: null,
      acts: {
        cancel: !ENDED.includes(state),
        retry: { same: state === "halted" ? version : null, current: null, before: null },
      },
      ...over,
      steps: { count: steps.length, notDone: steps.filter((step) => step.state !== "done").length },
    },
  };
}

const lineOf = ({ execution: one }: FakeExecution): WorkspaceAppExecutionLine => ({
  id: one.id,
  function: one.function,
  title: one.title,
  state: one.state,
  version: one.version,
  halted: one.halted && { why: one.halted.why, step: one.halted.step },
  startedAt: one.startedAt,
  endedAt: one.endedAt,
});
const stepLineOf = (step: WorkspaceAppStep): WorkspaceAppStepLine => ({
  id: step.id,
  kind: step.kind,
  name: step.name,
  nth: step.nth,
  state: step.state,
  aside: step.aside,
  forAgent: step.forAgent,
  tries: step.tries,
  dueAt: step.dueAt,
  startedAt: step.startedAt,
  endedAt: step.endedAt,
});
const bare = (failure: WorkspaceAppFailure | null) => failure && { ...failure, error: null };
/** What is left of one for whoever manages the app and isn't in its audience: nothing its code wrote. */
const facts = ({ execution: one, steps }: FakeExecution): FakeExecution => ({
  execution: {
    ...one,
    title: null,
    link: null,
    input: null,
    result: null,
    log: null,
    readsAll: false,
    halted: one.halted && { ...one.halted, failure: bare(one.halted.failure) },
  },
  steps: steps.map((step) => ({
    ...step,
    readsAll: false,
    result: null,
    failure: bare(step.failure),
    calls: step.calls.map((call) => ({ ...call, log: null, failure: bare(call.failure) })),
  })),
});

interface Starts {
  timed?: FakeSchedule[];
  hooks?: FakeWebhook[];
  runs?: FakeListener[];
}
function needsOf(executions: FakeExecution[], { timed = [], hooks = [], runs = [] }: Starts): WorkspaceAppNeed[] {
  const groups = new Map<string, Extract<WorkspaceAppNeed, { kind: "executions" }>>();
  for (const { execution: one } of executions) {
    if (one.state !== "halted" || !one.halted) continue;
    const { why, step } = one.halted;
    const key = JSON.stringify([one.function, why, step]);
    const group = groups.get(key);
    if (group) Object.assign(group, { count: group.count + 1, only: null });
    else
      groups.set(key, {
        kind: "executions",
        function: one.function,
        why,
        step,
        count: 1,
        since: one.halted.at ?? one.startedAt,
        only: one.id,
      });
  }
  return [
    ...groups.values(),
    ...listenerNeeds(runs),
    ...timed.flatMap(({ schedule, pausedAt }) =>
      pausedAt ? [{ kind: "schedule" as const, schedule, pausedAt, since: pausedAt }] : [],
    ),
    ...hooks
      .filter((hook) => hook.pausedAt || hook.halted.count > 0)
      .map((hook) => ({
        kind: "webhook" as const,
        webhook: hook.webhook,
        halted: hook.halted.count,
        pausedAt: hook.pausedAt,
        since: hook.pausedAt ?? hook.halted.groups[0]?.first ?? AT,
      })),
  ];
}

export function createFakeExecutions(
  log: (method: string, ...args: unknown[]) => void,
  activity: () => FakeAppActivity,
  /** An app I look after, by its handle or its id. */
  appOf: (app: string) => App,
  /** What starts its code by itself, or keeps running. */
  startsOf: (app: string) => Starts,
  refusal: () => ApiError | undefined,
): Pick<
  ApiClient["workspaceApps"],
  | "activity"
  | "audit"
  | "joinAudience"
  | "executions"
  | "execution"
  | "executionSteps"
  | "executionStep"
  | "decideExecutions"
  | "testRuns"
  | "testRun"
> {
  const isOutside = ({ handle }: App) => activity().outside?.includes(handle) ?? false;
  const kept = () => activity().executions ?? [];
  const seen = () => kept().map((one) => (isOutside(one.execution.app) ? facts(one) : one));
  const of = (app: App) => seen().filter((one) => one.execution.app.id === app.id);
  const find = (app: string, id: string) => {
    const found = of(appOf(app)).find((one) => one.execution.id === id);
    if (!found) throw new ApiError(404, "workspace_app.no_execution", "No such execution");
    return found;
  };
  const written = () => {
    const refused = refusal();
    if (refused) throw refused;
  };
  const runsOf = (which: string, from: "testRuns" | "testListeners" = "testRuns") => {
    const app = appOf(which);
    const some = (activity()[from] ?? []).filter((run) => run.app.id === app.id);
    return isOutside(app) ? some.map(factsOfRun) : some;
  };
  return {
    testRuns: async (orgId, which, { version, before }) => {
      log("workspaceApps.testRuns", orgId, which, { version, before });
      const refused = refusal();
      if (refused) throw refused;
      const app = appOf(which);
      const ofIt = (run: WorkspaceAppTestRun) => version === undefined || run.version === version;
      const all = runsOf(which).filter(ofIt);
      const listeners = before ? [] : runsOf(which, "testListeners").filter(ofIt);
      const from = before ? all.findIndex(({ id }) => id === before) + 1 : 0;
      const runs = all.slice(from, from + PAGE);
      const next = all.length > from + PAGE ? (runs.at(-1)?.id ?? null) : null;
      return structuredClone({ app, readsAll: !isOutside(app), runs, listeners, next });
    },
    testRun: async (orgId, which, id) => {
      log("workspaceApps.testRun", orgId, which, id);
      const found = [...runsOf(which), ...runsOf(which, "testListeners")].find((run) => run.id === id);
      if (!found) throw new ApiError(404, "workspace_app.no_test_run", "No such Test run");
      return structuredClone(found);
    },
    activity: async (orgId, which) => {
      log("workspaceApps.activity", orgId, which);
      const app = appOf(which);
      const starts = startsOf(which);
      const { timed = [], hooks = [], runs = [] } = starts;
      const all = of(app).filter(({ execution: one }) => !one.isTest);
      const { messages, changes, lost = [] } = activity();
      const needs = [
        ...needsOf(all, starts),
        ...(messages ? [{ kind: "messages" as const, ...messages }] : []),
        ...(changes ? [{ kind: "account" as const, ...changes }] : []),
        ...lost.map((one) => ({ kind: "taken_back" as const, ...one })),
      ];
      const count = (state: WorkspaceAppExecutionState) => all.filter((one) => one.execution.state === state).length;
      return structuredClone({
        app,
        readsAll: !isOutside(app),
        counts: {
          running: count("running"),
          sleeping: count("sleeping"),
          waiting: count("waiting"),
          halted: count("halted"),
          done: count("done"),
          cancelled: count("cancelled"),
        },
        needs: { rows: needs.slice(0, 50), count: needs.length },
        away: activity().away ?? null,
        newest: all.slice(0, 5).map(lineOf),
        listeners: runs.map(listenerLine),
        schedules: timed.map(scheduleLine),
        webhooks: hooks.map(({ webhook, approvedAt, pausedAt, lastCallAt }) => ({
          webhook,
          approvedAt,
          pausedAt,
          lastCallAt,
        })),
      });
    },
    audit: async (orgId, which, { before, limit = PAGE } = {}) => {
      log("workspaceApps.audit", orgId, which, before);
      const rows = appOf(which).id === ORDERS.id ? (activity().audit ?? []) : [];
      const from = before ? rows.findIndex((row) => row.id === before) + 1 : 0;
      const page = rows.slice(from, from + limit);
      return structuredClone({ rows: page, next: from + limit < rows.length ? (page.at(-1)?.id ?? null) : null });
    },
    joinAudience: async (orgId, which) => {
      log("workspaceApps.joinAudience", orgId, which);
      written();
      const { handle } = appOf(which);
      const now = activity();
      now.outside = now.outside?.filter((one) => one !== handle);
    },
    executions: async (orgId, asked, before) => {
      log("workspaceApps.executions", orgId, asked, before);
      const { app, state, title, on, tests } = asked;
      const every = app === undefined ? seen() : of(appOf(app));
      const all = every.filter(({ execution: one }) =>
        tests === undefined ? !one.isTest : one.isTest && (tests === "all" || one.version === tests),
      );
      const found = all.filter(
        ({ execution: one }) =>
          (!state || one.state === state) &&
          (!title || one.title?.toLowerCase().includes(title.toLowerCase())) &&
          (!on || (one.function === on.function && one.halted?.why === on.why && one.halted.step === on.step)),
      );
      const from = before ? found.findIndex((one) => one.execution.id === before) + 1 : 0;
      const page = found.slice(from, from + PAGE);
      return structuredClone({
        executions: page.map((one) => ({ ...lineOf(one), app: one.execution.app })),
        next: found.length > from + PAGE ? (page.at(-1)?.execution.id ?? null) : null,
        readsAll: app === undefined ? !activity().outside?.length : !isOutside(appOf(app)),
        together: on
          ? {
              count: found.length,
              cancel: found.length > 0,
              retry: {
                same: found.some(({ execution: { acts } }) => acts.retry.same !== null),
                current:
                  found.find(({ execution: { acts } }) => acts.retry.current !== null)?.execution.acts.retry.current ??
                  null,
              },
            }
          : null,
      });
    },
    execution: async (orgId, app, id) => {
      log("workspaceApps.execution", orgId, app, id);
      return structuredClone(find(app, id).execution);
    },
    executionSteps: async (orgId, app, id, { notDone, after }) => {
      log("workspaceApps.executionSteps", orgId, app, id, { notDone, after });
      const all = find(app, id).steps.filter((step) => !notDone || step.state !== "done" || step.tries > 1);
      const from = after ? all.findIndex((step) => step.id === after) + 1 : 0;
      const steps = all.slice(from, from + PAGE);
      return structuredClone({
        steps: steps.map(stepLineOf),
        next: all.length > from + PAGE ? (steps.at(-1)?.id ?? null) : null,
      });
    },
    executionStep: async (orgId, app, id, step) => {
      log("workspaceApps.executionStep", orgId, app, id, step);
      const found = find(app, id).steps.find((one) => one.id === step);
      if (!found) throw new ApiError(404, "workspace_app.no_step", "No such Step");
      return structuredClone(found);
    },
    decideExecutions: async (orgId, app, decision) => {
      log("workspaceApps.decideExecutions", orgId, app, decision);
      written();
      const { act, which } = decision;
      const { id: owner } = appOf(app);
      const decided = kept().filter(({ execution: { app: its, id, function: name, halted } }) =>
        its.id !== owner
          ? false
          : "id" in which
            ? id === which.id
            : halted && name === which.function && halted.why === which.why && halted.step === which.step,
      );
      for (const { execution } of decided)
        Object.assign(execution, {
          state: act === "retry" ? "running" : "cancelled",
          halted: null,
          endedAt: act === "retry" ? null : AT,
          acts: { cancel: act === "retry", retry: { same: null, current: null, before: null } },
        });
      return { count: decided.length };
    },
  };
}
