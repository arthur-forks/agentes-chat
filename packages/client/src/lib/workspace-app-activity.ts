/**
 * What an app does and did, as whoever looks after it reads it and decides on it (ADR 0405 §11): what waits for a person,
 * its executions, and the Steps of one. One for the web and the phone. A title, a result, an error and a log line are the
 * app's own text, as it wrote them: text, never markup.
 */
import {
  APP_EXECUTIONS_COUNTED,
  APP_KILLS_IN_A_ROW,
  APP_LISTENER_ENDINGS_IN_A_ROW,
} from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import type {
  WorkspaceAppAgentWork,
  WorkspaceAppExecution,
  WorkspaceAppExecutionLine,
  WorkspaceAppExecutionState,
  WorkspaceAppExecutionsDecision,
  WorkspaceAppFailure,
  WorkspaceAppFailureCause,
  WorkspaceAppHaltedOn,
  WorkspaceAppHaltedTogether,
  WorkspaceAppHaltedWhy,
  WorkspaceAppListenerHalt,
  WorkspaceAppLog,
  WorkspaceAppNeed,
  WorkspaceAppStep,
  WorkspaceAppStepLine,
  WorkspaceAppStepTry,
} from "../api/types";
import {
  durationText,
  formatFullDate,
  formatInt,
  formatLineTime,
  formatTimeToSecond,
  upcomingAt,
  upperFirst,
  whenAt,
} from "./format";
import { visitRows } from "./workspace-app-browsers";
import { appRefusalText } from "./workspace-app-page";

/** In the order their counts and their filter have them: what a person has to look at first. */
export const EXECUTION_STATES = ["halted", "running", "sleeping", "waiting", "done", "cancelled"] as const;
export const executionStateOf = (state: unknown) => EXECUTION_STATES.find((one) => one === state);
export const executionStateText = (t: TFunction, state: WorkspaceAppExecutionState) => t(`appKit.execution.${state}`);

/** The server counts no further. */
export const countText = (locale: string, count: number) =>
  count > APP_EXECUTIONS_COUNTED ? `${formatInt(locale, APP_EXECUTIONS_COUNTED)}+` : formatInt(locale, count);
/** Executions by state. */
export const stateCounts = (
  t: TFunction,
  locale: string,
  counts: Readonly<Record<WorkspaceAppExecutionState, number>>,
) =>
  EXECUTION_STATES.map((state) => ({
    state,
    label: executionStateText(t, state),
    count: counts[state],
    text: countText(locale, counts[state]),
  }));

/* Why something failed. */

const CAUSES: Record<WorkspaceAppFailureCause, true> = {
  threw: true,
  refused: true,
  outside_call: true,
  account: true,
  not_allowed: true,
  database: true,
  limit: true,
  timed_out: true,
  ended: true,
  platform: true,
};
/** In agentes.chat's words. A cause of a newer server's reads as one of ours. */
const causeText = (t: TFunction, cause: string) =>
  t(`workspaceApps.activity.cause.${Object.hasOwn(CAUSES, cause) ? (cause as WorkspaceAppFailureCause) : "platform"}`);

/** The cause, and beside it what the app's code said, for whoever may read it. */
export function failureSaid(
  t: TFunction,
  { cause, error }: WorkspaceAppFailure,
): { cause: string; said: string | null } {
  const message = error?.message?.trim();
  return {
    cause: causeText(t, cause),
    said: message || (error && error.code !== "failed" ? appRefusalText(t, error) : null),
  };
}

/** Both in one line: the app's own words where it refused in them, or what the platform makes of it. */
export function failureLine(t: TFunction, failure: WorkspaceAppFailure | null): string {
  if (!failure) return t("workspaceApps.webhooks.waits.why.failed");
  const { cause, error } = failure;
  return error && error.code !== "failed" ? appRefusalText(t, error) : causeText(t, cause);
}

/** What the halt was over, after a colon or by itself: "the step “asks” failed". */
export function haltedWhy(t: TFunction, { why, step }: { why: WorkspaceAppHaltedWhy; step: string | null }): string {
  const known = why === "step_failed" && !step ? "body_failed" : why;
  return t(`workspaceApps.halted.why.${known}`, { step: step ?? "" });
}

/** One tried again would halt at once for these. */
const onlyCancels = (why: WorkspaceAppHaltedWhy) => why === "too_many_steps" || why === "too_old";

/* What needs a person. */

/** What had a Listener Halted: "Ended 5 times in a row", or what the app's code did as many times. */
export const listenerHaltedWhy = (t: TFunction, why: WorkspaceAppListenerHalt) =>
  t(`workspaceApps.listeners.halted.${why}`, {
    count: why === "endings" ? APP_LISTENER_ENDINGS_IN_A_ROW : APP_KILLS_IN_A_ROW,
  });

/** The page a row opens: one webhook's, one schedule's, one Listener's by its id, one execution's, or that of all that Halted together. */
export type NeedOpens =
  | { webhook: string }
  | { schedule: string }
  | { listener: string }
  | { execution: string }
  | { on: WorkspaceAppHaltedOn }
  /** Nothing opens: the row's own button, which says this, has its code told again of what it failed on. */
  | { again: string }
  /** Nor here: the app is told again what became of this account, or that is let go of (`useDecideAccountChanges`). */
  | { changes: string };
export interface NeedRow {
  key: string;
  title: string;
  why: string[];
  line: string;
  opens: NeedOpens;
}
/** A row of it: what it is of, what stopped and since when, and the page where it is decided. */
export function needRow(t: TFunction, locale: string, need: WorkspaceAppNeed, now = new Date()): NeedRow {
  const since = t("workspaceApps.activity.needs.since", { when: whenAt(t, locale, need.since, now) });
  const halted = (count: number) => t("workspaceApps.activity.needs.halted", { count });
  if (need.kind === "webhook")
    return {
      key: `webhook ${need.webhook}`,
      title: need.webhook,
      why: [
        ...(need.pausedAt ? [t("workspaceApps.activity.needs.paused")] : []),
        ...(need.halted > 0 ? [t("workspaceApps.webhooks.halted", { count: need.halted })] : []),
      ],
      line: since,
      opens: { webhook: need.webhook },
    };
  if (need.kind === "schedule")
    return {
      key: `schedule ${need.schedule}`,
      title: need.schedule,
      why: [t("workspaceApps.activity.needs.failing")],
      line: since,
      opens: { schedule: need.schedule },
    };
  const failed = (failure: WorkspaceAppFailure | null) =>
    failure ? [upperFirst(failureLine(t, failure), locale)] : [];
  if (need.kind === "taken_back")
    return {
      key: `taken back ${need.need}`,
      title: need.need ?? t("workspaceApps.versions.kind.view"),
      why: [t("workspaceApps.activity.needs.takenBack"), ...failed(need.failure)],
      line: since,
      opens: { again: t("workspaceApps.activity.execution.retry") },
    };
  if (need.kind === "messages")
    return {
      key: "messages",
      title: t("workspaceApps.activity.needs.messages"),
      why: [t("workspaceApps.activity.needs.failing"), ...failed(need.failure)],
      line: `${t("workspaceApps.activity.needs.skipped", { count: need.skipped })} · ${since}`,
      opens: { again: t("workspaceApps.act.resume") },
    };
  if (need.kind === "listener")
    return {
      key: `listener ${need.listener}:${need.why}`,
      title: need.listener ?? t("workspaceApps.listeners.all"),
      why: [listenerHaltedWhy(t, need.why)],
      line: need.count > 1 ? `${halted(need.count)} · ${since}` : since,
      opens: { listener: need.first },
    };
  if (need.kind === "account")
    return {
      key: `account ${need.account}`,
      title: need.account,
      why: [t("workspaceApps.activity.needs.changes", { count: need.count }), ...failed(need.failure)],
      line: since,
      opens: { changes: need.account },
    };
  const { function: name, why, step, count, only } = need;
  return {
    key: `executions ${name}:${why}:${step ?? ""}`,
    title: name,
    why: [upperFirst(haltedWhy(t, need), locale)],
    line: `${halted(count)} · ${since}`,
    opens: only ? { execution: only } : { on: { function: name, why, step } },
  };
}

/* Executions in a list. */

/** What it is called: the app's title for it, or its function's name. */
export const executionTitle = ({ title, function: name }: Pick<WorkspaceAppExecutionLine, "title" | "function">) =>
  title?.trim() || name;

/** A line of a list: what it is, what it halted on, and when. `app`: whose, where the list is of several. */
export function executionRow(
  t: TFunction,
  locale: string,
  line: WorkspaceAppExecutionLine & { app?: { name: string } },
  { withApp = false, now = new Date() }: { withApp?: boolean; now?: Date } = {},
) {
  const { id, state, halted, startedAt, endedAt, title, function: name, app } = line;
  return {
    id,
    title: executionTitle(line),
    state,
    stateText: executionStateText(t, state),
    why: halted && upperFirst(haltedWhy(t, halted), locale),
    facts: [
      withApp ? (app?.name ?? "") : "",
      title?.trim() ? name : "",
      t("workspaceApps.activity.list.started", { when: whenAt(t, locale, startedAt, now) }),
      endedAt
        ? t("workspaceApps.activity.list.took", {
            time: durationText(t, new Date(endedAt).getTime() - new Date(startedAt).getTime()),
          })
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    at: formatFullDate(locale, startedAt),
  };
}

/** What Halted together, asked for in an address (`?function=&why=&step=`). Null: the address names none. */
export function haltedOnOf(search: { function?: unknown; why?: unknown; step?: unknown }): WorkspaceAppHaltedOn | null {
  const { function: name, why, step } = search;
  const known = HALTED_WHY.find((one) => one === why);
  return typeof name === "string" && name && known
    ? { function: name, why: known, step: typeof step === "string" && step ? step : null }
    : null;
}
const HALTED_WHY: readonly WorkspaceAppHaltedWhy[] = [
  "step_failed",
  "another_path",
  "body_failed",
  "too_many_steps",
  "too_old",
  "restored",
  "files_lost",
];

/* Deciding. */

/** A button: what it says and what it decides. `asks`: it is confirmed first. */
export interface ExecutionAct {
  key: string;
  label: string;
  decision: WorkspaceAppExecutionsDecision;
  asks: boolean;
}

/** What may be decided on one now, the first the one its page leads with. */
export function executionActs(t: TFunction, { id, version, acts }: WorkspaceAppExecution): ExecutionAct[] {
  const which = { id };
  const { same, current, before } = acts.retry;
  const on = (number: number) => t("workspaceApps.activity.execution.retryOn", { version: number });
  const retry = (key: "same" | "current" | "before", label: string): ExecutionAct => ({
    ...{ key, label, asks: false },
    decision: { act: "retry", which, ...(key === "same" ? {} : { on: key }) },
  });
  return [
    // A repair is a new Version, so where there is one it leads.
    ...(current === null ? [] : [retry("current", on(current))]),
    ...(same === null
      ? []
      : [
          retry(
            "same",
            current === null && before === null ? t("workspaceApps.activity.execution.retry") : on(version),
          ),
        ]),
    ...(before === null ? [] : [retry("before", on(before))]),
    ...(acts.cancel
      ? [
          {
            key: "cancel",
            label: t("workspaceApps.activity.execution.cancel"),
            decision: { act: "cancel", which } as const,
            asks: true,
          },
        ]
      : []),
  ];
}

/** What may be decided on all that Halted together. */
export function groupActs(
  t: TFunction,
  which: WorkspaceAppHaltedOn,
  { cancel, retry: { same, current } }: WorkspaceAppHaltedTogether,
): ExecutionAct[] {
  const act = (
    key: string,
    label: string,
    decision: { act: "retry"; on?: "current" } | { act: "cancel" },
  ): ExecutionAct => ({ key, label, decision: { ...decision, which }, asks: decision.act === "cancel" });
  return [
    ...(current === null
      ? []
      : [
          act("current", t("workspaceApps.activity.execution.retryAllOn", { version: current }), {
            act: "retry",
            on: "current",
          }),
        ]),
    ...(same ? [act("same", t("workspaceApps.activity.execution.retryAll"), { act: "retry" })] : []),
    ...(cancel ? [act("cancel", t("workspaceApps.activity.execution.cancelAll"), { act: "cancel" })] : []),
  ];
}

/** What a toast says once it was decided. */
export const decidedText = (t: TFunction, act: "retry" | "cancel", count: number) =>
  count === 0
    ? t("workspaceApps.activity.execution.decided")
    : t(`workspaceApps.activity.execution.${act === "retry" ? "retried" : "cancelled"}`, { count });

/* One execution. */

/** Over a Halted one: since when and that it waits for a person, why, and what its code failed with. */
export function haltedNotice(
  t: TFunction,
  locale: string,
  { halted, startedAt }: WorkspaceAppExecution,
  now = new Date(),
) {
  if (!halted) return null;
  const when = whenAt(t, locale, halted.at ?? startedAt, now);
  return {
    why: upperFirst(haltedWhy(t, halted), locale),
    line: t(`workspaceApps.activity.execution.${onlyCancels(halted.why) ? "onlyCancel" : "halted"}`, { when }),
    failure: halted.failure && failureSaid(t, halted.failure),
    step: halted.stepId,
  };
}

const VIAS = ["page", "agent", "webhook", "schedule", "listener", "execution"] as const;
/** What started it: a person's or an agent's name, or the way it came. */
function starterText(
  t: TFunction,
  { via, person, agent, webhook, schedule }: WorkspaceAppExecution["startedBy"],
): string {
  const known = VIAS.find((one) => one === via) ?? "other";
  if (known === "webhook") return t("workspaceApps.activity.execution.via.webhook", { name: webhook ?? "" }).trim();
  if (known === "schedule") return t("workspaceApps.activity.execution.via.schedule", { name: schedule ?? "" }).trim();
  if (known === "listener") return t("workspaceApps.activity.execution.via.listener");
  if (known === "execution") return t("workspaceApps.activity.execution.via.execution");
  return [agent, person].filter(Boolean).join(" · ") || t(`workspaceApps.activity.execution.via.${known}`);
}

/** What is known of it, line by line. `execution`: the one whose page a press opens. */
export function executionFacts(
  t: TFunction,
  locale: string,
  ex: WorkspaceAppExecution,
  now = new Date(),
): { key: string; title: string; value: string; execution?: string }[] {
  const { startedBy, startedAt, startsAt, beganAt, endedAt, version, movesTo, title, function: name } = ex;
  const said = (key: "startedBy" | "started" | "starts" | "ended" | "version" | "function") => ({
    key,
    title: t(`workspaceApps.activity.execution.${key}`),
  });
  const other = startedBy.execution;
  return [
    ...(title?.trim() ? [{ ...said("function"), value: name }] : []),
    other
      ? { ...said("startedBy"), value: executionTitle(other), execution: other.id }
      : { ...said("startedBy"), value: starterText(t, startedBy) },
    { ...said("started"), value: whenAt(t, locale, startedAt, now) },
    ...(!beganAt && !endedAt && new Date(startsAt) > now
      ? [{ ...said("starts"), value: upcomingAt(t, locale, startsAt, now) }]
      : []),
    ...(endedAt ? [{ ...said("ended"), value: whenAt(t, locale, endedAt, now) }] : []),
    {
      ...said("version"),
      value:
        movesTo === null
          ? formatInt(locale, version)
          : t("workspaceApps.activity.execution.movesTo", { version, next: movesTo }),
    },
  ];
}

/** JSON of the app's, as a person reads it: a text alone without its quotes, anything else laid out. */
export function jsonText(json: string): string {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? json);
  } catch {
    // Cut in the middle.
    return json;
  }
}
/** What its code logged, a line for each: when, how loud where it isn't plain, and what. */
export const logText = (locale: string, { lines }: WorkspaceAppLog) =>
  lines
    .map(({ level, text, at }) =>
      [formatTimeToSecond(locale, at), level === "log" || level === "info" ? "" : level, text]
        .filter(Boolean)
        .join("  "),
    )
    .join("\n");

/** Lines of a long text that are shown before the way to the rest. */
const FIRST_LINES = 6;
const LINE_CHARS = 120;
/** How a long text begins. Null: it isn't long. */
export function textHead(text: string): string | null {
  const lines = text.split("\n");
  const head = lines
    .slice(0, FIRST_LINES)
    .join("\n")
    .slice(0, FIRST_LINES * LINE_CHARS);
  return head.length < text.length ? head : null;
}

/* Its Steps. */

const STEP_TONES = {
  running: "neutral",
  queued: "neutral",
  again: "warning",
  browser: "neutral",
  sleeping: "neutral",
  waiting: "neutral",
  done: "success",
  failed: "danger",
  left: "neutral",
} as const;

/** What a Step is called. The third of one name says so. */
export function stepTitle(
  t: TFunction,
  {
    kind,
    name,
    nth,
    forAgent,
    forPerson,
  }: Pick<WorkspaceAppStepLine, "kind" | "name" | "nth" | "forAgent" | "forPerson">,
) {
  if (kind === "cleanup") return t("workspaceApps.activity.step.cleanup");
  if (!name)
    return t(`workspaceApps.activity.step.${forPerson ? "waitsForPerson" : forAgent ? "waitsForAgent" : "waitsFor"}`);
  return nth > 0 ? t("workspaceApps.activity.step.nth", { name, nth: nth + 1 }) : name;
}

function stepStateText(t: TFunction, locale: string, { state, dueAt }: WorkspaceAppStepLine, now: Date) {
  const when = dueAt && upcomingAt(t, locale, dueAt, now);
  if (state === "again") return t("workspaceApps.activity.step.state.again", { when: when ?? "" }).trim();
  if (state === "sleeping" && when) return t("workspaceApps.activity.step.state.sleepingUntil", { when });
  if (state === "waiting" && when) return t("workspaceApps.activity.step.state.waitingUntil", { when });
  return t(`workspaceApps.activity.step.state.${state}`);
}

/** On top of where an app is looked after, while work of it waits for a computer that is off (ADR 0411 §12). */
export const awayText = (t: TFunction, { computer }: { computer: string }) => ({
  title: `${t("workspaceApps.activity.step.state.browser")}.`,
  line: t("brain.offline", { computer }),
});

/** A row of its Steps: what it is, how it stands, and how long it took and how often it was tried where that says anything. */
export function stepRow(t: TFunction, locale: string, step: WorkspaceAppStepLine, now = new Date()) {
  const { id, state, aside, tries, startedAt, endedAt } = step;
  return {
    id,
    title: stepTitle(t, step),
    state: stepStateText(t, locale, step, now),
    tone: aside ? ("neutral" as const) : STEP_TONES[state],
    facts: [
      aside ? t("workspaceApps.activity.step.state.aside") : "",
      tries > 1 ? t("workspaceApps.activity.step.tries", { count: tries }) : "",
      endedAt ? formatLineTime(locale, new Date(endedAt).getTime() - new Date(startedAt).getTime()) : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

/** Why work an app gave an agent failed, where more than that is worth saying. */
const WORK_WHY = {
  answer_does_not_fit: "workspaceApps.activity.step.work.unfit",
  no_answer: "workspaceApps.activity.step.noAnswer",
  confidential: "workspaceApps.activity.step.work.confidential",
  visit_expired: "workspaceApps.refusals.visitExpired",
} as const;
const WORK_STATES = {
  waiting: "workspaceApps.activity.step.state.queued",
  running: "workspaceApps.activity.step.state.running",
  answered: "workspaceApps.activity.step.state.done",
  failed: "workspaceApps.activity.step.state.failed",
  stopped: "taskManager.state.stopped",
  out_of_budget: "workspaceApps.activity.step.work.outOfBudget",
  unavailable: "workspaceApps.activity.step.work.unavailable",
} as const satisfies Record<WorkspaceAppAgentWork["state"], string>;
/** The work a Step gave to agents, or the one whose answer it waits for: whose it is, how it stands, and its task. */
export const agentWorkRows = (t: TFunction, { work = [] }: Pick<WorkspaceAppStep, "work">) =>
  work.map(({ id, need, agent, state, why, task }) => ({
    id,
    // One I may not know of goes by what the app calls it.
    title: agent ?? need,
    // A refusal's own sentence among them, here a few words beside a name.
    state: t((state === "failed" && WORK_WHY[why as keyof typeof WORK_WHY]) || WORK_STATES[state]).replace(
      /[.。]$/,
      "",
    ),
    task,
  }));

/** How often its code has it tried again, and for how long one try may run. Null: a sleep or a wait, or it never is. */
export const stepLimits = (t: TFunction, { options }: Pick<WorkspaceAppStep, "options">) =>
  options && options.retries.limit > 0
    ? t("workspaceApps.activity.step.limits", {
        count: options.retries.limit,
        time: durationText(t, options.timeoutMs),
      })
    : null;

/** The Step a page picks by itself: the one it halted on, else the first that isn't plainly done, else the last. */
export const pickedStep = (steps: readonly WorkspaceAppStepLine[], halted: string | null | undefined) =>
  (halted && steps.some(({ id }) => id === halted) ? halted : undefined) ??
  steps.find(({ state, aside }) => state !== "done" && !aside)?.id ??
  steps.at(-1)?.id;

/** One try of a Step, the newest first: which one, when, how it ended, what failed, and what it left. */
export function tryRows(t: TFunction, locale: string, step: WorkspaceAppStep, now = new Date()) {
  const { calls } = step;
  return calls.map((call, i) => {
    const { at, ended, failure, log } = call;
    const newest = i === 0;
    const goes = ended === null && newest && step.state === "running";
    return {
      key: calls.length - i,
      title: t("workspaceApps.activity.step.try", { n: calls.length - i }),
      when: whenAt(t, locale, at, now),
      at: formatFullDate(locale, at),
      took: ended ? formatLineTime(locale, new Date(ended).getTime() - new Date(at).getTime()) : null,
      state: goes
        ? t("workspaceApps.activity.step.going")
        : ended === null || (failure && !call.counted)
          ? t("workspaceApps.activity.step.cutOff")
          : t(`workspaceApps.activity.step.state.${failure ? "failed" : "done"}`),
      going: goes,
      tone: goes || ended === null ? ("neutral" as const) : failure ? ("danger" as const) : ("success" as const),
      failure: failure && failureSaid(t, failure),
      log,
      changes: changeLines(t, call),
      visits: visitRows(t, locale, call),
    };
  });
}
export type TryRow = ReturnType<typeof tryRows>[number];

const changeLines = (t: TFunction, { changes }: Pick<WorkspaceAppStepTry, "changes">) =>
  Object.entries(changes).map(([table, count]) =>
    count === null
      ? t("workspaceApps.activity.step.rowsUncounted", { table })
      : t("workspaceApps.activity.step.rows", { table, count }),
  );

/** `ms`: left out where nobody says how long it took. */
type OutsideCall = Omit<WorkspaceAppStep["outside"]["calls"][number], "ms"> & { ms?: number };
/** The outside calls it made: where, what was answered and how long that took. Never what was sent. */
export const outsideRows = (
  t: TFunction,
  locale: string,
  { outside }: { outside: { calls: readonly OutsideCall[] } },
) =>
  outside.calls.map(({ host, method, status, error, ms, at }, i) => ({
    key: `${at} ${i}`,
    host,
    failed: status === null || status >= 400,
    line: [
      method,
      status === null ? (error ? t("workspaceApps.activity.step.noAnswer") : "") : String(status),
      ms === undefined ? "" : formatLineTime(locale, ms),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
