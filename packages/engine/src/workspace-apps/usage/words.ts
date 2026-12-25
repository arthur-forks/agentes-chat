/**
 * The words a count of an app's use may stand beside (ADR 0413 §3): each of a list here, so that no count holds content, a
 * host's name, or what an app's code wrote.
 */
import type { AppCaller, AppCallKind, AppFailure } from "@agenteschat/adapters";

/** How a call came: who is behind it, or the durable work that goes on by itself. */
export type AppWay = AppCaller["via"];
export const wayOf = ({ kind, caller }: { kind: AppCallKind; caller: AppCaller }): AppWay =>
  kind === "body" || kind === "step" ? "execution" : caller.via;

/** Refusals that say a limit was met (ADR 0413 §5): the app's owner is told, once for each and day. */
const LIMITS = new Set([
  "message_too_large",
  "answer_too_large",
  "timed_out",
  "rate_limited",
  "limit_reached",
  "sql_refused.size",
  "store_full",
  "too_many_sockets",
]);
/** The others that say something of how an app is used. Its code's own failures are in its Activity. */
const OTHERS = new Set([
  "host_not_approved",
  "needs_approval",
  "not_bound",
  "not_lent",
  "needs_reconnect",
  "read_only",
  "sql_refused",
  "paused",
]);
/** Which limit it was, where the code alone doesn't say. */
const WHICH = new Set([
  "calls_in_flight",
  "bytes_in_flight",
  "requests_open",
  "uploads_a_day",
  "files_a_day",
  "reads_a_day",
  "posts_a_day",
  "listener_key",
  "listener_keys",
  "executions_in_flight",
  "starts",
  "starts_at_once",
  "a_year_ahead",
  "events",
  "app",
  "workspace",
]);

/** What a refusal is counted as: its code, and which limit where the code has several. Null: it isn't counted. */
export function refusalWord({ code, what }: Pick<AppFailure, "code" | "what">): string | null {
  // Its other reasons are about what a statement says, and this one about how much of it there is.
  if (code === "sql_refused") return /\bmore than \d/.test(what ?? "") ? "sql_refused.size" : code;
  if (LIMITS.has(code)) return what && WHICH.has(what) ? `${code}.${what}` : code;
  return OTHERS.has(code) ? code : null;
}

export const isLimitWord = (word: string): boolean => LIMITS.has(word) || LIMITS.has(word.split(".", 1)[0] ?? "");
