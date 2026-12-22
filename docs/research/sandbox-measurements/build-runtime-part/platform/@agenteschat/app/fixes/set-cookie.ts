// The gap: in the Workers runtime's `node:http` an answer's `headers["set-cookie"]` is one text, all cookies joined
// with commas, where Node always gives a list, one text per cookie. `headersDistinct` has the same text in a list.
// The list is made again by cutting where a comma is followed by a name and an equals sign, so the comma of an
// `Expires` date stays. A cookie whose own value holds `,name=` is cut wrongly; RFC 6265 allows no comma in a value.
// It is a fix of its own, after `raw-headers` in the list so that it acts first and `rawHeaders` gets one entry a cookie.
// Upstream: a difference from Node in workerd's node:http, to be reported there.
import http from "node:http";
import { acted as record } from "./acted";
export const acted = { answers: 0 };
record["set-cookie"] = acted;
type Answer = { headers?: Record<string, unknown>; headersDistinct?: Record<string, unknown> };
const proto = http.ClientRequest?.prototype as unknown as { emit(name: string, ...args: unknown[]): boolean } | undefined;
if (proto) {
  const emit = proto.emit;
  Object.defineProperty(proto, "emit", { configurable: true, writable: true, value: function (this: unknown, name: string, ...args: unknown[]) {
    const answer = name === "response" ? (args[0] as Answer | undefined) : undefined, joined = answer?.headers?.["set-cookie"];
    if (typeof joined === "string") {
      const list = joined.split(/, *(?=[^;,=\s]+=)/);
      answer!.headers!["set-cookie"] = list; if (answer!.headersDistinct) answer!.headersDistinct["set-cookie"] = [...list];
      acted.answers++;
    }
    return emit.call(this, name, ...args);
  } });
}
