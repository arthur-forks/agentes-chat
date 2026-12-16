// The gap: `new WebSocket(url, { protocols, headers })` is Node's own second form of the constructor. The Workers
// runtime reports a Node version, so a library takes that form, and the runtime refuses it ("The protocol header
// token is invalid"): its constructor takes protocols only, and request headers only through `fetch`.
// The probe cannot run while the bundle loads, since it would have to open a connection, so it is in the call: the
// runtime's own constructor is tried first with exactly what the caller gave, and only when it refuses Node's form
// is anything else done. A caller that passes no object as the second argument goes straight to the runtime.
// With headers asked for, the socket is opened by the authoring package's opener, the one an app calls itself.
// Upstream: asked of workerd as a difference from Node's WebSocket.
import { openWebSocket } from "../websocket";
import { acted as record } from "./acted";
type NodeInit = { protocols?: string | string[]; headers?: HeadersInit };
const Native = globalThis.WebSocket;
export const acted = { headers: 0, protocolsOnly: 0 }; // counted per call, since the probe is in the call
record["websocket-headers"] = acted;

const callsOnProperty = (() => { let called = false; const target = new (class extends EventTarget { get onprobe() { return () => { called = true; }; } })(); target.dispatchEvent(new Event("probe")); return called; })();
// What else the runtime's constructor may be refusing: an address or a protocol it would refuse in its own form too.
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
function ownFormWouldPass(url: unknown, protocols: unknown) {
  try { const u = new URL(String(url)); if (!/^(wss?|https?):$/.test(u.protocol) || u.hash) return false; } catch { return false; }
  const list = protocols === undefined ? [] : [protocols].flat();
  return list.every((p) => typeof p === "string" && TOKEN.test(p)) && new Set(list).size === list.length;
}

// A socket that is not open yet when the constructor returns: it stands for the runtime's socket until the opener
// has one, then passes everything through.
class HeaderSocket extends EventTarget {
  static readonly CONNECTING = 0; static readonly OPEN = 1; static readonly CLOSING = 2; static readonly CLOSED = 3;
  readonly CONNECTING = 0; readonly OPEN = 1; readonly CLOSING = 2; readonly CLOSED = 3;
  #socket: WebSocket | null = null; #state = 0; #binaryType: BinaryType | undefined; #handlers: Record<string, ((e: Event) => void) | null> = {};
  readonly url: string;
  constructor(url: string | URL, init: NodeInit) {
    super();
    this.url = new URL(String(url)).href; // an address that cannot be read throws here, as the runtime's constructor does
    openWebSocket(url, { headers: init.headers, protocols: init.protocols }).then((socket) => {
      if (this.#state !== 0) { socket.close(); return this.#end(); }
      this.#socket = socket; this.#state = 1;
      if (this.#binaryType) socket.binaryType = this.#binaryType;
      socket.addEventListener("message", (e) => this.dispatchEvent(new MessageEvent("message", { data: e.data })));
      socket.addEventListener("error", () => this.dispatchEvent(new Event("error")));
      socket.addEventListener("close", (e) => { this.#state = 3; this.dispatchEvent(new CloseEvent("close", { code: e.code, reason: e.reason, wasClean: e.wasClean })); });
      this.dispatchEvent(new Event("open"));
    }, (refused) => this.#end(refused));
  }
  #end(refused?: unknown) { this.#state = 3; this.dispatchEvent(Object.assign(new Event("error"), refused ? { error: refused, message: String((refused as Error).message) } : {})); this.dispatchEvent(new CloseEvent("close", { code: 1006, reason: "", wasClean: false })); }
  get readyState() { return this.#socket && this.#state === 1 ? this.#socket.readyState : this.#state; }
  get protocol() { return this.#socket?.protocol ?? ""; }
  get extensions() { return this.#socket?.extensions ?? ""; }
  get bufferedAmount() { return this.#socket?.bufferedAmount ?? 0; }
  get binaryType() { return this.#socket?.binaryType ?? this.#binaryType ?? Native.prototype.binaryType; }
  set binaryType(type: BinaryType) { this.#binaryType = type; if (this.#socket) this.#socket.binaryType = type; }
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) { if (!this.#socket) throw new DOMException("the socket is not open yet", "InvalidStateError"); this.#socket.send(data as string); }
  close(code?: number, reason?: string) { if (this.#socket) this.#socket.close(code, reason); else if (this.#state === 0) this.#state = 2; }
  // `socket.onmessage = f`. The Workers runtime calls an `on…` property itself when an event is dispatched; Node does
  // not, so there the handler is kept as a listener.
  #on(type: string, handler: ((e: Event) => void) | null) {
    const old = this.#handlers[type]; this.#handlers[type] = typeof handler === "function" ? handler : null;
    if (callsOnProperty) return;
    if (old) this.removeEventListener(type, old);
    if (this.#handlers[type]) this.addEventListener(type, this.#handlers[type]);
  }
  get onopen() { return this.#handlers.open ?? null; } set onopen(f) { this.#on("open", f); }
  get onmessage() { return this.#handlers.message ?? null; } set onmessage(f) { this.#on("message", f); }
  get onerror() { return this.#handlers.error ?? null; } set onerror(f) { this.#on("error", f); }
  get onclose() { return this.#handlers.close ?? null; } set onclose(f) { this.#on("close", f); }
}

if (typeof Native === "function") {
  let takesNodeForm = false;
  const ownInstance = (x: unknown) => x instanceof HeaderSocket || Function.prototype[Symbol.hasInstance].call(Native, x);
  const Patched = new Proxy(Native, {
    construct(target, args, newTarget) {
      const init = args[1] as NodeInit | undefined;
      if (typeof init !== "object" || init === null || Array.isArray(init) || takesNodeForm) return Reflect.construct(target, args, newTarget);
      let made: object;
      try { made = Reflect.construct(target, args, newTarget); } catch (refusal) {
        // was it Node's form that was refused, or something the runtime refuses in any form? Then the refusal is the caller's
        if (!ownFormWouldPass(args[0], init.protocols)) throw refusal;
        // the probe's answer: this runtime does not take Node's form
        if (init.headers !== undefined && [...new Headers(init.headers).keys()].length > 0) { acted.headers++; return new HeaderSocket(args[0], init); }
        // no header to send: the runtime's own socket, given the protocols the way it takes them
        acted.protocolsOnly++;
        return Reflect.construct(target, [args[0], init.protocols ?? []], newTarget);
      }
      takesNodeForm = true; // it took Node's form once, so from here on every refusal is its own
      return made;
    },
    get(target, key) { return key === Symbol.hasInstance ? ownInstance : Reflect.get(target, key); },
  });
  // a socket's `constructor` goes on naming the global, as it did
  try { Object.defineProperty(Native.prototype, "constructor", { ...Object.getOwnPropertyDescriptor(Native.prototype, "constructor"), value: Patched }); } catch { /* not configurable in this runtime */ }
  globalThis.WebSocket = Patched;
}
export const NativeWebSocket = Native;
