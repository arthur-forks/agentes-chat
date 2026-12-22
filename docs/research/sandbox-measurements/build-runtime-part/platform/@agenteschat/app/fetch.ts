// The global `fetch`, made to throw a `PlatformError` where the server refused the call. The server's answer to a
// refused call carries a mark; every other answer is handed over as it came, the same object. It is a Proxy, so the
// function keeps its name, its length and anything set on it.
// The names of the two marks are this measurement's own. The server must take them off a service's own answers.
import { PlatformError } from "./errors";
export const REFUSED = "x-agentes-refused", FAILED = "x-agentes-failed";
const native = globalThis.fetch;
function passOrThrow(answer: Response): Response | Promise<Response> {
  const code = answer.headers.get(REFUSED);
  if (code !== null) return answer.json().catch(() => ({})).then((r) => { throw new PlatformError(code, r as object); });
  // the server dialled and the service did not answer: what Node's own fetch throws then
  const failed = answer.headers.get(FAILED);
  if (failed !== null) { void answer.body?.cancel().catch(() => {}); throw new TypeError("fetch failed", { cause: Object.assign(new Error(failed), { code: failed }) }); }
  return answer;
}
globalThis.fetch = new Proxy(native, { apply: (target, _self, args) => (Reflect.apply(target, undefined, args) as Promise<Response>).then(passOrThrow) });
