/** One Version's process in the tests' fake (`app-sandbox-fake.ts`): a Bun worker with an app's program in it. */
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { Readable, Writable } from "node:stream";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { STOP_HEADER, TICKET_HEADER } from "./protocol";

/** `load`: the program's main module. `stop`: a call is told to. Else a call, or the
 * answer to something its code asked for: its head, then its body as it comes, until `null` or until it breaks off. */
export type ToWorker =
  | { load: string }
  | { call: number; stop: string }
  | { call: number; request: string }
  | { call: number; answer: number; status: number; headers: [string, string][]; body: boolean }
  | { call: number; of: number; piece: Uint8Array | "broken" | null }
  | { call: number; socket: number; protocol: string | null }
  | { call: number; socket: number; does: SocketDoes };
/** What one side of a WebSocket tells the other: it closes, it has taken so many bytes, or it sends a message. */
export type SocketDoes = { closed: [code: number, reason: string] } | { took: number } | { says: string | Uint8Array };
export interface AskMessage {
  call: number;
  ask: number;
  url: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}
export type FromWorker =
  | { call: number; reply: string }
  | { call: number; broken: string }
  | { call: number; unread: number }
  | { call: number; socket: number; does: SocketDoes }
  | AskMessage;

declare const self: Worker & { fetch: unknown };

const send = (message: FromWorker) => self.postMessage(message);
const waiting = new Map<number, (response: Response) => void>();
const bodies = new Map<number, ReadableStreamDefaultController<Uint8Array>>();
let asks = 0;
let program: Promise<{ default: { fetch(request: Request): Promise<Response> } }>;

/** Of a redirect that is followed: the fetch standard's. */
const HOPS = 20;
const isRedirect = (status: number) => [301, 302, 303, 307, 308].includes(status);

/** The runtime's own socket, as an answer to an `Upgrade` carries it, with what sets it apart from any other's. */
class RuntimeSocket extends EventTarget {
  binaryType: "blob" | "arraybuffer" = "blob";
  readonly protocol = "";
  readyState = 1;
  bufferedAmount = 0;
  /** Null once it was accepted. */
  private early: SocketDoes[] | null = [];
  constructor(private readonly tell: (does: SocketDoes) => void) {
    super();
  }
  accept() {
    const early = this.early ?? [];
    this.early = null;
    // Its events come later than the code that accepts it.
    for (const does of early) setTimeout(() => this.hear(does));
  }
  send(data: string | ArrayBuffer | ArrayBufferView) {
    if (this.readyState > 1) throw new TypeError("Can't call WebSocket send() after close().");
    const says =
      typeof data === "string"
        ? data
        : new Uint8Array(
            ArrayBuffer.isView(data)
              ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
              : data.slice(0),
          );
    this.bufferedAmount += Buffer.byteLength(says);
    this.tell({ says });
  }
  close(code = 1005, reason = "") {
    if (this.readyState > 1) return;
    this.readyState = 2;
    this.tell({ closed: [code, reason] });
  }
  hear(does: SocketDoes) {
    if (this.early) return void this.early.push(does);
    if ("took" in does) {
      this.bufferedAmount -= does.took;
      return;
    }
    if ("says" in does) {
      const { says } = does;
      this.tell({ took: Buffer.byteLength(says) });
      const bytes = typeof says === "string" ? says : (says.slice().buffer as ArrayBuffer);
      const data = typeof bytes !== "string" && this.binaryType === "blob" ? new Blob([bytes]) : bytes;
      this.dispatchEvent(new MessageEvent("message", { data }));
      return;
    }
    const [code, reason] = does.closed;
    const isCut = code === 1006;
    if (!isCut) this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code, reason: isCut ? "WebSocket disconnected" : reason }));
    if (!isCut) this.dispatchEvent(new ErrorEvent("error", { message: "Network connection lost." }));
  }
}
const sockets = new Map<number, RuntimeSocket>();
const DECODE: Record<string, (data: Uint8Array) => Uint8Array> = { gzip: gunzipSync, br: brotliDecompressSync };

/** As the App sandbox's runtime does it: it follows a redirect itself, a request for each hop, and decodes the answer. */
self.fetch = async (request: Request) => {
  const method = request.method;
  const body = request.body ? await request.arrayBuffer() : null;
  let at = { url: request.url, method, headers: new Headers(request.headers), body };
  for (let hop = 0; ; hop++) {
    const { signal } = request;
    const response = await hopOf(new Request(at.url, { ...at, signal, redirect: "manual" }));
    const to = response.headers.get("location");
    if (!isRedirect(response.status) || !to || request.redirect === "manual") return decoded(response);
    if (request.redirect === "error" || hop === HOPS) throw new TypeError("Too many redirects");
    const url = new URL(to, at.url).href;
    const headers = new Headers(at.headers);
    if (new URL(url).origin !== new URL(at.url).origin) headers.delete("authorization");
    const isGet = response.status === 303 || (response.status < 303 && at.method === "POST");
    at = isGet ? { url, method: "GET", headers, body: null } : { ...at, url, headers };
  }
};

async function decoded(response: Response): Promise<Response> {
  const decode = DECODE[response.headers.get("content-encoding") ?? ""];
  if (!decode || !response.body) return response;
  return new Response(decode(await response.bytes()) as Uint8Array<ArrayBuffer>, response);
}

/** The runtime part puts the ticket of the running call on every request: here it is the call's number. */
const hopOf = async (request: Request) => {
  request.signal.throwIfAborted();
  const headers = [...request.headers].filter(([name]) => name !== TICKET_HEADER) as [string, string][];
  const body = request.body ? await request.arrayBuffer() : null;
  const call = Number(request.headers.get(TICKET_HEADER));
  const ask = ++asks;
  const { promise, resolve, reject } = Promise.withResolvers<Response>();
  waiting.set(ask, resolve);
  const given = () => {
    reject(request.signal.reason);
    bodies.get(ask)?.error(request.signal.reason);
    bodies.delete(ask);
    send({ call, unread: ask });
  };
  request.signal.addEventListener("abort", given, { once: true });
  send({ call, ask, url: request.url, method: request.method, headers, body });
  return promise;
};

/**
 * As the App sandbox's runtime does it: a request of `node:http`'s and `node:https`'s is one of `fetch`'s. Bun's own would
 * go out to the network, past the test's stand-ins.
 */
class FetchedRequest extends Writable {
  private readonly parts: Uint8Array[] = [];
  private readonly headers: Headers;
  private readonly over = new AbortController();
  constructor(
    private readonly url: URL,
    private readonly options: http.RequestOptions,
    onAnswer?: (answer: unknown) => void,
  ) {
    super();
    const given = Object.entries(options.headers ?? {}).filter(([, value]) => value !== undefined);
    this.headers = new Headers(given.flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)])));
    options.signal?.addEventListener("abort", () => this.destroy(options.signal?.reason), { once: true });
    if (onAnswer) this.once("response", onAnswer);
  }
  setHeader = (name: string, value: string) => void this.headers.set(name, value);
  getHeader = (name: string) => this.headers.get(name) ?? undefined;
  setTimeout = () => this;
  override _write(part: Uint8Array, _: string, done: () => void) {
    this.parts.push(part);
    done();
  }
  override _final(done: () => void) {
    done();
    const { method = "GET" } = this.options;
    const body = this.parts.length > 0 ? Buffer.concat(this.parts) : null;
    const { signal } = this.over;
    globalThis.fetch(this.url.href, { method, headers: this.headers, body, signal, redirect: "manual" }).then(
      (answer) => {
        const body = answer.body ? Readable.fromWeb(answer.body as never) : Readable.from([]);
        const headers = Object.fromEntries(answer.headers);
        const about = { statusCode: answer.status, statusMessage: answer.statusText, headers };
        this.emit("response", Object.assign(body, about, { rawHeaders: Object.entries(headers).flat() }));
      },
      (error) => this.destroy(error),
    );
  }
  override _destroy(error: Error | null, done: (error: Error | null) => void) {
    if (error) this.over.abort(error);
    done(error);
  }
}
for (const [module, protocol] of [
  [http, "http:"],
  [https, "https:"],
] as const) {
  const request = (first: string | URL | http.RequestOptions, ...rest: unknown[]) => {
    const onAnswer = rest.find((one) => typeof one === "function") as ((answer: unknown) => void) | undefined;
    const isAddress = typeof first === "string" || first instanceof URL;
    const options = (isAddress ? (typeof rest[0] === "object" ? rest[0] : {}) : first) as http.RequestOptions;
    const { hostname, host, port, path = "/" } = options;
    const url = isAddress ? first : `${protocol}//${hostname ?? host}${port ? `:${port}` : ""}${path}`;
    return new FetchedRequest(new URL(url), options ?? {}, onAnswer);
  };
  const get = (...given: Parameters<typeof request>) => request(...given).end();
  Object.assign(module, { request, get });
}
syncBuiltinESMExports();

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if ("load" in data) {
    program = import(data.load);
    program.catch(() => {});
    return;
  }
  if ("answer" in data) {
    const { status, headers } = data;
    const body = new ReadableStream<Uint8Array>({
      start: (stream) => void bodies.set(data.answer, stream),
      cancel() {
        if (bodies.delete(data.answer)) send({ call: data.call, unread: data.answer });
      },
    });
    waiting.get(data.answer)?.(new Response(data.body ? body : null, { status, headers }));
    waiting.delete(data.answer);
    return;
  }
  if ("protocol" in data) {
    const { call, socket: of, protocol } = data;
    const socket = new RuntimeSocket((does) => send({ call, socket: of, does }));
    sockets.set(of, socket);
    const headers = { ...(protocol !== null && { "sec-websocket-protocol": protocol }) };
    waiting.get(of)?.(Object.assign(new Response(null, { headers }), { webSocket: socket }));
    waiting.delete(of);
    return;
  }
  if ("does" in data) {
    sockets.get(data.socket)?.hear(data.does);
    if ("closed" in data.does) sockets.delete(data.socket);
    return;
  }
  if ("piece" in data) {
    const body = bodies.get(data.of);
    if (data.piece instanceof Uint8Array) return body?.enqueue(data.piece);
    bodies.delete(data.of);
    if (data.piece === "broken") body?.error(new TypeError("terminated"));
    else body?.close();
    return;
  }
  if ("stop" in data) {
    const headers = { [TICKET_HEADER]: String(data.call), [STOP_HEADER]: data.stop };
    await (await program).default.fetch(new Request("http://app/", { method: "POST", headers }));
    return;
  }
  const { call, request } = data;
  let worker: Awaited<typeof program>["default"];
  try {
    worker = (await program).default;
  } catch (error) {
    return send({ call, broken: String(error) });
  }
  const headers = { [TICKET_HEADER]: String(call) };
  const response = await worker.fetch(new Request("http://app/", { method: "POST", headers, body: request }));
  send({ call, reply: await response.text() });
};
