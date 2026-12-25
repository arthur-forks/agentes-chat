/**
 * The words a count of an app's use may stand beside (ADR 0413 §3): each of a list here, so that no count holds content, a
 * host's name, or what an app's code wrote.
 */
import type { AppCaller, AppCallKind, AppFailure } from "@agenteschat/adapters";

/** How a call came: who is behind it, or the durable work that goes on by itself. */
export type AppWay = AppCaller["via"];
const WAYS: Record<AppWay, true> = {
  ...{ page: true, agent: true, schedule: true, webhook: true },
  ...{ execution: true, listener: true, event: true },
};
export const APP_WAYS = Object.keys(WAYS) as [AppWay, ...AppWay[]];
export const wayOf = ({ kind, caller }: { kind: AppCallKind; caller: AppCaller }): AppWay =>
  kind === "body" || kind === "step" ? "execution" : caller.via;

/** Refusals that say a limit was met (ADR 0413 §5): the app's owner is told, once for each and day. */
const LIMIT_CODES = [
  "message_too_large",
  "answer_too_large",
  "timed_out",
  "rate_limited",
  "limit_reached",
  "sql_refused.size",
  "store_full",
  "too_many_sockets",
] as const;
/** The others that say something of how an app is used. Its code's own failures are in its Activity. */
const OTHER_CODES = [
  "host_not_approved",
  "needs_approval",
  "not_bound",
  "not_lent",
  "needs_reconnect",
  "read_only",
  "sql_refused",
  "paused",
  // Of a Visit (ADR 0411).
  "navigation_stalled",
  "insecure_address",
  "element_not_found",
  "field_masked",
  "visit_expired",
  "no_browser",
] as const;
/** Which limit it was, where the code alone doesn't say. */
const WHICH_LIMIT = [
  "calls_in_flight",
  "bytes_in_flight",
  "requests_open",
  "uploads_a_day",
  "files_a_day",
  "reads_a_day",
  "posts_a_day",
  "makes_a_day",
  "listener_key",
  "listener_keys",
  "executions_in_flight",
  "starts",
  "starts_at_once",
  "a_year_ahead",
  "events",
  "assignments",
  "app",
  "workspace",
] as const;
export const APP_REFUSAL_CODES = [...LIMIT_CODES, ...OTHER_CODES] as const;
const LIMITS = new Set<string>(LIMIT_CODES);
const OTHERS = new Set<string>(OTHER_CODES);
const WHICH = new Set<string>(WHICH_LIMIT);
/** `size`: of a statement. */
export const APP_REFUSAL_LIMITS = [...WHICH_LIMIT, "size"] as const;
type AppRefusalCode = (typeof APP_REFUSAL_CODES)[number];
type AppRefusalLimit = (typeof APP_REFUSAL_LIMITS)[number];

/** What a refusal is counted as: its code, and which limit where the code has several. Null: it isn't counted. */
export function refusalWord({ code, what }: Pick<AppFailure, "code" | "what">): string | null {
  // Its other reasons are about what a statement says, and this one about how much of it there is.
  if (code === "sql_refused") return /\bmore than \d/.test(what ?? "") ? "sql_refused.size" : code;
  if (LIMITS.has(code)) return what && WHICH.has(what) ? `${code}.${what}` : code;
  return OTHERS.has(code) ? code : null;
}

/** A word that a refusal was counted as, taken apart: `limit` where its code has several. Null: no word of the list. */
export function refusalOf(word: string): { code: AppRefusalCode; limit: AppRefusalLimit | null } | null {
  const [said, which] = word.split(".", 2);
  const code = APP_REFUSAL_CODES.find((one) => one === said);
  return code ? { code, limit: APP_REFUSAL_LIMITS.find((one) => one === which) ?? null } : null;
}

export const isLimitWord = (word: string): boolean => LIMITS.has(word) || LIMITS.has(word.split(".", 1)[0] ?? "");
