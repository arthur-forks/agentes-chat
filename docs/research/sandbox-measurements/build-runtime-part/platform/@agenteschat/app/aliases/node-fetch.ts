// What the build hands out in place of `node-fetch` (and `node-fetch-native`): the runtime's own `fetch`, with the
// package's two error classes kept and thrown where the package throws them. A call the server refused stays a
// `PlatformError`, so its code can be read.
//
// The build makes it in two forms, to see what the difference is worth. The bare form is what the decision asks for:
// the runtime's `fetch` and the two error classes. The fuller form also takes the bodies the package takes and answers
// with the three things the package has and the runtime's answer lacks: a body that is a Node stream, `buffer()` and
// `headers.raw()`.
import { PassThrough, Readable } from "node:stream";
import { PlatformError } from "@agenteschat/app/runtime";
declare const __NODE_FETCH_FULLER__: boolean;
type Form = { pipe(to: PassThrough): unknown; getBoundary?(): string; on(event: string, heard: (e: Error) => void): unknown };
/** An old-style stream (the npm package `form-data` is one) is no body for the runtime, which sends "[object FormData]". */
function taken(init?: RequestInit): RequestInit | undefined {
  const body = init?.body as unknown as Form | undefined;
  if (!body || typeof body.pipe !== "function" || Symbol.asyncIterator in body) return init;
  const headers = new Headers(init!.headers); if (typeof body.getBoundary === "function" && !headers.has("content-type")) headers.set("content-type", `multipart/form-data;boundary=${body.getBoundary()}`);
  const through = new PassThrough(); body.on("error", (e) => through.destroy(e)); body.pipe(through);
  return { ...init, headers, body: through as unknown as BodyInit };
}
function answered(r: Response): Response {
  const web = r.body; let node: Readable | null | undefined;
  Object.defineProperties(r, {
    body: { configurable: true, get: () => (node ??= web && Readable.fromWeb(web as never)) },
    buffer: { configurable: true, value: async () => Buffer.from(await r.arrayBuffer()) },
  });
  Object.defineProperty(r.headers, "raw", { configurable: true, value: () => { const all: Record<string, string[]> = {}; for (const [k, v] of r.headers) all[k] = k === "set-cookie" ? r.headers.getSetCookie() : [v]; return all; } });
  return r;
}
class FetchBaseError extends Error { readonly type: string; constructor(message: string, type: string) { super(message); this.type = type; } get [Symbol.toStringTag]() { return this.name; } }
export class FetchError extends FetchBaseError {
  code?: string; errno?: string; erroredSysCall?: string;
  constructor(message: string, type: string, system?: { code?: string; syscall?: string }) { super(message, type); if (system) { this.code = this.errno = system.code; this.erroredSysCall = system.syscall; } }
}
export class AbortError extends FetchBaseError { constructor(message: string, type = "aborted") { super(message, type); } }
// written out, since a bundler may rename a class
Object.defineProperty(FetchError.prototype, "name", { value: "FetchError", configurable: true, writable: true });
Object.defineProperty(AbortError.prototype, "name", { value: "AbortError", configurable: true, writable: true });
export const isRedirect = (code: number) => [301, 302, 303, 307, 308].includes(code);
export const { Headers, Request, Response, FormData, Blob, File, AbortController } = globalThis;
export async function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try { return __NODE_FETCH_FULLER__ ? answered(await globalThis.fetch(input, taken(init))) : await globalThis.fetch(input, init); } catch (e) {
    const error = e as Error & { cause?: { code?: string } };
    if (error instanceof PlatformError) throw error;
    if (error?.name === "AbortError" || init?.signal?.aborted) throw new AbortError("The operation was aborted.");
    if (error instanceof TypeError && error.cause === undefined) throw error; // a wrong argument, not a failed call
    throw new FetchError(`request to ${input instanceof Request ? input.url : String(input)} failed, reason: ${error?.cause instanceof Error ? error.cause.message : error?.message}`, "system", error?.cause ?? (error as object));
  }
}
// version 2 hands out one function with everything else on it
Object.assign(fetch, { isRedirect, Promise: globalThis.Promise, Headers, Request, Response, FetchError, AbortError });
export default fetch;
