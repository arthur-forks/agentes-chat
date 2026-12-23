/**
 * The gap: in an answer of the runtime's `node:http`, `headers["set-cookie"]` is one text, all cookies joined with
 * commas, where Node always gives a list with a text for each. `headersDistinct` has the same text, in a list.
 *
 * The probe: each answer, just before anyone hears of it. One whose cookies are a list is left alone.
 *
 * What stays: the text is cut where a comma is followed by a name and an equals sign, so the comma of an `Expires` date
 * is kept, and a cookie whose own value holds `,name=` is cut wrongly. RFC 6265 allows no comma in a value.
 *
 * Upstream: not reported yet, and due before a release (ADR 0402 §12).
 */
import http from "node:http";

const { emit } = http.ClientRequest.prototype;
http.ClientRequest.prototype.emit = function (name, ...args) {
  const [answer] = args;
  const joined = answer?.headers?.["set-cookie"];
  if (name === "response" && typeof joined === "string") {
    const cookies = joined.split(/, *(?=[^;,=\s]+=)/);
    answer.headers["set-cookie"] = cookies;
    if (answer.headersDistinct) answer.headersDistinct["set-cookie"] = [...cookies];
  }
  return emit.call(this, name, ...args);
};
