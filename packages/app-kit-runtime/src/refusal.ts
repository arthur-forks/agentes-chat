import type { ErrorCode, Refusal } from "@agenteschat/app-kit";
import type { RefusalData } from "./host";

/** The closed list (ADR 0410 §4, ADR 0403 §3), each code once: a missing one fails the types. */
const CODES: Record<ErrorCode, true> = {
  unknown_tool: true,
  invalid_input: true,
  not_a_read: true,
  denied: true,
  too_many_watches: true,
  message_too_large: true,
  answer_too_large: true,
  rate_limited: true,
  limit_reached: true,
  not_lent: true,
  paused: true,
  updating: true,
  unreachable: true,
  timed_out: true,
  needs_approval: true,
  app_error: true,
  failed: true,
  not_bound: true,
  host_not_approved: true,
  needs_reconnect: true,
  read_only: true,
  sql_refused: true,
  sql_error: true,
  ambiguous_columns: true,
  store_full: true,
  step_failed: true,
  not_running: true,
  stopping: true,
  too_many_sockets: true,
  redirected: true,
  scheme_refused: true,
  handshake_failed: true,
  navigation_stalled: true,
  insecure_address: true,
  element_not_found: true,
  field_masked: true,
  visit_expired: true,
  no_browser: true,
};

const isCode = (code: string): code is ErrorCode => Object.hasOwn(CODES, code);

/** The `Error` a page is handed. A code the kit doesn't know reads `failed`. */
export function refusalOf({ code, message, retryable, what, reason, appCode }: RefusalData): Refusal {
  return Object.assign(new Error(message), {
    name: "Refusal",
    code: isCode(code) ? code : ("failed" as const),
    retryable,
    ...(what === undefined ? {} : { what }),
    ...(reason === undefined ? {} : { reason }),
    ...(appCode === undefined ? {} : { appCode }),
  });
}

/** The ones the kit says and answers by itself (ADR 0410 §4): a page never has to draw them. */
export const isKitsOwn = (code: ErrorCode) =>
  code === "not_lent" || code === "paused" || code === "updating" || code === "unreachable";

/**
 * Runs what a page wrote for a press. A page says `() => save.run().then(close)` and draws what was refused from the
 * call itself: the promise that leaves unheard is heard here, and anything but a refusal still counts as a crash.
 */
export function press(onPress: (() => unknown) | undefined): void {
  const done = onPress?.();
  if (done instanceof Promise)
    done.catch((error: unknown) => {
      if (!(error instanceof Error && error.name === "Refusal")) throw error;
    });
}
