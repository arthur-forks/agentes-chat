import type { Context } from "hono";
import type { Logger } from "../logger";
import { apiError, domainErrorResponse, routeOf } from "./errors";

/** How long an answer may take before it is one that keeps its connection open, and how often that says so. */
export interface SlowAnswer {
  waitMs: number;
  beatMs: number;
}
/** Below what a proxy in front waits for the first byte, and what this server lets a silent connection live. */
export const SLOW_ANSWER: SlowAnswer = { waitMs: 20_000, beatMs: 15_000 };

/**
 * Answers with the JSON that `work` comes to, however long it takes. Within `waitMs` it is an answer like any other.
 * Past that a 200 begins, which sends a space each `beatMs` so that nothing between here and the person closes the
 * connection, and then the JSON. What goes wrong by then is in it, as `{ error }`: the status has gone out. `work` is
 * told to stop once whoever asked is gone. A route returns it `as never`: its schema knows no answer that streams.
 */
export async function slowJson<T extends object>(
  c: Context,
  work: (signal: AbortSignal) => Promise<T>,
  log: Pick<Logger, "error"> | undefined,
  { waitMs, beatMs }: SlowAnswer = SLOW_ANSWER,
): Promise<Response> {
  const gone = new AbortController();
  const going = work(AbortSignal.any([gone.signal, c.req.raw.signal]));
  const late = Symbol();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    going,
    new Promise<typeof late>((resolve) => {
      timer = setTimeout(() => resolve(late), waitMs);
    }),
  ]).finally(() => clearTimeout(timer));
  if (first !== late) return c.json(first as T, 200);

  const failed = (error: unknown) => {
    const known = domainErrorResponse(error, c);
    if (known) return known.json();
    log?.error("unhandled error", { method: c.req.method, route: routeOf(c), status: 200, error });
    return apiError(c, 500, "internal_error", "Something went wrong on our side").json();
  };
  const encoder = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const say = (text: string) => {
        if (!gone.signal.aborted) controller.enqueue(encoder.encode(text));
      };
      say(" ");
      beat = setInterval(() => say(" "), beatMs);
      void going.catch(failed).then((answer) => {
        clearInterval(beat);
        say(JSON.stringify(answer));
        if (!gone.signal.aborted) controller.close();
      });
    },
    cancel() {
      clearInterval(beat);
      gone.abort();
    },
  });
  return new Response(stream, {
    status: 200,
    // Kept as it is on the way: gathered up to be compressed, or by a proxy, none of the spaces would arrive in time.
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
