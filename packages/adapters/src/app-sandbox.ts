/**
 * The App sandbox as the server uses it (ADR 0402): runs a piece of a Workspace app's code apart from the server and
 * brings its answer back. The engine hands over a Version and a call; tickets, a Version's code for an App sandbox that has
 * no process of it, time and size limits, and the way back for what the code asks for stay in here.
 *
 * Not `sandbox.ts`, the channel to an agent's computer.
 */
import { connect } from "node:net";
import {
  APP_ANSWER_BYTES,
  APP_ANSWER_DEPTH,
  APP_CALL_MS,
  APP_DESCRIPTION_CHARS,
  APP_INPUT_BYTES,
  APP_LOG_BYTES,
  APP_LOG_LINE_BYTES,
  APP_NAME_CHARS,
  APP_PAGE_ANSWER_BYTES,
  APP_STEP_MAX_MS,
} from "./app-guards";
import {
  type AppBuild,
  type AppBuildAnswer,
  BUILD_ANSWER_MS,
  type BuiltApp,
  readBuilt,
  withBuildChecks,
} from "./app-sandbox/build/ask";
import type { NpmMirror } from "./app-sandbox/build/npm";
import type { AppSourceFile } from "./app-sandbox/build/source";
import { Incoming, written } from "./app-sandbox/build/wire";
import { causeOf, type SayCause, tellCauses } from "./app-sandbox/causes";
import {
  APP_COPY_STOPS,
  APP_KILL_REASONS,
  type AppAnswer,
  type AppBuildProblem,
  type AppCaller,
  type AppCallKind,
  type AppCopyStop,
  type AppEndReason,
  type AppFailure,
  type AppKillReason,
  type AppKills,
  type AppLimitInFlight,
  type AppLogLine,
  type AppMadeWith,
  type AppProgram,
  type AppRequest,
  type AppStopReason,
  type AppUsed,
  type AppVersionRef,
  type BuildMessage,
  type CallMessage,
  type HeldMessage,
  INTERNAL_HEADERS,
  PROGRAM_HEADER,
  REFUSED_HEADER,
  REPLY_BYTES,
  REPLY_HEADER,
  type ReplacedPackage,
  type ReplyFrom,
  type RetireMessage,
  type SandboxFacts,
  STOP_HEADER,
  type StopMessage,
  type SuspendMessage,
  stopMs,
  TICKET_HEADER,
  UNANSWERED_HEADER,
  type UsedBatch,
  type UsedKept,
} from "./app-sandbox/protocol";
import { AppSocketAnswer, type AppSocketOver } from "./app-sandbox/socket";
import { listenForSockets } from "./app-sandbox/socket-listener";
import { readCapped } from "./read-capped";

export * from "./app-guards";
export { type AppDeclaration, type AppTiming, webhookBodyBytes } from "./app-sandbox/build/declaration";
export { replacedLine } from "./app-sandbox/build/replaced";
export { hostOf, hostTakesIn, readAppHost } from "./app-sandbox/hosts";
export { APP_COMPATIBILITY_DATE, APP_COMPATIBILITY_FLAGS, appProgram } from "./app-sandbox/program";
export {
  AppSocketAnswer,
  type AppSocketHeard,
  type AppSocketOver,
  type SocketEnd,
  type SocketHeard,
} from "./app-sandbox/socket";
export type {
  AppAnswer,
  AppBuild,
  AppBuildAnswer,
  AppBuildProblem,
  AppCaller,
  AppCallKind,
  AppCopyStop,
  AppEndReason,
  AppFailure,
  AppKillReason,
  AppKills,
  AppLimitInFlight,
  AppLogLine,
  AppMadeWith,
  AppProgram,
  AppRequest,
  AppSourceFile,
  AppStopReason,
  AppUsed,
  AppVersionRef,
  BuiltApp,
  ReplacedPackage,
  SandboxFacts,
  UsedBatch,
  UsedKept,
};
export { APP_COPY_STOPS, APP_KILL_REASONS };

/**
 * Runs something whose answer the code gets whole, such as a database statement, and gives that answer for it. Refused
 * with `limit_reached` while the app's calls hold all they may, so call it when the thing's turn to run has come and not
 * before. The answer counts until the call is over (`APP_BYTES_IN_FLIGHT`).
 */
export type AnswerWhole = (run: () => Promise<string | Uint8Array<ArrayBuffer>>) => Promise<Response>;

export interface AppCall extends Omit<AppRequest, "input"> {
  version: AppVersionRef;
  /** Reads the Version's program: asked for only when the App sandbox starts a process of it. */
  program: () => AppProgram | Promise<AppProgram>;
  /** Anything with a JSON form. */
  input?: unknown;
  /** Less time than the kind's own (`APP_CALL_MS`), which it never passes; a Step may ask for up to `APP_STEP_MAX_MS`. */
  timeoutMs?: number;
  /** Gives the call up: it stops as at its time limit, and `call` throws the signal's reason. */
  signal?: AbortSignal;
  /**
   * Has the call stop: its code's `ctx.signal` is told, and it is cut off ten seconds later. The reason of the signal is
   * the word it is told (`AppStopReason`), `cancelled` where it is none. What a cancelled Step answers until then is its
   * answer. Any other's is `stopping`, with the word as its reason.
   */
  stop?: AbortSignal;
  /**
   * Answers what the call's code asks for: every `fetch` it makes, whole, as it made it. The request's signal fires when
   * the call is over, and whatever is still open then is cut. Throw an `AppRefusal` to refuse: the code meets a
   * `PlatformError` with that code, or an `AppUnanswered`. What isn't a stream goes through `whole`. A request with an
   * `Upgrade` opens a WebSocket: answer it with an `AppSocketAnswer`, whose socket is told when the code is done with it.
   */
  ask: (request: Request, whole: AnswerWhole) => Response | Promise<Response>;
}

/** Thrown by `AppCall.ask` to refuse what the code asked for. */
export class AppRefusal extends Error {
  constructor(readonly failure: AppFailure) {
    super(failure.code);
    this.name = "AppRefusal";
  }
}

/**
 * Thrown by `AppCall.ask` where the outside service gave no answer: the code's `fetch` fails as it does in Node, with
 * the system's `code` in `cause`, which is what libraries look for.
 */
export class AppUnanswered extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "AppUnanswered";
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
   *
   * `unreachable` says in its `reason` why the call's process was ended, where it was (`AppEndReason`). `limit_reached`:
   * the app has all it may in flight. `rate_limited`: there was no memory to start it. `stopping`: a Listener's copy was
   * told to stop and has ended, which is no ending of its own; its next call lands where it should run. Or `call.stop`
   * fired, or its workspace was suspended.
   */
  call(call: AppCall): Promise<AppAnswer>;
  /**
   * Builds a Version from its source (ADR 0403 §7). Nothing of a build is kept by the App sandbox: what it made is all in
   * the answer, and where it made nothing there is nothing left.
   */
  build(build: AppBuild): Promise<AppBuildAnswer>;
  /**
   * A Version of the app went live: its processes of any Version but those in `keep` get no new calls, and each ends
   * with its last call, after `APP_OLD_VERSION_MS` at most (ADR 0402 §7). A call of one of them starts it again. Where
   * the App sandbox can't be told, they end once idle.
   */
  retire(appId: string, keep: readonly string[]): Promise<void>;
  /**
   * Ends every process of these workspaces at once, whatever it does (ADR 0414 §3): its calls answer `stopping` with the
   * reason `suspended`, and nothing counts against an app. A call that comes afterwards starts one again: whoever suspends
   * makes none (`standingSandbox` of the engine). False: the App sandbox couldn't be told.
   */
  suspend(orgIds: readonly string[]): Promise<boolean>;
  /** The same of one app, which was deleted (ADR 0414 §6) or which the operator holds (§10): every process of it, whatever its Version, and no other app's. */
  endApp(appId: string): Promise<boolean>;
  /**
   * What apps used since the last batch that was kept (ADR 0413 §3). The same batch again until `kept` names it, so
   * keep each once, by its `boot` and number, and only then say so. Null: the App sandbox couldn't be asked.
   */
  used(kept: UsedKept | null): Promise<UsedBatch | null>;
  /** Asked now, answered within seconds whatever the App sandbox does. */
  status(): Promise<AppSandboxStatus>;
  close(): Promise<void>;
}

export const appFailed = (code: string, retryable: boolean, more: Partial<AppFailure> = {}): AppAnswer => ({
  ok: false,
  error: { code, retryable, ...more },
  logs: [],
});

/** What a call that was told to stop answers where its code didn't, and one of a workspace that was suspended. */
export const stoppedCall = (reason: AppStopReason) => appFailed("stopping", true, { reason });

const isCopyStop = (reason: unknown): reason is AppCopyStop => (APP_COPY_STOPS as readonly unknown[]).includes(reason);

/** Does `tell` once `stop` fires, which gives the timer of the call's grace, until `end`. */
export function onStop(
  stop: AbortSignal | undefined,
  tell: (reason: AppStopReason) => Timer,
): { heard(): AppStopReason | null; end(): void } {
  let grace: Timer | undefined;
  let heard: AppStopReason | null = null;
  const start = () => {
    heard = isCopyStop(stop?.reason) ? stop.reason : "cancelled";
    grace = tell(heard);
  };
  if (stop?.aborted) start();
  else stop?.addEventListener("abort", start, { once: true });
  return {
    heard: () => heard,
    end() {
      stop?.removeEventListener("abort", start);
      clearTimeout(grace);
    },
  };
}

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

/** What the platform refused one call, by code: the last of each. */
export type Refusals = Map<string, AppFailure>;

/** `AnswerWhole`, where `room` throws a refusal and `hand` counts an answer. */
export const answerWhole =
  (room: () => unknown, hand: (bytes: number) => unknown): AnswerWhole =>
  async (run) => {
    await room();
    const answer = await run();
    await hand(typeof answer === "string" ? bytes(answer) : answer.byteLength);
    return new Response(answer);
  };

/** JSON as a header carries it: a refusal's words may be in any language, and a header takes no letter past ASCII. */
const inHeader = (failure: AppFailure) =>
  JSON.stringify(failure).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const refusedWith = (failure: AppFailure) =>
  new Response(null, { status: 403, headers: { [REFUSED_HEADER]: inHeader(failure) } });
/** Of a socket dialled by code whose call is over. */
const DIALLED_LATE: AppFailure = { code: "stopping", retryable: false };
const dialledLate = () => refusedWith(DIALLED_LATE);

/**
 * What the code gets for `ask`: the answer, or the refusal that its `fetch` throws, kept in `refusals`. An
 * `AppSocketAnswer` comes as it is, for whoever holds the connection to join.
 */
export async function answerAsk(
  ask: AppCall["ask"],
  request: Request,
  whole: AnswerWhole,
  refusals: Refusals,
): Promise<Response> {
  try {
    const answer = await ask(request, whole);
    if (answer instanceof AppSocketAnswer) return answer;
    const { status, statusText, headers, body } = answer;
    return new Response(body, { status, statusText, headers: withoutInternal(headers) });
  } catch (error) {
    if (error instanceof AppUnanswered)
      return new Response(null, { status: 502, headers: { [UNANSWERED_HEADER]: error.code } });
    // Anything but a refusal is the server's own fault, not the app's.
    const failure: AppFailure =
      error instanceof AppRefusal ? error.failure : { code: "unreachable", reason: "server", retryable: true };
    refusals.set(failure.code, failure);
    return refusedWith(failure);
  }
}

const LEVELS: ReadonlySet<unknown> = new Set(["debug", "info", "warn", "error"]);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Whether `json` nests lists and objects past `most`, read off the text: a value too deep costs too much to touch. */
export function nestsPast(json: string, most: number): boolean {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "[" || c === "{") {
      if (++depth > most) return true;
    } else if (c === "]" || c === "}") depth--;
  }
  return false;
}

/** The lines that are lines, up to what a call may write: the runtime part holds an app to the same. */
export function checkedLogs(logs: unknown): AppLogLine[] {
  const kept: AppLogLine[] = [];
  let left = APP_LOG_BYTES;
  for (const line of Array.isArray(logs) ? logs : []) {
    if (!isObject(line)) continue;
    const { level, text, at } = line as unknown as AppLogLine;
    // Past the last date there is, `at` is no time.
    if (!LEVELS.has(level) || typeof text !== "string" || !(Math.abs(at) <= 8.64e15)) continue;
    left -= bytes(text) + APP_LOG_LINE_BYTES;
    if (left < 0) return [...kept, { level: "warn", text: "The rest of this call's log was dropped.", at }];
    kept.push({ level, text, at });
  }
  return kept;
}

/**
 * The reply an app's process wrote, in its own shape: the app's code may have written it in the runtime part's place. So
 * an error goes by one of the platform's codes only where the platform did refuse this call with it. An app cannot say
 * that it was the platform that failed, which would have it run again for nothing (ADR 0402 §14).
 */
export function processReply(text: string, refusals: Refusals): AppAnswer {
  // One more for the reply around the answer's value.
  if (nestsPast(text, APP_ANSWER_DEPTH + 1)) return appFailed("answer_too_large", false, { reason: "depth" });
  let reply: unknown;
  try {
    reply = JSON.parse(text);
  } catch {}
  if (!isObject(reply)) return appFailed("failed", false);
  const logs = checkedLogs(reply.logs);
  if (reply.ok === true) return { ok: true, value: reply.value ?? null, logs };
  const { code, what, appCode, message } = isObject(reply.error) ? reply.error : {};
  if (code === "app_error" && typeof appCode === "string" && typeof message === "string") {
    const own = { appCode: appCode.slice(0, APP_NAME_CHARS), message: message.slice(0, APP_DESCRIPTION_CHARS) };
    return { ok: false, error: { code, ...own, retryable: false }, logs };
  }
  // The app's own schema or approval refused the call (`packages/app/src/serve.ts`): whoever says it, it is no word on
  // the platform.
  const refused =
    code === "invalid_input" || code === "denied"
      ? { code, retryable: false }
      : typeof code === "string"
        ? refusals.get(code)
        : undefined;
  if (!refused) return { ...appFailed("failed", false), logs };
  // Which of several refusals by the same code it was, only the app can tell.
  return { ok: false, error: { ...refused, ...(typeof what === "string" && { what: what.slice(0, 200) }) }, logs };
}

/** Whether it runs apps, by what keeps them off each other's sockets. */
const STATE_OF = { landlock: "on", key: "on", none: "unsupported" } as const;

/** Past the call's own time, how long the App sandbox gets to say so itself. */
const GRACE_MS = 5000;
const STATUS_MS = 3000;
/** A word with the App sandbox while a call runs there: it answers in under a millisecond. */
const HELD_MS = 3000;
/** Time for a connection to the App sandbox: one packet may be lost, and asked for again after a second. */
const CONNECT_MS = 2000;
/** One connection that was taken stands for every call of the next second. */
const THERE_MS = 1000;

/**
 * Whether anything takes a connection at `url`. Asked before a call: a stopped container, or a computer that is off,
 * refuses nothing, and `fetch` would wait for it as long as the call may take.
 */
function takesConnections(url: string): Promise<boolean> {
  const { protocol, hostname, port } = new URL(url);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const socket = connect({
    host: hostname.replace(/^\[|\]$/g, ""),
    port: Number(port || (protocol === "https:" ? 443 : 80)),
  });
  const timer = setTimeout(() => resolve(false), CONNECT_MS);
  socket.on("connect", () => resolve(true));
  socket.on("error", () => resolve(false));
  return promise.finally(() => {
    clearTimeout(timer);
    socket.destroy();
  });
}

/** `body` until its call is `over`, and then nothing more of it. That is no error: whoever read it is gone. */
function whileRunning(body: ReadableStream<Uint8Array>, over: AbortSignal): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let left = false;
  const leave = (reason: unknown) => {
    left = true;
    reader.cancel(reason).catch(() => {});
  };
  return new ReadableStream({
    start(stream) {
      const end = () => {
        if (left) return;
        leave(over.reason);
        stream.close();
      };
      over.addEventListener("abort", end, { once: true });
    },
    async pull(stream) {
      let read: Awaited<ReturnType<typeof reader.read>>;
      try {
        read = await reader.read();
      } catch (error) {
        // It broke off: as such to whoever reads it, and nothing is left for the end of the call to close.
        if (!left) stream.error(error);
        left = true;
        return;
      }
      if (left) return;
      if (read.value) stream.enqueue(read.value);
      if (!read.done) return;
      left = true;
      stream.close();
    },
    cancel: leave,
  });
}

/** One call as this process keeps it while it runs. */
interface RunningCall {
  ask: AppCall["ask"];
  program: () => Promise<Response>;
  over: AbortSignal;
  refusals: Refusals;
  /** Tells each of its sockets why its code is done with it. */
  sockets: Set<(why: AppSocketOver) => void>;
}

/** Why the sockets of a call are closed, by what it came to. `wasStopped`: it was told to stop, or given up. */
export function overOf(kind: AppCallKind, answer: AppAnswer | null, wasStopped: boolean): AppSocketOver {
  const failure = answer && !answer.ok ? answer.error : null;
  if (failure?.code === "unreachable" || failure?.reason === "suspended") return "app_ended";
  if (wasStopped) return kind === "listener" ? "generation_retired" : "call_ended";
  return answer ? "call_ended" : "app_ended";
}

export interface AppSandboxOptions {
  /** The App sandbox's address (`APP_SANDBOX_URL`). */
  url: string;
  /**
   * The address it reaches this process at (`APP_SANDBOX_CALLBACK_URL`), whose next port takes the code's WebSockets.
   * Unset: the address this process calls from, on two ports the system picks.
   */
  callbackUrl?: string;
  /** The interface the listener for the code's requests binds to. */
  hostname?: string;
  /** Hears why calls got no answer from the App sandbox, for the log: their own `unreachable` doesn't say. */
  onFailure?: SayCause;
  /** The npm registry's address (`APPS_NPM_REGISTRY`). Null, or left out: apps bring no npm packages. */
  npmRegistry?: string | null;
}

export function createAppSandbox({
  url,
  callbackUrl,
  hostname,
  onFailure,
  npmRegistry = null,
}: AppSandboxOptions): AppSandbox {
  const failed = tellCauses(onFailure ?? (() => {}));
  let asked: { at: number; there: Promise<boolean> } | undefined;
  /** Asked once for all the calls of a second: each connection closed from this side keeps one of its ports for a minute. */
  const isThere = () => {
    if (!asked || performance.now() - asked.at > THERE_MS)
      asked = { at: performance.now(), there: takesConnections(url) };
    return asked.there;
  };
  /** The calls in flight, by ticket. A ticket is good for as long as its call and names nothing by itself. */
  const calls = new Map<string, RunningCall>();
  /** The builds in flight, the same way: a build's ticket is in the address its installer is told. */
  const builds = new Map<string, NpmMirror>();

  /** Asks or tells the App sandbox what a call is handed whole. */
  const held = async (message: HeldMessage) => {
    const res = await fetch(new URL("/held", url).href, {
      method: "POST",
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(HELD_MS),
    });
    if (res.status === 200) throw new AppRefusal((await res.json()) as AppFailure);
    if (res.status !== 204) throw new Error(`the App sandbox answered ${res.status} to what a call holds`);
  };

  /** Where the App sandbox can't be told, the call is over with the grace all the same. */
  const tellToStop = (ticket: string, reason: AppStopReason) =>
    void fetch(new URL("/stop", url).href, {
      method: "POST",
      body: JSON.stringify({ ticket, reason } satisfies StopMessage),
      signal: AbortSignal.timeout(HELD_MS),
    }).then(
      ({ status }) => status !== 204 && failed(`stop_${status}`),
      (error) => failed(causeOf(error)),
    );

  /** What a call's code asked for, as its `ask` answers it. */
  const answerCall = (call: RunningCall, ticket: string, req: Request) => {
    const target = new URL(req.url);
    target.protocol = req.headers.get("x-forwarded-proto") ?? "http";
    const headers = withoutInternal(req.headers);
    headers.delete("x-forwarded-proto");
    return answerAsk(
      call.ask,
      new Request(target.href, {
        method: req.method,
        headers,
        body: req.body,
        redirect: "manual",
        signal: AbortSignal.any([req.signal, call.over]),
      }),
      answerWhole(
        () => held({ ticket }),
        (bytes) => held({ ticket, bytes }),
      ),
      call.refusals,
    );
  };

  const given = callbackUrl ? Number(new URL(callbackUrl).port || 80) : 0;
  const sockets = listenForSockets({
    hostname,
    port: given && given + 1,
    async open(req) {
      const ticket = req.headers.get(TICKET_HEADER) ?? "";
      const call = calls.get(ticket);
      const answer = call ? await answerCall(call, ticket, req) : dialledLate();
      if (!call || !(answer instanceof AppSocketAnswer)) {
        answer.headers.set("connection", "close");
        return answer;
      }
      const until = (tell: (why: AppSocketOver) => void) =>
        void (call.over.aborted ? tell("call_ended") : call.sockets.add(tell));
      return { answer, until };
    },
  });
  /** 0 where it couldn't listen: apps go on without sockets. */
  const socketsPort = sockets.port.catch((error) => {
    failed(`sockets: ${causeOf(error)}`);
    return 0;
  });

  const listener = Bun.serve({
    hostname,
    port: given,
    // A request waits as long as its call does.
    idleTimeout: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      const [, building = "", path = ""] = /^\/npm\/([\w-]+)\/(.+)$/.exec(pathname) ?? [];
      const mirror = req.headers.has(TICKET_HEADER) ? undefined : builds.get(building);
      // Its own address is the one the installer wrote: the App sandbox may know this server by another name.
      if (mirror)
        return mirror.answer(path, `http://${req.headers.get("host")}/npm/${building}/`, req.headers.get("accept"));
      const ticket = req.headers.get(TICKET_HEADER) ?? "";
      const call = calls.get(ticket);
      if (!call) return new Response(null, { status: 403, headers: { connection: "close" } });
      if (req.headers.has(PROGRAM_HEADER)) return call.program();
      const answer = await answerCall(call, ticket, req);
      // One request per connection: the next one on it could belong to a call of another server process.
      answer.headers.set("connection", "close");
      return answer.body && !call.over.aborted ? new Response(whileRunning(answer.body, call.over), answer) : answer;
    },
    error: () => new Response(null, { status: 502, headers: { connection: "close" } }),
  });
  const callback = callbackUrl ?? `:${listener.port}`;

  /** Null: it couldn't be asked, or its answer broke off. */
  const post = async (message: CallMessage, refusals: Refusals, signals: AbortSignal[]) => {
    try {
      if (await isThere()) return await send(message, refusals, AbortSignal.any(signals));
      failed("no_connection");
    } catch (error) {
      if (signals.some(({ aborted }) => aborted)) return null;
      failed(causeOf(error));
    }
    // The next call asks again whether it is there.
    asked = undefined;
    return null;
  };
  const send = async (message: CallMessage, refusals: Refusals, signal: AbortSignal): Promise<AppAnswer> => {
    // On connections that are kept: a server that opened one for each call would be out of ports after 28,232 in a minute.
    // When one breaks Bun sends nothing twice that is a POST.
    const res = await fetch(new URL("/call", url).href, {
      method: "POST",
      body: JSON.stringify(message),
      headers: { "content-type": "application/json" },
      signal,
      timeout: false,
    } as BunFetchRequestInit);
    const from = res.headers.get(REPLY_HEADER) as ReplyFrom | null;
    if (from !== "process" && from !== "supervisor") {
      await res.body?.cancel();
      throw Object.assign(new Error("what answered is no App sandbox"), { code: `not_an_app_sandbox_${res.status}` });
    }
    const body = await readCapped(res, REPLY_BYTES);
    if (!body) return appFailed("answer_too_large", false);
    const text = new TextDecoder().decode(body);
    if (from === "supervisor") return JSON.parse(text) as AppAnswer;
    const refused = res.headers.get(REFUSED_HEADER);
    if (refused) {
      const failure = JSON.parse(refused) as AppFailure;
      refusals.set(failure.code, failure);
    }
    const reply = processReply(text, refusals);
    const stopped = res.headers.get(STOP_HEADER);
    if (!stopped || (stopped === "cancelled" && reply.ok)) return reply;
    return { ...appFailed("stopping", true, { reason: stopped }), logs: reply.logs };
  };

  const postBuild = async ({ orgId, appId, byPlatform, files }: AppBuild, ticket: string, signal: AbortSignal) => {
    const listed = files.map(({ path, data }) => ({ name: path, size: data.byteLength }));
    const res = await fetch(new URL("/build", url).href, {
      method: "POST",
      body: written({ orgId, appId, byPlatform, ticket, callback, files: listed } satisfies BuildMessage, files),
      signal,
      keepalive: false,
      timeout: false,
    } as BunFetchRequestInit);
    if (!res.ok || !res.body) throw new Error(`the App sandbox answered ${res.status} to a build`);
    return readBuilt(new Incoming(res.body));
  };

  const endAtOnce = async (message: SuspendMessage) => {
    try {
      const res = await fetch(new URL("/suspend", url).href, {
        method: "POST",
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(STATUS_MS),
        keepalive: false,
      } as BunFetchRequestInit);
      if (res.status !== 204) failed(`suspend_${res.status}`);
      return res.status === 204;
    } catch (error) {
      failed(causeOf(error));
      return false;
    }
  };

  return {
    build: (build) =>
      withBuildChecks(build, npmRegistry, async (mirror) => {
        const ticket = crypto.randomUUID() + crypto.randomUUID();
        builds.set(ticket, mirror);
        try {
          if (!(await takesConnections(url)))
            throw Object.assign(new Error("nothing is there"), { code: "no_connection" });
          const signals = [AbortSignal.timeout(BUILD_ANSWER_MS), ...(build.signal ? [build.signal] : [])];
          return await postBuild(build, ticket, AbortSignal.any(signals));
        } catch (error) {
          build.signal?.throwIfAborted();
          failed(causeOf(error));
          return { reply: { ok: false, error: { code: "unreachable", retryable: true } }, files: new Map() };
        } finally {
          builds.delete(ticket);
        }
      }),

    call: (call) =>
      withCallLimits(call, async (request, timeoutMs) => {
        const ticket = crypto.randomUUID() + crypto.randomUUID();
        const over = new AbortController();
        const refusals: Refusals = new Map();
        /** What reading the program threw, the engine's own to hear. */
        let unread: { error: unknown } | undefined;
        const program = async () => {
          try {
            return Response.json(await call.program(), { headers: { connection: "close" } });
          } catch (error) {
            unread = { error };
            return new Response(null, { status: 500, headers: { connection: "close" } });
          }
        };
        const its = new Set<(why: AppSocketOver) => void>();
        calls.set(ticket, { ask: call.ask, program, over: over.signal, refusals, sockets: its });
        const signals = [
          ...(call.signal ? [call.signal] : []),
          ...(timeoutMs === null ? [] : [AbortSignal.timeout(timeoutMs + GRACE_MS)]),
        ];
        const { version, kind } = call;
        const cut = new AbortController();
        const { heard, end } = onStop(call.stop, (reason) => {
          tellToStop(ticket, reason);
          return setTimeout(() => cut.abort(), stopMs(reason) + GRACE_MS);
        });
        let reply: AppAnswer | null = null;
        try {
          const message = { version, kind, ticket, callback, sockets: await socketsPort, timeoutMs, request };
          reply = await post(message, refusals, [...signals, cut.signal]);
          call.signal?.throwIfAborted();
          if (unread && !reply?.ok) throw unread.error;
          const stopped = heard();
          return reply ?? (stopped ? stoppedCall(stopped) : appFailed("unreachable", true));
        } finally {
          end();
          calls.delete(ticket);
          over.abort();
          const why = overOf(kind, reply, heard() !== null || call.signal?.aborted === true);
          for (const tell of its) tell(why);
        }
      }),

    async retire(appId, keep) {
      try {
        const res = await fetch(new URL("/retire", url).href, {
          method: "POST",
          body: JSON.stringify({ appId, keep: [...keep] } satisfies RetireMessage),
          signal: AbortSignal.timeout(STATUS_MS),
          keepalive: false,
        } as BunFetchRequestInit);
        if (res.status !== 204) failed(`retire_${res.status}`);
      } catch (error) {
        failed(causeOf(error));
      }
    },

    suspend: (orgIds) => endAtOnce({ orgIds: [...orgIds] }),
    endApp: (appId) => endAtOnce({ orgIds: [], appIds: [appId] }),

    async used(kept) {
      try {
        const res = await fetch(new URL("/used", url).href, {
          method: "POST",
          body: JSON.stringify(kept),
          signal: AbortSignal.timeout(STATUS_MS),
          keepalive: false,
        } as BunFetchRequestInit);
        // One of an earlier release of this server's keeps no such count.
        if (res.status === 200) return (await res.json()) as UsedBatch;
        failed(`used_${res.status}`);
      } catch (error) {
        failed(causeOf(error));
      }
      return null;
    },

    async status() {
      try {
        const res = await fetch(new URL("/status", url).href, {
          signal: AbortSignal.timeout(STATUS_MS),
          keepalive: false,
        } as BunFetchRequestInit);
        const facts = (await res.json()) as SandboxFacts;
        const { kernel, landlockAbi, sockets, runtime, processes, vanished, killed } = facts;
        if (!(sockets in STATE_OF)) return { state: "unreachable" };
        return { state: STATE_OF[sockets], kernel, landlockAbi, sockets, runtime, processes, vanished, killed };
      } catch {
        return { state: "unreachable" };
      }
    },

    async close() {
      await sockets.close();
      await listener.stop(true);
    },
  };
}
