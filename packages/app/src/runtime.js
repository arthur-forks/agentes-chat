/**
 * The runtime part: what stands between a call and an app's own code inside its isolate (ADR 0402 §6). It is a module of
 * the program, loaded before the app's (`main.js`), and speaks the protocol below to whoever calls the process.
 *
 * In:  POST, the ticket in `x-agentes-ticket`, a JSON body `{ kind, name, input, caller }`.
 * Out: JSON, `{ ok: true, value, logs }` or `{ ok: false, error: { code, what?, reason?, appCode?, message?, retryable },
 * logs }`.
 *
 * A POST with `x-agentes-stop` is no call: it tells the Listener's copy with that ticket to stop, and why. Anything but a
 * POST is the supervisor's small call, answered 204 as soon as the app's code lets go of the thread (ADR 0402 §10).
 *
 * Plain JavaScript with no import but the runtime's own and `sockets.js` beside it: it is handed over as text, not bundled.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { format } from "node:util";
import { createSockets } from "./sockets.js";

const TICKET = "x-agentes-ticket";
const REFUSED = "x-agentes-refused";
const UNANSWERED = "x-agentes-unanswered";
const STOP = "x-agentes-stop";

/** The call the running code belongs to, so what it asks for carries that call's ticket. */
const calls = new AsyncLocalStorage();

/** What the platform refuses: `code` is one of its closed list, never the app's own. */
export class PlatformError extends Error {
  constructor({ code, what, reason, seconds, retryable = false }) {
    super(what ? `${code}: ${what}` : code);
    this.name = "PlatformError";
    this.code = code;
    this.what = what;
    this.reason = reason;
    this.seconds = seconds;
    this.retryable = retryable;
  }
}

/** What the app refuses in its own words, which reach whoever called: anything else it throws goes to its log alone. */
export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

/** V8's own collection, there by a flag of the App sandbox's (ADR 0402 §9), and not for the app to call. */
const collect = globalThis.gc;
globalThis.gc = undefined;
/** Our own clock, which no body's closing reaches. */
const now = Date.now.bind(Date);
const COLLECT_AFTER = 200;
const COLLECT_EVERY_MS = 250;
let passed = 0;
let collected = 0;
/**
 * Counts a request in or out, and has V8 collect once there were enough. Each leaves objects of the runtime behind, which
 * weigh little to V8 and much to the process: left to itself it keeps those of ten thousand.
 */
function tidy() {
  if (++passed < COLLECT_AFTER || now() - collected < COLLECT_EVERY_MS) return;
  collect?.();
  passed = 0;
  collected = now();
}

/**
 * A Durable function's body runs again from the top after every Step, so it has to go the same way each time. What would
 * lead it another way is refused outside its Steps, as far as it hangs off a global: the clock, chance, timers and the
 * network. The server refuses what the body asks of it whatever happens here (ADR 0405 §1).
 */
function onlyInStep(what) {
  if (!calls.getStore()?.closed) return;
  throw new PlatformError({
    code: "failed",
    reason: "outside_step",
    what: `the body of a Durable function has no use of ${what}: do it in a Step`,
  });
}
const runtimeTimeout = globalThis.setTimeout.bind(globalThis);
/** `holder[name]`, refused in a body where it would answer with something new. */
function closeInBody(holder, name, what) {
  const own = holder?.[name];
  if (typeof own !== "function") return;
  const value = (...args) => {
    onlyInStep(what);
    return own.apply(holder, args);
  };
  Object.defineProperty(holder, name, { value, writable: true, configurable: true });
}
const RuntimeDate = globalThis.Date;
closeInBody(RuntimeDate, "now", "the clock");
closeInBody(globalThis.performance, "now", "the clock");
const temporal = globalThis.Temporal?.Now;
for (const now of ["instant", "plainDateISO", "plainDateTimeISO", "plainTimeISO", "zonedDateTimeISO"])
  closeInBody(temporal, now, "the clock");
closeInBody(Math, "random", "chance");
closeInBody(globalThis.crypto, "randomUUID", "chance");
closeInBody(globalThis.crypto, "getRandomValues", "chance");
for (const timer of ["setTimeout", "setInterval", "setImmediate"]) closeInBody(globalThis, timer, "timers");
globalThis.Date = new Proxy(RuntimeDate, {
  construct(date, args, made) {
    if (args.length === 0) onlyInStep("the clock");
    return Reflect.construct(date, args, made);
  },
  apply(date) {
    onlyInStep("the clock");
    return date();
  },
});
RuntimeDate.prototype.constructor = globalThis.Date;

const runtimeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const call = calls.getStore();
  // Work left over after its call has no ticket, and nobody to ask in the name of.
  if (!call) throw new PlatformError({ code: "failed", reason: "no_call" });
  onlyInStep("the network");
  const request = new Request(input, init);
  request.headers.set(TICKET, call.ticket);
  tidy();
  const response = await runtimeFetch(request);
  const refused = response.headers.get(REFUSED);
  if (refused) throw new PlatformError(JSON.parse(refused));
  const code = response.headers.get(UNANSWERED);
  // As Node's `fetch` says it, which is what libraries look for.
  if (code) throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
  return response;
};

/** Given as the process starts (`serve`), before any code of the app's is called. */
let socketMessageBytes = Number.POSITIVE_INFINITY;
const { openSocket, OutsideSocket } = createSockets({
  PlatformError,
  onlyInStep,
  messageBytes: () => socketMessageBytes,
});
globalThis.WebSocket = OutsideSocket;

for (const level of ["debug", "log", "info", "warn", "error"]) {
  const runtimeLog = console[level].bind(console);
  console[level] = (...args) => {
    const call = calls.getStore();
    if (call) call.log(level === "log" ? "info" : level, format(...args));
    else runtimeLog(...args);
  };
}

const encoder = new TextEncoder();

/** A call's log lines, up to `limit` bytes: each counts for its text and `lineBytes` more. */
function logLines(limit, lineBytes) {
  const lines = [];
  let left = limit;
  return {
    lines,
    log(level, text) {
      if (left <= 0) return;
      const size = encoder.encode(text).byteLength + lineBytes;
      if (size > left) {
        left = 0;
        lines.push({ level: "warn", text: "The rest of this call's log was dropped.", at: now() });
        return;
      }
      left -= size;
      lines.push({ level, text, at: now() });
    },
  };
}

/** How often a Listener's copy sends its log lines on, and how long it waits after it couldn't. */
const LINES_EVERY_MS = 1000;
/**
 * The log of a call that never ends (ADR 0407 §1): its lines go to the platform as they come. What waits is held to a
 * call's limit, and the last of them leave with its answer.
 */
function liveLines(call, { logBytes, lineBytes, platform }) {
  let waiting = logLines(logBytes, lineBytes);
  let timer;
  const flush = async () => {
    const { lines } = waiting;
    waiting = logLines(logBytes, lineBytes);
    try {
      const body = JSON.stringify({ lines });
      const init = { method: "POST", headers: { [TICKET]: call.ticket }, body };
      await runtimeFetch(new Request(`${platform}/listeners/log`, init));
    } catch {
      // The copy is no worse for a line that is missing.
    }
    timer = undefined;
    if (waiting.lines.length > 0) later();
  };
  const later = () => {
    timer ??= runtimeTimeout(flush, LINES_EVERY_MS);
  };
  return {
    log(level, text) {
      waiting.log(level, text);
      later();
    },
    /** What is still here as the call ends. */
    end() {
      clearTimeout(timer);
      return waiting.lines;
    },
  };
}

/** What a Durable function's body and its Steps need of the runtime (`durable.ts`), which an app's code never holds. */
const durableOf = (call) => ({
  PlatformError,
  /** Runs a body: it reaches nothing. `quiet`: it only leads to a Step, and what it logs was logged as its pass ran. */
  closed: (run, { quiet }) => calls.run({ ...call, closed: true, ...(quiet && { log() {} }) }, run),
  /** Resolves once everything that could go on by itself has. */
  turn: (ms = 0) => new Promise((resolve) => runtimeTimeout(resolve, ms)),
});

/** How to tell each call in flight that it has to stop, by ticket. */
const tells = new Map();

/** The worker of an app whose module's default export is `app`: `{ call({ kind, name, input, caller }, { signal }) }`. */
export function serve(app, { logBytes, lineBytes, messageBytes, platform }) {
  socketMessageBytes = messageBytes;
  return {
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 204 });
      const ticket = request.headers.get(TICKET);
      const stop = request.headers.get(STOP);
      if (stop) {
        tells.get(ticket)?.(stop);
        return new Response(null, { status: 204 });
      }
      tidy();
      const asked = await request.json();
      const call = { ticket };
      const { lines, log, end } =
        asked.kind === "listener" ? liveLines(call, { logBytes, lineBytes, platform }) : logLines(logBytes, lineBytes);
      call.log = log;
      const answer = await calls.run(call, async () => {
        // Told through a promise of this call's own: the runtime refuses what another request does to this one's things.
        const { promise: told, resolve: tell } = Promise.withResolvers();
        const stopping = new AbortController();
        tells.set(ticket, tell);
        told.then((reason) => stopping.abort(reason));
        try {
          const given = { signal: stopping.signal, durable: durableOf(call), AppError, openSocket };
          const value = await app.call(asked, given);
          // Turned into text here, so that what has no JSON fails as the app's code and not as the platform's.
          return `{"ok":true,"value":${JSON.stringify(value) ?? "null"}`;
        } catch (error) {
          if (error instanceof PlatformError) {
            const { code, what, reason, retryable } = error;
            return `{"ok":false,"error":${JSON.stringify({ code, what, reason, retryable })}`;
          }
          if (error instanceof AppError) {
            const failure = { code: "app_error", appCode: error.code, message: error.message, retryable: false };
            return `{"ok":false,"error":${JSON.stringify(failure)}`;
          }
          if (error instanceof Error && error.name === "InvalidInput")
            return `{"ok":false,"error":${JSON.stringify({ code: "invalid_input", what: error.what, retryable: false })}`;
          if (error instanceof Error && error.name === "Denied")
            return `{"ok":false,"error":{"code":"denied","retryable":false}`;
          log("error", error instanceof Error ? (error.stack ?? String(error)) : format(error));
          return `{"ok":false,"error":{"code":"failed","retryable":false}`;
        } finally {
          tells.delete(ticket);
        }
      });
      return new Response(`${answer},"logs":${JSON.stringify(end?.() ?? lines)}}`, {
        headers: { "content-type": "application/json" },
      });
    },
  };
}
