// What zapo-js needed changed to run inside workerd. Each entry is a gap in workerd's Node compatibility, or a
// place where the library takes workerd for Node.
import { generateKeyPair, generateKeyPairSync } from "node:crypto";
import { promisify } from "node:util";
export const gaps: string[] = [];

// 1. `promisify(generateKeyPair)("x25519")` fails in workerd's node:crypto ("callback must be a function").
(generateKeyPair as any)[promisify.custom] = (type: string, options?: object) => new Promise((ok, no) => { try { ok(generateKeyPairSync(type as never, (options ?? {}) as never)); } catch (e) { no(e); } });

// 2. workerd says it is Node (`process.versions.node`), so once the library has a routing cookie to send it calls
//    `new WebSocket(url, { protocols, headers })`, which only Node's WebSocket takes. In workerd a WebSocket with
//    request headers is opened with `fetch` and an Upgrade header. This stands in for the constructor.
const Native = globalThis.WebSocket;
class HeaderSocket {
  readyState = 0; binaryType = "arraybuffer"; onopen: any = null; onmessage: any = null; onerror: any = null; onclose: any = null; private ws: any = null; url: string; protocol = ""; extensions = ""; bufferedAmount = 0;
  constructor(url: string, init: { protocols?: string | string[]; headers?: Record<string, string> }) {
    this.url = url; const h = new Headers(init.headers ?? {}); h.set("Upgrade", "websocket");
    const p = init.protocols; if (p && p.length) h.set("Sec-WebSocket-Protocol", Array.isArray(p) ? p.join(", ") : p);
    fetch(url.replace(/^ws/, "http"), { headers: h }).then((r) => {
      const ws = (r as any).webSocket; if (!ws) throw new Error("no upgrade, status " + r.status);
      if (this.readyState >= 2) { ws.accept(); ws.close(1000); return; }
      this.ws = ws; ws.accept(); try { ws.binaryType = "arraybuffer"; } catch { /* fixed in this runtime */ }
      ws.addEventListener("message", (e: MessageEvent) => this.onmessage?.(e));
      ws.addEventListener("close", (e: CloseEvent) => { this.readyState = 3; this.onclose?.(e); });
      ws.addEventListener("error", (e: Event) => this.onerror?.(e));
      this.readyState = 1; this.onopen?.({ type: "open" });
    }).catch((e) => { this.readyState = 3; this.onerror?.({ type: "error", message: String(e), error: e }); this.onclose?.({ type: "close", code: 1006, reason: String(e).slice(0, 100), wasClean: false }); });
  }
  send(data: string | ArrayBuffer | ArrayBufferView) { if (!this.ws) throw new Error("socket is not open"); this.ws.send(data); }
  close(code?: number, reason?: string) { if (this.readyState >= 2) return; this.readyState = 2; try { this.ws?.close(code, reason); } catch { /* already closed */ } if (!this.ws) return; }
  addEventListener(type: string, f: any) { (this as any)["on" + type] = f; }
  removeEventListener(type: string) { (this as any)["on" + type] = null; }
}
function WebSocketShim(this: unknown, url: string, arg?: unknown) {
  if (arg && typeof arg === "object" && !Array.isArray(arg)) {
    const init = arg as { protocols?: string | string[]; headers?: Record<string, string> };
    if (init.headers && Object.keys(init.headers).length) { if (!gaps.includes("ws-headers")) gaps.push("ws-headers"); return new HeaderSocket(url, init); }
    return init.protocols && init.protocols.length ? new Native(url, init.protocols) : new Native(url);
  }
  return arg === undefined ? new Native(url) : new Native(url, arg as string | string[]);
}
for (const k of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"] as const) (WebSocketShim as any)[k] = (Native as any)[k];
WebSocketShim.prototype = Native.prototype;
(globalThis as any).WebSocket = WebSocketShim;
export const NativeWebSocket = Native;
