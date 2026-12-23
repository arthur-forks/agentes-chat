/**
 * The gap: an answer of the runtime's `node:http` has an empty `rawHeaders` while its `headers` are there. A package that
 * reads the raw list sees an answer with no headers, and nothing throws: `node-fetch` 3 left JSON as text.
 *
 * The probe: each answer, just before anyone hears of it. One that has its raw list is left alone.
 *
 * What stays: the names are in lower case, in alphabetical order, and a header sent twice is one entry with its values
 * joined, cookies apart (`set-cookie.js`). The way around is to read `headers`.
 *
 * Upstream: not reported yet, and due before a release (ADR 0402 §12).
 */
import http from "node:http";

const { emit } = http.ClientRequest.prototype;
http.ClientRequest.prototype.emit = function (name, ...args) {
  const [answer] = args;
  if (name === "response" && answer?.rawHeaders?.length === 0)
    for (const [key, values] of Object.entries(answer.headers))
      for (const value of [values].flat()) answer.rawHeaders.push(key, value);
  return emit.call(this, name, ...args);
};
