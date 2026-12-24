/** One Version's process in the tests' fake (`app-sandbox-fake.ts`): a Bun worker with an app's program in it. */
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { STOP_HEADER, TICKET_HEADER } from "./protocol";

/** `load`: the program's main module. `stop`: a call is told to. Else a call, or the
 * answer to something its code asked for: its head, then its body as it comes, until `null` or until it breaks off. */
export type ToWorker =
  | { load: string }
  | { call: number; stop: string }
  | { call: number; request: string }
  | { call: number; answer: number; status: number; headers: [string, string][]; body: boolean }
  | { call: number; of: number; piece: Uint8Array | "broken" | null };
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
