/**
 * An app's schedules, when its code runs by itself, as a person reads and switches them (ADR 0406 §2, §10): how often one
 * runs, its row in a list, its own page and the times it ran. One for the web and the phone. Nothing here says "firing":
 * for people a schedule "ran".
 */
import { type CronSpec, parseCron } from "@agenteschat/adapters/cron";
import type { TFunction } from "i18next";
import type {
  WorkspaceAppFiring,
  WorkspaceAppFiringOutcome,
  WorkspaceAppSchedule,
  WorkspaceAppScheduleAct,
  WorkspaceAppScheduleLine,
  WorkspaceAppTiming,
} from "../api/types";
import {
  daysBetween,
  formatFullDate,
  formatLineTime,
  formatWallTime,
  joinNames,
  joinSentences,
  keepWhole,
  lowerFirst,
  nextLabel,
  upcomingAt,
  whenAt,
} from "./format";
import { dayMonth } from "./recurrence";
import { timezoneName } from "./routines";
import { executionTitle, failureLine } from "./workspace-app-activity";

/* How often. */

/** Monday first, by the number a cron has each day under. */
const WEEK = [
  [1, "MO", "mon"],
  [2, "TU", "tue"],
  [3, "WE", "wed"],
  [4, "TH", "thu"],
  [5, "FR", "fri"],
  [6, "SA", "sat"],
  [0, "SU", "sun"],
] as const;
const ascending = (some: Set<number>) => [...some].sort((a, b) => a - b);
/** The step of numbers that come evenly, 1 for one alone. Null: they don't. */
function stepOf([first = 0, second, ...rest]: number[]): number | null {
  if (second === undefined) return 1;
  const step = second - first;
  return rest.every((one, i) => one === second + step * (i + 1)) ? step : null;
}
/** Times of a day, or days of a month, that are said one by one. */
const NAMED = 4;

/** The days it comes on. Null: too many of them to say. `every`: no day is left out. */
function daysText(t: TFunction, locale: string, spec: CronSpec): { every: boolean; text: string } | null {
  const { days, weekdays, months } = spec;
  let [allDays, allWeekdays] = [days.size === 31, weekdays.size === 7];
  // With both, a cron comes on either.
  if (spec.dayRestricted && spec.weekdayRestricted) {
    if (!allDays && !allWeekdays) return null;
    allDays = allWeekdays = true;
  }
  if (months.size < 12) {
    const [month, day] = [...months, ...days];
    if (months.size > 1 || days.size > 1 || !allWeekdays) return null;
    const date = dayMonth(locale, `2000-${month}-${day}`);
    return { every: false, text: t("recurrence.s.yearly", { count: 1, date }) };
  }
  if (!allDays) {
    if (days.size > NAMED) return null;
    const day = joinNames(ascending(days).map(String), t);
    return {
      every: false,
      text: t("recurrence.s.monthDay", { every: t("recurrence.s.monthly", { count: 1 }), day }),
    };
  }
  if (allWeekdays) return { every: true, text: t("recurrence.s.daily", { count: 1 }) };
  const on = WEEK.filter(([number]) => weekdays.has(number));
  if (on.length === 5 && !weekdays.has(6) && !weekdays.has(0))
    return { every: false, text: t("recurrence.s.businessDays") };
  const names = joinNames(
    on.map(([, day]) => t(`recurrence.wd.${day}.abbr`)),
    t,
  );
  return { every: false, text: `${t("recurrence.s.weekly", { count: 1 })}, ${names}` };
}

/** A cron in words. Null: words would leave something out. */
function cronText(t: TFunction, locale: string, cron: string): string | null {
  let spec: CronSpec;
  try {
    spec = parseCron(cron);
  } catch {
    // A newer server's.
    return null;
  }
  const on = daysText(t, locale, spec);
  if (!on) return null;
  const [hours, minutes] = [ascending(spec.hours), ascending(spec.minutes)];
  const clock = (hour = 0, minute = 0) =>
    keepWhole(formatWallTime(locale, [hour, minute].map((one) => String(one).padStart(2, "0")).join(":")));
  if (hours.length * minutes.length <= NAMED) {
    const times = hours.flatMap((hour) => minutes.map((minute) => clock(hour, minute)));
    const [weekday, another] = WEEK.filter(([number]) => spec.weekdays.has(number));
    if (weekday && !another && times.length === 1) return t(`teamWeek.every.${weekday[2]}`, { time: times[0] });
    return `${on.text}, ${t("recurrence.s.at", { times: joinNames(times, t) })}`;
  }
  const [byHour, byMinute] = [stepOf(hours), stepOf(minutes)];
  if (byHour === null || byMinute === null) return null;
  const once = minutes.length === 1;
  // Every few minutes, within hours that follow each other.
  if (!once && (byHour !== 1 || (hours.length === 1 && byMinute === 1))) return null;
  const first = minutes[0] ?? 0;
  if (!once && (minutes.length * byMinute !== 60 || first >= byMinute)) return null;
  const often = once ? t("recurrence.s.hourly", { count: byHour }) : t("recurrence.s.minutely", { count: byMinute });
  /** It goes on at the same pace from one day to the next. */
  const goesRound = hours.length * byHour === 24;
  const start = clock(hours[0], first);
  const within = !goesRound
    ? t("calendar.timeRange", { from: start, to: clock(hours.at(-1), minutes.at(-1)) })
    : hours[0] || first
      ? t("recurrence.s.from", { time: start })
      : null;
  return [on.every && goesRound ? null : on.text, on.every && goesRound ? often : lowerFirst(often, locale), within]
    .filter(Boolean)
    .join(", ");
}

/** "Every 15 minutes", "Monday to Friday, at 9:00 (Brasília time)". What no words fit is said as it is written. */
export function timingText(t: TFunction, locale: string, timing: WorkspaceAppTiming): string {
  if ("every" in timing) {
    const minutes = timing.every / 60_000;
    const [unit, count] =
      minutes % 1440 === 0
        ? (["daily", minutes / 1440] as const)
        : minutes % 60 === 0
          ? (["hourly", minutes / 60] as const)
          : (["minutely", minutes] as const);
    return t(`recurrence.s.${unit}`, { count });
  }
  const { cron, timezone } = timing;
  const said = cronText(t, locale, cron) ?? t("workspaceApps.schedules.cron", { cron });
  return `${said} (${timezoneName(timezone, locale)})`;
}

/* Its row, among what an app reaches and what it does. */

/** A moment that comes, or that has been, with its hour however far it is: runs of one day are told apart by it. */
const comesAt = (t: TFunction, locale: string, iso: string, now: Date) =>
  daysBetween(iso, now) > -7 ? upcomingAt(t, locale, iso, now) : nextLabel(locale, iso);
const wasAt = (t: TFunction, locale: string, iso: string, now: Date) =>
  daysBetween(iso, now) < 2 ? whenAt(t, locale, iso, now) : nextLabel(locale, iso);

type Stops = "paused" | "off";
const stops = ({ pausedAt, offAt }: Pick<WorkspaceAppScheduleLine, "pausedAt" | "offAt">): Stops | null =>
  pausedAt ? "paused" : offAt ? "off" : null;
/** In a word, on its row and beside its name: "Paused", "Off". */
export function scheduleState(t: TFunction, line: WorkspaceAppScheduleLine): { state: Stops; text: string } | null {
  const state = line.timing && stops(line);
  if (!state) return null;
  return { state, text: t(state === "paused" ? "workspaceApps.webhooks.paused" : "workspaceApps.schedules.off") };
}

/** How often it runs, and when it does next and did last. */
export function scheduleRow(t: TFunction, locale: string, line: WorkspaceAppScheduleLine, now = new Date()) {
  const { schedule, timing, nextAt, last } = line;
  const stands = scheduleState(t, line);
  const went = last && wasAt(t, locale, last.slot, now);
  return {
    schedule,
    state: stands,
    timing: timing ? timingText(t, locale, timing) : t("workspaceApps.schedules.gone"),
    line: [
      !stands && nextAt ? t("workspaceApps.schedules.next", { when: comesAt(t, locale, nextAt, now) }) : "",
      last
        ? outcomeOf(last.outcome) === "danger"
          ? t("workspaceApps.schedules.lastFailed", { when: went })
          : t("workspaceApps.schedules.last", { when: went })
        : t("workspaceApps.schedules.never"),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

/* Its own page. */

/** Over it: why it doesn't run. `resumes`: a person may have it go on. Null: it runs. */
export function scheduleStands(
  t: TFunction,
  locale: string,
  line: WorkspaceAppSchedule,
  now = new Date(),
): { text: string; resumes: boolean } | null {
  const { app, standing, timing, offAt, pausedAt, missed } = line;
  const makesUp = missed > 0 && t("workspaceApps.schedules.missed", { count: missed });
  const said = (key: "appArchived" | "appPaused" | "paused") =>
    joinSentences(t, t(`workspaceApps.schedules.stands.${key}`, { app: app.name }), key !== "appArchived" && makesUp);
  if (standing.state === "archived") return { text: said("appArchived"), resumes: false };
  if (!timing) return { text: t("workspaceApps.schedules.gone"), resumes: false };
  if (offAt) {
    const when = wasAt(t, locale, offAt, now);
    return { text: t("workspaceApps.schedules.stands.off", { when }), resumes: false };
  }
  if (pausedAt) return { text: said("paused"), resumes: true };
  return standing.state === "paused" ? { text: said("appPaused"), resumes: false } : null;
}

/** What is known of it, line by line. */
export function scheduleFacts(
  t: TFunction,
  locale: string,
  line: WorkspaceAppSchedule,
  now = new Date(),
): { key: string; title: string; value: string }[] {
  const { timing, nextAt, standing } = line;
  if (!timing) return [];
  const runs = nextAt && !stops(line) && standing.state !== "archived" && standing.state !== "paused";
  return [
    { key: "often", title: t("workspaceApps.schedules.often"), value: timingText(t, locale, timing) },
    ...(runs
      ? [{ key: "next", title: t("workspaceApps.schedules.nextTime"), value: comesAt(t, locale, nextAt, now) }]
      : []),
  ];
}

/** Its switch. Null: there is nothing to switch, for it isn't in the live Version or the app is Archived. */
export const scheduleSwitch = ({
  timing,
  offAt,
  standing,
}: WorkspaceAppSchedule): { on: boolean; act: WorkspaceAppScheduleAct } | null =>
  timing && standing.state !== "archived" ? { on: !offAt, act: offAt ? "switch_on" : "switch_off" } : null;

/** What a toast says once it was done. */
export const scheduleChanged = (t: TFunction, act: WorkspaceAppScheduleAct, schedule: string) =>
  t(`workspaceApps.schedules.${act === "switch_off" ? "switchedOff" : "goesOn"}`, { schedule });

const OUTCOMES = {
  going: "neutral",
  retrying: "warning",
  started: "neutral",
  done: "success",
  failed: "danger",
  halted: "danger",
  left: "neutral",
} as const;
const knownOutcome = (outcome: WorkspaceAppFiringOutcome) =>
  Object.hasOwn(OUTCOMES, outcome) ? (outcome as keyof typeof OUTCOMES) : null;
const outcomeOf = (outcome: WorkspaceAppFiringOutcome) => {
  const known = knownOutcome(outcome);
  return known ? OUTCOMES[known] : "neutral";
};
const LEFT = ["off", "not_declared", "restored"] as const;

/** One time it ran: the moment it was for, what became of it, one line of why, and the executions it started. */
export function firingRow(t: TFunction, locale: string, firing: WorkspaceAppFiring, now = new Date()) {
  const { id, slot, outcome, missed, skipped, why, ms, attempts, dueAt, failure, executions } = firing;
  const known = knownOutcome(outcome);
  const left = LEFT.find((one) => one === why);
  const said = [
    known === "left" && left ? t(`workspaceApps.schedules.ran.why.${left}`) : "",
    failure ? failureLine(t, failure) : "",
  ];
  return {
    id,
    when: wasAt(t, locale, slot, now),
    /** To the minute, for whoever points at `when`. */
    at: formatFullDate(locale, slot),
    /** An outcome of a newer server's is left out. */
    state: known && t(`workspaceApps.schedules.ran.state.${known}`),
    tone: outcomeOf(outcome),
    facts: [
      ms === null ? "" : formatLineTime(locale, ms),
      attempts > 0 ? t("workspaceApps.webhooks.calls.attempts", { count: attempts }) : "",
      known === "retrying" && dueAt && new Date(dueAt) > now
        ? t("workspaceApps.webhooks.calls.next", { when: upcomingAt(t, locale, dueAt, now) })
        : "",
      missed > 0 ? t("workspaceApps.schedules.ran.missed", { count: missed }) : "",
      skipped > 0 ? t("workspaceApps.schedules.ran.skipped", { count: skipped }) : "",
    ]
      .filter(Boolean)
      .join(" · "),
    why: said.filter(Boolean).join(" · ") || null,
    /** `text`: how many, before the first of them. */
    started:
      executions.count > 0
        ? {
            text: t("workspaceApps.schedules.ran.started", { count: executions.count }),
            first: executions.first.map((one) => ({ id: one.id, title: executionTitle(one) })),
          }
        : null,
  };
}

/** Whether errors of its firings are left out of what is on its page, for they are for whoever is in the app's audience. */
export const firingErrorsLeftOut = (
  { readsAll }: Pick<WorkspaceAppSchedule, "readsAll">,
  firings: readonly WorkspaceAppFiring[] = [],
) => !readsAll && firings.some(({ failure }) => failure !== null);
