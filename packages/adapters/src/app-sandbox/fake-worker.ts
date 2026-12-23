/** One Version's process in the tests' fake (`app-sandbox-fake.ts`): a Bun worker with an app's program in it. */
import { TICKET_HEADER } from "./protocol";

/** `load`: the program's main module. Else a call, or the answer to something its code asked for. */
export type ToWorker =
  | { load: string }
  | { call: number; request: string }
  | { call: number; answer: number; status: number; headers: [string, string][]; body: ArrayBuffer | null };
export interface AskMessage {
  call: number;
  ask: number;
  url: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}
export type FromWorker = { call: number; reply: string } | { call: number; broken: string } | AskMessage;

declare const self: Worker & { fetch: unknown };

const send = (message: FromWorker) => self.postMessage(message);
const waiting = new Map<number, (response: Response) => void>();
let asks = 0;
let program: Promise<{ default: { fetch(request: Request): Promise<Response> } }>;

// The runtime part puts the ticket of the running call on every request: here it is the call's number.
self.fetch = async (request: Request) => {
  request.signal.throwIfAborted();
  const headers = [...request.headers].filter(([name]) => name !== TICKET_HEADER) as [string, string][];
  const body = request.body ? await request.arrayBuffer() : null;
  const call = Number(request.headers.get(TICKET_HEADER));
  const ask = ++asks;
  const { promise, resolve, reject } = Promise.withResolvers<Response>();
  waiting.set(ask, resolve);
  request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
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
    waiting.get(data.answer)?.(new Response(data.body, { status: data.status, headers: data.headers }));
    waiting.delete(data.answer);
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
