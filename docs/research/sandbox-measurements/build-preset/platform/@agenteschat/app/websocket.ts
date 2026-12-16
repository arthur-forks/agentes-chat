// The authoring package's own opener for a WebSocket, as far as this measurement needs it: it opens with request
// headers, and when the server refuses it throws an error that carries the status. In the Workers runtime a
// WebSocket with request headers is opened with `fetch` and an Upgrade header; the answer carries the socket.
export class WebSocketRefused extends Error {
  override name = "WebSocketRefused";
  constructor(readonly url: string, readonly status: number, message: string, options?: ErrorOptions) { super(message, options); }
}
export type OpenInit = { headers?: HeadersInit; protocols?: string | string[]; fetch?: typeof fetch };
export async function openWebSocket(url: string | URL, init: OpenInit = {}): Promise<WebSocket> {
  const address = String(url).replace(/^ws/i, "http");
  const headers = new Headers(init.headers); headers.set("Upgrade", "websocket");
  const protocols = init.protocols === undefined ? [] : [init.protocols].flat();
  if (protocols.length) headers.set("Sec-WebSocket-Protocol", protocols.join(", "));
  let answer: Response & { webSocket?: (WebSocket & { accept(): void }) | null };
  try { answer = await (init.fetch ?? fetch)(address, { headers }); } catch (cause) { throw new WebSocketRefused(String(url), 0, "the server gave no answer", { cause }); }
  const socket = answer.webSocket;
  if (!socket) { await answer.body?.cancel().catch(() => {}); throw new WebSocketRefused(String(url), answer.status, `the server answered ${answer.status} and opened no WebSocket`); }
  // a socket that came from `fetch` says nothing of the protocol the server chose or of its address; the answer does
  const chosen = answer.headers.get("sec-websocket-protocol");
  if (chosen && !socket.protocol) Object.defineProperty(socket, "protocol", { value: chosen, configurable: true });
  if (!socket.url) Object.defineProperty(socket, "url", { value: new URL(String(url)).href, configurable: true });
  socket.accept();
  return socket;
}
