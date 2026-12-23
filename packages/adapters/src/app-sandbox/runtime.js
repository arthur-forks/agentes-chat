/**
 * The runtime part: what stands between a call and an app's own code inside its isolate (ADR 0402 §6). It is a module of
 * the program, loaded before the app's (`main.js`), and speaks the protocol below to whoever calls the process.
 *
 * In:  POST, the ticket in `x-agentes-ticket`, a JSON body `{ kind, name, input, caller }`.
 * Out: JSON, `{ ok: true, value, logs }` or `{ ok: false, error: { code, what?, reason?, retryable }, logs }`.
 *
 * Plain JavaScript with no import but the runtime's own: it is handed over as text, not bundled.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { format } from "node:util";

const TICKET = "x-agentes-ticket";
const REFUSED = "x-agentes-refused";

/** The call the running code belongs to, so what it asks for carries that call's ticket. */
const calls = new AsyncLocalStorage();

/** What the platform refuses: `code` is one of its closed list, never the app's own. */
export class PlatformError extends Error {
  constructor({ code, what, reason, retryable = false }) {
    super(what ? `${code}: ${what}` : code);
    this.name = "PlatformError";
    this.code = code;
    this.what = what;
    this.reason = reason;
    this.retryable = retryable;
  }
}

const runtimeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const call = calls.getStore();
  // Work left over after its call has no ticket, and nobody to ask in the name of.
  if (!call) throw new PlatformError({ code: "failed", reason: "no_call" });
  const request = new Request(input, init);
  request.headers.set(TICKET, call.ticket);
  const response = await runtimeFetch(request);
  const refused = response.headers.get(REFUSED);
  if (refused) throw new PlatformError(JSON.parse(refused));
  return response;
};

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
        lines.push({ level: "warn", text: "The rest of this call's log was dropped.", at: Date.now() });
        return;
      }
      left -= size;
      lines.push({ level, text, at: Date.now() });
    },
  };
}

/** The worker of an app whose module's default export is `app`: `{ call({ kind, name, input, caller }) }`. */
export function serve(app, { logBytes, lineBytes }) {
  return {
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 204 });
      const { lines, log } = logLines(logBytes, lineBytes);
      const answer = await calls.run({ ticket: request.headers.get(TICKET), log }, async () => {
        try {
          const value = await app.call(await request.json());
          // Turned into text here, so that what has no JSON fails as the app's code and not as the platform's.
          return `{"ok":true,"value":${JSON.stringify(value) ?? "null"}`;
        } catch (error) {
          if (error instanceof PlatformError) {
            const { code, what, reason, retryable } = error;
            return `{"ok":false,"error":${JSON.stringify({ code, what, reason, retryable })}`;
          }
          log("error", error instanceof Error ? (error.stack ?? String(error)) : format(error));
          return `{"ok":false,"error":{"code":"failed","retryable":false}`;
        }
      });
      return new Response(`${answer},"logs":${JSON.stringify(lines)}}`, {
        headers: { "content-type": "application/json" },
      });
    },
  };
}
