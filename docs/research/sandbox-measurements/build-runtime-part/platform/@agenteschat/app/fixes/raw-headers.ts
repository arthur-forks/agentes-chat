// The gap: an answer of the Workers runtime's `node:http` has an empty `rawHeaders` while `headers` is filled. A
// package that reads the raw list sees an answer with no headers, and nothing throws (`node-fetch` 3 under
// `googleapis` left JSON as text).
// There is no probe at load: no answer exists yet. The check is made for each answer, just before anyone hears of
// it, and an answer that has its raw list is left alone.
// What it cannot give back: the names as the service wrote them (they are lower-case), their order (they are in
// alphabetical order), and a header sent more than once (it is one entry, its values joined).
// Upstream: a difference from Node in workerd's node:http, to be reported there.
import http from "node:http";
import { acted as record } from "./acted";
export const acted = { answers: 0 };
record["raw-headers"] = acted;
type Answer = { headers?: Record<string, string | string[] | undefined>; rawHeaders?: string[] };
const proto = http.ClientRequest?.prototype as unknown as { emit(name: string, ...args: unknown[]): boolean } | undefined;
if (proto) {
  const emit = proto.emit;
  Object.defineProperty(proto, "emit", { configurable: true, writable: true, value: function (this: unknown, name: string, ...args: unknown[]) {
    if (name === "response") {
      const answer = args[0] as Answer | undefined;
      if (answer && Array.isArray(answer.rawHeaders) && answer.rawHeaders.length === 0) {
        for (const [key, value] of Object.entries(answer.headers ?? {})) for (const one of [value].flat()) if (one !== undefined) answer.rawHeaders.push(key, one);
        if (answer.rawHeaders.length) acted.answers++;
      }
    }
    return emit.call(this, name, ...args);
  } });
}
