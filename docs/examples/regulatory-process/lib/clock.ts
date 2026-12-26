/** The one place where the app reads the time, always in a Step or a tool. Its tests put a clock of their own here. */
import type { Ctx } from "@agenteschat/app";
import { DESK_HOURS, DUE_DAY, TIMEZONE } from "./limits";

export const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;

export const now = async (_: Ctx): Promise<Date> => new Date();

const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIMEZONE,
  ...{ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" },
  ...{ weekday: "short", hourCycle: "h23" },
});
/** What a clock on the wall says there. */
function wall(at: Date) {
  const its = Object.fromEntries(parts.formatToParts(at).map(({ type, value }) => [type, value]));
  const number = (part: string) => Number(its[part]);
  return {
    month: `${its.year}-${its.month}`,
    isWeekend: its.weekday === "Sat" || its.weekday === "Sun",
    hour: number("hour"),
    /** Since midnight there. */
    ms: (number("hour") * 60 + number("minute")) * 60_000 + number("second") * 1000,
    utc: Date.UTC(
      number("year"),
      number("month") - 1,
      number("day"),
      number("hour"),
      number("minute"),
      number("second"),
    ),
  };
}

/** The month a moment is in, as "2026-12". */
export const monthOf = (at: Date) => wall(at).month;

/** The end of a month's last day for its documents. */
export function dueOf(month: string): Date {
  const [year = 0, nth = 1] = month.split("-").map(Number);
  const midnight = Date.UTC(year, nth - 1, DUE_DAY + 1);
  // By how much the wall there differs from UTC around then.
  const ahead = wall(new Date(midnight)).utc - midnight;
  return new Date(midnight - ahead);
}

/** That moment, or the next one at which somebody is at work. */
export function atWork(from: Date): Date {
  let at = from;
  for (;;) {
    const { isWeekend, hour, ms } = wall(at);
    if (!isWeekend && hour >= DESK_HOURS.from && hour < DESK_HOURS.until) return at;
    const opens = DESK_HOURS.from * HOUR - ms;
    // Today still, or tomorrow, which is looked at again.
    at = new Date(at.getTime() + (opens > 0 && !isWeekend ? opens : opens + DAY));
  }
}
