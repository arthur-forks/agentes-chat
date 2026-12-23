/**
 * What a build puts in place of `node-fetch`, `node-fetch-native`, `cross-fetch` and `isomorphic-fetch` (ADR 0402 §12):
 * the runtime's own `fetch`, as those packages hand it out. The packages themselves go through `node:http`, where the
 * runtime differs from Node, and a library on top of them then reads wrong answers with no error.
 *
 * Kept of `node-fetch`: its two error classes, a body that is a stream of the oldest kind (the npm package `form-data`),
 * and an answer whose body is a Node stream, with `buffer()` and `headers.raw()`. Not kept: a `user-agent` and an `accept`
 * of its own, the options `size`, `timeout` and `agent`, and `redirect: "error"`, which is a `TypeError`.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { PlatformError } from "../runtime.js";

class FetchBaseError extends Error {
  constructor(message, type) {
    super(message);
    this.type = type;
  }
}
export class FetchError extends FetchBaseError {
  constructor(message, type, system) {
    super(message, type);
    this.name = "FetchError";
    if (!system) return;
    this.code = this.errno = system.code;
    this.erroredSysCall = system.syscall;
  }
}
export class AbortError extends FetchBaseError {
  constructor(message, type = "aborted") {
    super(message, type);
    this.name = "AbortError";
  }
}
export const isRedirect = (code) => [301, 302, 303, 307, 308].includes(code);
export const { Headers, Response, FormData, Blob, File, AbortController } = globalThis;
export const blobFromSync = (path, type = "") => new Blob([readFileSync(path)], { type });
export const fileFromSync = (path, type = "") => new File([readFileSync(path)], basename(path), { type });
export const blobFrom = async (path, type) => blobFromSync(path, type);
export const fileFrom = async (path, type) => fileFromSync(path, type);

/** The runtime takes a stream of the oldest kind for no body, and sends the text "[object FormData]". */
function sendable(init) {
  const body = init?.body;
  if (typeof body?.pipe !== "function") return init;
  if (Symbol.asyncIterator in body) return { ...init, duplex: "half" };
  const headers = new Headers(init.headers);
  if (typeof body.getBoundary === "function" && !headers.has("content-type"))
    headers.set("content-type", `multipart/form-data;boundary=${body.getBoundary()}`);
  const through = new PassThrough();
  body.on("error", (error) => through.destroy(error));
  body.pipe(through);
  return { ...init, headers, body: through, duplex: "half" };
}

export class Request extends globalThis.Request {
  constructor(input, init) {
    super(input, sendable(init));
  }
}

async function* chunksOf(body) {
  for await (const chunk of body) yield Buffer.from(chunk);
}

/** The runtime's own answer, with what `node-fetch` has on one besides. */
function answered(response) {
  const { body, headers } = response;
  const clone = response.clone.bind(response);
  let stream;
  Object.defineProperties(response, {
    // Takes hold of the answer once it is read and not before, so that `json()` works after a look at `body`.
    body: {
      configurable: true,
      get: () => (stream ??= body && Readable.from(chunksOf(body), { objectMode: false })),
    },
    clone: { configurable: true, value: () => answered(clone()) },
    buffer: { configurable: true, value: async () => Buffer.from(await response.arrayBuffer()) },
  });
  const raw = () =>
    Object.fromEntries(
      [...headers].map(([name, value]) => [name, name === "set-cookie" ? headers.getSetCookie() : [value]]),
    );
  Object.defineProperty(headers, "raw", { configurable: true, value: raw });
  return response;
}

export async function fetch(input, init) {
  try {
    return answered(await globalThis.fetch(input, sendable(init)));
  } catch (error) {
    // What the platform refused keeps its code.
    if (error instanceof PlatformError) throw error;
    if (error?.name === "AbortError" || init?.signal?.aborted) throw new AbortError("The operation was aborted.");
    // A wrong argument, and no call that failed.
    if (error instanceof TypeError && error.cause === undefined) throw error;
    const why = error?.cause ?? error;
    const address = input instanceof globalThis.Request ? input.url : String(input);
    throw new FetchError(`request to ${address} failed, reason: ${why?.message}`, "system", why);
  }
}
// Version 2 of `node-fetch` is this one function, with everything else on it.
Object.assign(fetch, { isRedirect, Promise, Headers, Request, Response, FetchError, AbortError });
export default fetch;
