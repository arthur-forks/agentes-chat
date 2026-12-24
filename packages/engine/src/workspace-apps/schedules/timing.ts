/** When a schedule's slots are (ADR 0406 §2), whichever way its app writes them. Nothing here keeps or runs anything. */
import type { AppTiming } from "@agenteschat/adapters";
import { cronSpan, nextCronTime } from "@agenteschat/adapters/cron";

/** The first slot after a moment. An interval's are counted from the epoch, so that how long a firing took moves none. */
export function slotAfter(timing: AppTiming, after: Date): Date {
  if ("every" in timing) return new Date((Math.floor(after.getTime() / timing.every) + 1) * timing.every);
  const next = nextCronTime(timing.cron, timing.timezone, after);
  // The build refuses one that never comes.
  if (!next) throw new Error(`"${timing.cron}" never comes`);
  return next;
}

/** The slots from `from` up to and with `to`: how many, and the last of them. */
export function slotsIn(timing: AppTiming, from: Date, to: Date): { count: number; last: Date | null } {
  if (to < from) return { count: 0, last: null };
  if (!("every" in timing)) return cronSpan(timing.cron, timing.timezone, from, new Date(to.getTime() + 1));
  const { every } = timing;
  const last = Math.floor(to.getTime() / every);
  const count = last - Math.ceil(from.getTime() / every) + 1;
  return count > 0 ? { count, last: new Date(last * every) } : { count: 0, last: null };
}
