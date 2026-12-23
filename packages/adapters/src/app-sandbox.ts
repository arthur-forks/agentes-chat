/**
 * The App sandbox as the server uses it (ADR 0402): runs a piece of a Workspace app's code apart from the server and
 * brings its answer back. The engine hands over a Version and a call; tickets, sending a Version's code where it isn't
 * yet, time and size limits, and the way back for what the code asks for stay in here.
 *
 * Not `sandbox.ts`, the channel to an agent's computer.
 */
import { APP_ANSWER_BYTES, APP_CALL_MS, APP_INPUT_BYTES, APP_PAGE_ANSWER_BYTES, APP_STEP_MAX_MS } from "./app-guards";
import {
  type AppCaller,
  type AppCallKind,
  type AppFailure,
  type AppLogLine,
  type AppProgram,
  type AppRequest,
  type AppVersionRef,
  type CallMessage,
  type CallReply,
  INTERNAL_HEADERS,
  REFUSED_HEADER,
  REPLY_BYTES,
  type SandboxFacts,
  TICKET_HEADER,
} from "./app-sandbox/protocol";
import { readCapped } from "./read-capped";

export * from "./app-guards";
export { APP_COMPATIBILITY_DATE, appProgram } from "./app-sandbox/program";
export type { AppCaller, AppCallKind, AppFailure, AppLogLine, AppProgram, AppRequest, AppVersionRef, SandboxFacts };

export interface AppCall extends Omit<AppRequest, "input"> {
  version: AppVersionRef;
  /** Reads the Version's program: asked for only when the App sandbox has no process of it. */
  program: () => AppProgram | Promise<AppProgram>;
  /** Anything with a JSON form. */
  input?: unknown;
  /** Less time than the kind's own (`APP_CALL_MS`), which it never passes; a Step may ask for up to `APP_STEP_MAX_MS`. */
  timeoutMs?: number;
  /** Gives the call up: it stops as at its time limit, and `call` throws the signal's reason. */
  signal?: AbortSignal;
  /**
   * Answers what the call's code asks for: every `fetch` it makes, whole, as it made it. The request's signal fires when
   * the call is over, and whatever is still open then is cut. Throw an `AppRefusal` to refuse: the code meets a
   * `PlatformError` with that code.
   */
  ask: (request: Request) => Response | Promise<Response>;
}

export type AppAnswer =
  | { ok: true; value: unknown; logs: AppLogLine[] }
  | { ok: false; error: AppFailure; logs: AppLogLine[] };

/** Thrown by `AppCall.ask` to refuse what the code asked for. */
export class AppRefusal extends Error {
  constructor(readonly failure: AppFailure) {
    super(failure.code);
    this.name = "AppRefusal";
  }
}

/**
 * `on`: it runs apps. `unsupported`: it answers and runs none, because its kernel is below the floor (ADR 0402 §4).
 * `unreachable`: it doesn't answer.
 */
export type AppSandboxStatus = ({ state: "on" | "unsupported" } & SandboxFacts) | { state: "unreachable" };

export interface AppSandbox {
  /**
   * Runs one call of a Version. A failure is an answer, with the code people and agents read: `unreachable` and
   * `timed_out` may be tried again, `failed` is the app's code. Nothing is ever sent twice by itself.
   */
  call(call: AppCall): Promise<AppAnswer>;
  /** Asked now, answered within seconds whatever the App sandbox does. */
  status(): Promise<AppSandboxStatus>;
  close(): Promise<void>;
}

export const appFailed = (code: string, retryable: boolean, more: Partial<AppFailure> = {}): AppAnswer => ({
  ok: false,
  error: { code, retryable, ...more },
  logs: [],
});

const bytes = (text: string) => Buffer.byteLength(text);

/** A page keeps what it reads and shows it: its answers are held to less than the app's own. */
const answerLimit = (kind: AppCallKind) =>
  kind === "read" || kind === "action" ? APP_PAGE_ANSWER_BYTES : APP_ANSWER_BYTES;

/**
 * What is the same whoever runs the code, the App sandbox or the tests' fake: the call's time, the sizes of what goes in
 * and comes out.
 */
export async function withCallLimits(
  call: AppCall,
  run: (request: string, timeoutMs: number | null) => Promise<AppAnswer>,
): Promise<AppAnswer> {
  call.signal?.throwIfAborted();
  const { kind, name, caller } = call;
  const request = JSON.stringify({ kind, name, caller, input: call.input ?? null } satisfies AppRequest);
  if (bytes(request) > APP_INPUT_BYTES && bytes(JSON.stringify(call.input ?? null)) > APP_INPUT_BYTES)
    return appFailed("message_too_large", false);
  const usual = APP_CALL_MS[kind];
  const most = kind === "step" ? APP_STEP_MAX_MS : (usual ?? Number.POSITIVE_INFINITY);
  const timeoutMs = Math.min(call.timeoutMs ?? usual ?? most, most);
  const answer = await run(request, Number.isFinite(timeoutMs) ? timeoutMs : null);
  if (answer.ok && bytes(JSON.stringify(answer.value) ?? "") > answerLimit(kind))
    return { ...appFailed("answer_too_large", false), logs: answer.logs };
  return answer;
}

/** The request without the platform's own headers, and back: neither side sees or forges them. */
export function withoutInternal(headers: Headers): Headers {
  const kept = new Headers(headers);
  for (const name of INTERNAL_HEADERS) kept.delete(name);
  return kept;
}

/** What the code gets for `ask`: the answer, or the refusal that its `fetch` throws. */
export async function answerAsk(ask: AppCall["ask"], request: Request): Promise<Response> {
  try {
    const { status, statusText, headers, body } = await ask(request);
    return new Response(body, { status, statusText, headers: withoutInternal(headers) });
  } catch (error) {
    // Anything but a refusal is the server's own fault, not the app's.
    const failure: AppFailure =
      error instanceof AppRefusal ? error.failure : { code: "unreachable", reason: "server", retryable: true };
    return new Response(null, { status: 403, headers: { [REFUSED_HEADER]: JSON.stringify(failure) } });
  }
}

const LEVELS: ReadonlySet<unknown> = new Set(["debug", "info", "warn", "error"]);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const word = (value: unknown) =>
  typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : undefined;

/** A reply in its own shape: it was written in the app's process, where the app's code may have written it instead. */
export function checkedReply(reply: unknown): CallReply {
  if (!isObject(reply)) return appFailed("failed", false);
  if (reply.needs === "program") return { needs: "program" };
  const logs = (Array.isArray(reply.logs) ? reply.logs : []).filter(
    (line): line is AppLogLine =>
      isObject(line) && LEVELS.has(line.level) && typeof line.text === "string" && Number.isFinite(line.at),
  );
  if (reply.ok === true) return { ok: true, value: reply.value ?? null, logs };
  const error = isObject(reply.error) ? reply.error : {};
  const { what } = error;
  return {
    ok: false,
    error: {
      code: word(error.code) ?? "failed",
      ...(typeof what === "string" && { what: what.slice(0, 200) }),
      ...(word(error.reason) && { reason: word(error.reason) }),
      retryable: error.retryable === true,
    },
    logs,
  };
}

/** What keeps apps off each other's sockets, and whether it runs apps with it. */
const CASES = { landlock: "on", key: "on", none: "unsupported" } as const;

/** Past the call's own time, how long the App sandbox gets to say so itself. */
const GRACE_MS = 5000;
const STATUS_MS = 3000;

export interface AppSandboxOptions {
  /** The App sandbox's address (`APP_SANDBOX_URL`). */
  url: string;
  /**
   * The address it reaches this process at (`APP_SANDBOX_CALLBACK_URL`). Unset: the address this process calls from, on
   * a port the system picks.
   */
  callbackUrl?: string;
  /** The interface the listener for the code's requests binds to. */
  hostname?: string;
}

export function createAppSandbox({ url, callbackUrl, hostname }: AppSandboxOptions): AppSandbox {
  /** The calls in flight, by ticket. A ticket is good for as long as its call and names nothing by itself. */
  const calls = new Map<string, { ask: AppCall["ask"]; over: AbortSignal }>();

  const listener = Bun.serve({
    hostname,
    port: callbackUrl ? Number(new URL(callbackUrl).port || 80) : 0,
    // A request waits as long as its call does.
    idleTimeout: 0,
    async fetch(req) {
      const call = calls.get(req.headers.get(TICKET_HEADER) ?? "");
      if (!call) return new Response(null, { status: 403, headers: { connection: "close" } });
      const target = new URL(req.url);
      target.protocol = req.headers.get("x-forwarded-proto") ?? "http";
      const headers = withoutInternal(req.headers);
      headers.delete("x-forwarded-proto");
      const answer = await answerAsk(
        call.ask,
        new Request(target.href, {
          method: req.method,
          headers,
          body: req.body,
          redirect: "manual",
          signal: AbortSignal.any([req.signal, call.over]),
        }),
      );
      // One request per connection: the next one on it could belong to a call of another server process.
      answer.headers.set("connection", "close");
      return answer.body && !call.over.aborted
        ? new Response(answer.body.pipeThrough(new TransformStream(), { signal: call.over }), answer)
        : answer;
    },
    error: () => new Response(null, { status: 502, headers: { connection: "close" } }),
  });
  const callback = callbackUrl ?? `:${listener.port}`;

  /** Null: it couldn't be asked, or its answer broke off. */
  const post = async (message: CallMessage, signals: AbortSignal[]): Promise<CallReply | null> => {
    try {
      return await send(message, AbortSignal.any(signals));
    } catch {
      return null;
    }
  };
  const send = async (message: CallMessage, signal: AbortSignal): Promise<CallReply> => {
    // `keepalive: false`: Bun sends a request again by itself when a kept connection turns out to be gone.
    const res = await fetch(new URL("/call", url).href, {
      method: "POST",
      body: JSON.stringify(message),
      headers: { "content-type": "application/json" },
      signal,
      keepalive: false,
      timeout: false,
    } as BunFetchRequestInit);
    if (res.status !== 200) {
      await res.body?.cancel();
      throw new Error(`the App sandbox answered ${res.status}`);
    }
    const body = await readCapped(res, REPLY_BYTES);
    return body ? checkedReply(JSON.parse(new TextDecoder().decode(body))) : appFailed("answer_too_large", false);
  };

  return {
    call: (call) =>
      withCallLimits(call, async (request, timeoutMs) => {
        const ticket = crypto.randomUUID() + crypto.randomUUID();
        const over = new AbortController();
        calls.set(ticket, { ask: call.ask, over: over.signal });
        const signals = [
          ...(call.signal ? [call.signal] : []),
          ...(timeoutMs === null ? [] : [AbortSignal.timeout(timeoutMs + GRACE_MS)]),
        ];
        const message: CallMessage = { version: call.version, ticket, callback, timeoutMs, request };
        try {
          let reply = await post(message, signals);
          if (reply && "needs" in reply) reply = await post({ ...message, program: await call.program() }, signals);
          call.signal?.throwIfAborted();
          return reply && "ok" in reply ? reply : appFailed("unreachable", true);
        } finally {
          calls.delete(ticket);
          over.abort();
        }
      }),

    async status() {
      try {
        const res = await fetch(new URL("/status", url).href, {
          signal: AbortSignal.timeout(STATUS_MS),
          keepalive: false,
        } as BunFetchRequestInit);
        const { kernel, landlockAbi, sockets, runtime, processes } = (await res.json()) as SandboxFacts;
        if (!(sockets in CASES)) return { state: "unreachable" };
        return { state: CASES[sockets], kernel, landlockAbi, sockets, runtime, processes };
      } catch {
        return { state: "unreachable" };
      }
    },

    async close() {
      await listener.stop(true);
    },
  };
}
