/**
 * Every Guard of Workspace apps: a limit fixed in code, the same on every server (ADR 0413 §1, §11). Each is a starting
 * value of ADR 0413 §12, with the measurement it came from or that it was chosen. Changing one is an ordinary code
 * change, here and in that section's table. No limit an app can meet is anywhere else.
 */

const KiB = 1024;
const MiB = 1024 * KiB;
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** How long a call of each kind may take, its process's start included. Null: no limit. Chosen, not yet measured. */
export const APP_CALL_MS = {
  /** A page's read, a Watch's re-run. */
  read: 10 * SECOND,
  /** A page's action. */
  action: 30 * SECOND,
  /** An agent's tool call. */
  tool: 60 * SECOND,
  /** A tool's approval function. */
  approval: 5 * SECOND,
  /** A schedule's handler, an App webhook's `handle`, `on.message`, `on.takenBack`, an App account's own. */
  handler: 60 * SECOND,
  /** An App webhook's `respond`. */
  respond: 5 * SECOND,
  /** A Step that asks for no time of its own (`APP_STEP_MAX_MS` is the most it may ask for). */
  step: 5 * MINUTE,
  /** One turn of a Durable function's body. */
  body: 30 * SECOND,
  /** A Listener's `onMessage`. */
  message: 30 * SECOND,
  listener: null,
} as const satisfies Record<string, number | null>;

/** The most time a Step may ask for. Chosen, not yet measured. */
export const APP_STEP_MAX_MS = 30 * MINUTE;

/** A call's input, as JSON. Chosen, not yet measured. */
export const APP_INPUT_BYTES = MiB;
/** An answer to a page. 100 rows of a table of 30 columns measured 77 KB. */
export const APP_PAGE_ANSWER_BYTES = 256 * KiB;
/** Any other answer: between the app's own code, a Step's result. Chosen, not yet measured. */
export const APP_ANSWER_BYTES = MiB;
/**
 * How deep an answer may nest lists and objects. Writing one nested 50,000 deep back to JSON holds Bun, and with it the
 * whole server, for 8.5 s. The 100 is chosen.
 */
export const APP_ANSWER_DEPTH = 100;
/** What one call may write to the console; the rest is dropped, and a last line says so. Chosen, not yet measured. */
export const APP_LOG_BYTES = 64 * KiB;
/** What a line of the log counts for besides its text, so that empty ones end too. About what it takes as JSON. */
export const APP_LOG_LINE_BYTES = 64;
/** The headers of a request that an app's code makes. Chosen, not yet measured. */
export const APP_REQUEST_HEAD_BYTES = 256 * KiB;

/**
 * A process that has not answered by then after its start is ended. One starts in 29 to 45 ms, and the largest bundle
 * loads in under a second.
 */
export const APP_START_MS = 15 * SECOND;
