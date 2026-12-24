/** Listeners (ADR 0407): `ctx.listeners`, and the copy of one that the server keeps running. */
import { PLATFORM_URL } from "./sql";
import type { Ctx, Listener, ListenerHandle, ListenerReason, ListenerRun, ListenerStop } from "./types";

/** How often a copy's own line is sent on: only the last one counts. */
const STATUS_EVERY_MS = 1000;
/** What a copy that stopped itself has to finish, as one that was told to. */
const STOP_MS = 10_000;
/** Characters of a copy's own line, and of why it stopped, that are sent on: the platform keeps the first of them. */
const WORDS = 1000;
/** How soon a copy asks for its messages again after it couldn't. */
const AGAIN_MS = 1000;
/** The runtime ends a call that waits for nothing it knows of, as one that hung: a timer is something it knows of. */
const WAITS_MS = 60_000;

const post = (what: string, body?: unknown) =>
  fetch(`${PLATFORM_URL}/listeners/${what}`, { method: "POST", body: JSON.stringify(body ?? null) });

async function ask(what: "start" | "stop", body: unknown): Promise<void> {
  const response = await post(what, body);
  if (!response.ok) throw new TypeError(`the platform doesn't take this for listeners.${what}`);
}

/** What a copy's handler answered, or how it failed. */
type Answered = { ok: true; value: unknown } | { ok: false; appCode: string; message: string } | { ok: false };
/** In place of one. `stopping`: the copy is on its way out, and its handler wasn't given the message. */
type Refused = { ok: false; stopping: true } | { ok: false; tooLarge: true };

/** The runtime part's own class: this file is read on the server too, where that module may not load. */
export type AppErrors = () => (new (code: string, message: string) => Error) | undefined;
const isAppError = (error: unknown): error is Error & { code: string } =>
  error instanceof Error && error.name === "AppError" && "code" in error && typeof error.code === "string";

async function send(appErrors: AppErrors, name: string, key: string | null, message: unknown): Promise<unknown> {
  const response = await post("send", { name, key, message: message ?? null });
  if (!response.ok) throw new TypeError("the platform doesn't take this for listeners.send");
  const answer = (await response.json()) as Answered;
  if (answer.ok) return answer.value;
  const AppError = appErrors();
  if ("appCode" in answer && AppError) throw new AppError(answer.appCode, answer.message);
  throw new Error(`the Listener ${name} failed at the message`);
}

/** Null: it has no keys, and the key it was called with is what it is sent. */
const keyOf = ({ keyed }: Listener, key: unknown) => (keyed ? (key as string) : null);

export const listenersOf = (
  listeners: Record<string, Listener> = {},
  appErrors: AppErrors,
): Record<string, ListenerHandle<boolean>> =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(listeners).map(([name, listener]) => [
        name,
        Object.freeze({
          start: async (key?: string) => ask("start", { name, key: keyOf(listener, key) }),
          stop: async (key?: string) => ask("stop", { name, key: keyOf(listener, key) }),
          send: async (...given: unknown[]) =>
            send(appErrors, name, keyOf(listener, given[0]), given[listener.keyed ? 1 : 0]),
        }),
      ]),
    ),
  );

export interface CopyStart {
  key: string;
  reason: ListenerReason;
  attempt: number;
}

/** Runs one copy until its code ends. `{ stopped }`: it ended on purpose, and says why. */
export async function runListener(
  listener: Listener,
  ctx: Ctx,
  start: CopyStart,
  told: AbortSignal,
): Promise<{ stopped: string } | null> {
  const stopping = new AbortController();
  let leave = (_: null) => {};
  const done = new Promise<null>((resolve) => {
    leave = resolve;
  });
  const signal = AbortSignal.any([told, stopping.signal]);
  let stopped: string | null = null;
  let ended = false;

  let line: string | null = null;
  let telling = false;
  const tellStatus = async () => {
    if (telling) return;
    telling = true;
    try {
      while (line !== null && !ended) {
        const text = line;
        line = null;
        await post("status", { text }).catch(() => {});
        await new Promise((later) => setTimeout(later, STATUS_EVERY_MS));
      }
    } finally {
      telling = false;
    }
  };

  let handler: ((message: unknown) => unknown) | null = null;
  const answer = async ({ id, message }: { id: string; message: unknown }) => {
    const refuse = (answered: Refused) => post("answer", { id, answered });
    if (signal.aborted) return void (await refuse({ ok: false, stopping: true }).catch(() => {}));
    let answered: Answered;
    try {
      answered = { ok: true, value: (await handler?.(message)) ?? null };
      JSON.stringify(answered);
    } catch (error) {
      const own = isAppError(error) ? { appCode: error.code, message: error.message } : null;
      if (!own) console.error(error);
      answered = { ok: false, ...own };
    }
    // More than the platform takes in, and its sender is told so.
    await post("answer", { id, answered })
      .catch(() => refuse({ ok: false, tooLarge: true }))
      .catch(() => {});
  };
  // Its messages are asked for in the copy's own call: only that call may use the sockets it holds.
  const receive = async () => {
    while (!ended) {
      try {
        const response = await post("messages");
        if (response.status === 200) void answer((await response.json()) as { id: string; message: unknown });
        else if (!response.ok) return;
      } catch {
        await new Promise((later) => setTimeout(later, AGAIN_MS));
      }
    }
  };

  const run: ListenerRun = {
    key: start.key,
    reason: start.reason,
    attempt: start.attempt,
    signal,
    status(text) {
      line = String(text).slice(0, WORDS);
      void tellStatus();
    },
    stop(reason) {
      if (stopped !== null) return;
      stopped = String(reason ?? "").slice(0, WORDS);
      stopping.abort("app" satisfies ListenerStop);
      setTimeout(() => leave(null), STOP_MS);
    },
    onMessage(given) {
      if (typeof given !== "function") throw new TypeError("run.onMessage takes a function");
      const first = handler === null;
      handler = given;
      if (first) void receive();
    },
  };
  let waits: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    waits = setTimeout(wait, WAITS_MS);
  };
  wait();
  try {
    await post("up");
    await Promise.race([listener.run(ctx, run), done]);
  } catch (error) {
    // Thrown as it was on its way out: it is stopped all the same.
    if (stopped === null) throw error;
    console.error(error);
  } finally {
    ended = true;
    clearTimeout(waits);
    if (line !== null) await post("status", { text: line }).catch(() => {});
  }
  return stopped === null ? null : { stopped };
}
