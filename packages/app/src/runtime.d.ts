/** Thrown by a call on `ctx` and by `fetch` when the platform refuses. Catching it does not undo the refusal. */
export class PlatformError extends Error {
  private constructor();
  /** One of the platform's closed list. */
  readonly code: string;
  /** What it is about, where the code takes one. */
  readonly what?: string;
  readonly reason?: string;
  /** The same call may work if made again. */
  readonly retryable: boolean;
}

/** For the server, which imports the module as text (`with { type: "text" }`) and puts it beside each app's bundle. */
declare const source: string;
export default source;
