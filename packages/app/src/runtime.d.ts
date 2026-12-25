/** Thrown by a call on `ctx` and by `fetch` when the platform refuses. Catching it does not undo the refusal. */
export class PlatformError extends Error {
  private constructor();
  /** One of the platform's closed list. */
  readonly code: string;
  /** What it is about, where the code takes one. */
  readonly what?: string;
  readonly reason?: string;
  /** With `rate_limited`: how many seconds to wait before the next try. */
  readonly seconds?: number;
  /** The same call may work if made again. */
  readonly retryable: boolean;
  /**
   * On a Step that failed and whose `failure` names an agent: the work that agent was given, to wait for, and the page it
   * works on. Left out where the Step had no page open.
   */
  readonly handedTo?: { assignment: string; visit: string; answers?: string };
}

/** An error of the app's own: a page reads its code, an agent its code and message. */
export class AppError extends Error {
  constructor(code: string, message: string);
  readonly code: string;
}

/** For the server, which imports the module as text (`with { type: "text" }`) and puts it beside each app's bundle. */
declare const source: string;
export default source;
