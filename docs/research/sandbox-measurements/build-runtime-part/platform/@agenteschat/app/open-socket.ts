// The opener behind `ctx.openSocket`. In the Workers runtime a WebSocket with request headers is opened with `fetch`
// and an Upgrade header, and the answer carries the socket. A refusal is thrown by the wrapped `fetch` itself.
import { PlatformError } from "./errors";
export const MESSAGE_LIMIT = 8 * 1024 * 1024;
export type OpenInit = { headers?: HeadersInit; protocols?: string | string[] };
const encoder = new TextEncoder(), room = new Uint8Array(64 * 1024);
/** The size of a text in UTF-8, without making a copy of it. Stops counting once it is past the limit. */
function bytesOf(text: string): number {
  if (text.length * 3 <= MESSAGE_LIMIT || text.length > MESSAGE_LIMIT) return text.length; // cannot be over, or is
  let bytes = 0;
  for (let from = 0; from < text.length && bytes <= MESSAGE_LIMIT; ) {
    let part = text.slice(from, from + 21_000);
    // a pair of surrogates is not cut in two
    const last = part.charCodeAt(part.length - 1);
    if (last >= 0xd800 && last <= 0xdbff && from + part.length < text.length) part = part.slice(0, -1);
    bytes += encoder.encodeInto(part, room).written; from += part.length;
  }
  return bytes;
}
const sizeOf = (data: unknown) => typeof data === "string" ? bytesOf(data) : data instanceof Blob ? data.size : ((data as ArrayBuffer | ArrayBufferView)?.byteLength ?? bytesOf(String(data)));

export async function openSocket(url: string | URL, init: OpenInit = {}): Promise<WebSocket> {
  const address = new URL(String(url)); const headers = new Headers(init.headers); headers.set("Upgrade", "websocket");
  const protocols = init.protocols === undefined ? [] : [init.protocols].flat();
  if (protocols.length) headers.set("Sec-WebSocket-Protocol", protocols.join(", "));
  const answer = (await fetch(address.href.replace(/^ws/i, "http"), { headers })) as Response & { webSocket?: (WebSocket & { accept(): void }) | null };
  const socket = answer.webSocket;
  if (!socket) { await answer.body?.cancel().catch(() => {}); throw new PlatformError("handshake_failed", { what: address.host, reason: "status", status: answer.status }); }
  const own = (name: string, value: unknown) => Object.defineProperty(socket, name, { value, configurable: true, writable: name === "send" });
  // a socket that came from `fetch` says nothing of the protocol the service chose or of its address; the answer does
  if (!socket.protocol) own("protocol", answer.headers.get("sec-websocket-protocol") ?? "");
  if (!socket.url) own("url", address.href);
  // the runtime sends an `error` after most closings it did not start itself. These two are the socket's first
  // listeners, so the second can keep that event from every other
  let closed = false;
  socket.addEventListener("close", () => { closed = true; });
  socket.addEventListener("error", (e) => { if (closed) e.stopImmediatePropagation(); });
  const send = socket.send;
  own("send", (data: string) => {
    // half a pair of surrogates: a browser and Node send U+FFFD, the runtime sends bytes that are not UTF-8 and the
    // other side closes the socket with 1007
    if (typeof data === "string" && !data.isWellFormed()) data = data.toWellFormed();
    if (sizeOf(data) > MESSAGE_LIMIT) throw new PlatformError("message_too_large", { what: address.host, message: `one message may hold ${MESSAGE_LIMIT} bytes` });
    send.call(socket, data);
  });
  socket.accept();
  return socket;
}
