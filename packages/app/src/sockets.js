/**
 * An app's sockets to outside services (ADR 0408 §9): `ctx.openSocket`, and the `WebSocket` that npm packages make for
 * themselves. Both are the one class here, which opens through `fetch` with an `Upgrade`: only so does an opening carry
 * the ticket of its call, the headers it was given, and why it was refused.
 *
 * The runtime runs a socket's listeners outside the call that opened it. Here they run inside, or what they ask for would
 * have no call to ask in the name of.
 *
 * Plain JavaScript beside `runtime.js`, handed over as text too.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const STATES = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };
const { CONNECTING, OPEN, CLOSING, CLOSED } = STATES;
/** `new OutsideSocket(url, OPENED, ...)`: made by `openSocket`. */
const OPENED = Symbol("opened");

const encoder = new TextEncoder();
const bytesOf = (text) => encoder.encode(text).byteLength;
const listOf = (protocols) => (protocols === undefined ? [] : [protocols].flat().map(String));

/** What a constructor was given after the address: as browsers take it, as Node does, or as the package `ws` does. */
function givenTo(second, third) {
  const isOptions = typeof second === "object" && second !== null && !Array.isArray(second);
  const { protocols, headers } = isOptions ? second : { protocols: second, headers: third?.headers };
  return { protocols: listOf(protocols ?? undefined), headers };
}

function addressOf(url) {
  const address = new URL(url);
  address.protocol = { "ws:": "http:", "wss:": "https:" }[address.protocol] ?? address.protocol;
  if (!/^https?:$/.test(address.protocol) || address.hash) throw new TypeError(`not a WebSocket's address: ${url}`);
  return address;
}

/** `messageBytes`: the most that one message takes (`APP_SOCKET_MESSAGE_BYTES`). */
export function createSockets({ PlatformError, onlyInStep, messageBytes }) {
  /** Counted only where it could be too large: what is sent is most often small. */
  const isTooLarge = (data) => {
    if (typeof data !== "string") return data.byteLength > messageBytes();
    return data.length * 3 > messageBytes() && bytesOf(data) > messageBytes();
  };

  async function dial(address, { protocols, headers }) {
    const asked = new Headers(headers);
    asked.set("Upgrade", "websocket");
    if (protocols.length > 0) asked.set("Sec-WebSocket-Protocol", protocols.join(", "));
    // A redirect is an answer to refuse, and never followed.
    const response = await fetch(address.href, { headers: asked, redirect: "manual" });
    if (!response.webSocket) throw new PlatformError({ code: "handshake_failed", reason: "unknown" });
    return { socket: response.webSocket, protocol: response.headers.get("sec-websocket-protocol") ?? "" };
  }

  /**
   * It hands its events over by itself: the runtime's own `EventTarget` also calls whatever `onmessage` it finds, so a
   * handler would hear each message twice.
   */
  class OutsideSocket {
    #inCall = AsyncLocalStorage.snapshot();
    #socket = null;
    #state = CONNECTING;
    #protocol = "";
    #url;
    /** `{ type, listener, once }`, in the order they were added. */
    #listeners = [];
    #handlers = {};
    binaryType = "blob";

    constructor(url, second, third) {
      onlyInStep("the network");
      if (second === OPENED) {
        this.#url = third.url;
        this.binaryType = "arraybuffer";
        this.#open(third);
        return;
      }
      let address;
      const given = givenTo(second, third);
      try {
        address = addressOf(url);
      } catch {
        throw new DOMException(`Invalid WebSocket address: ${url}`, "SyntaxError");
      }
      this.#url = address.href.replace(/^http/, "ws");
      dial(address, given).then(
        (opened) => {
          // Closed before it was open.
          if (this.#state !== CONNECTING) {
            opened.socket.accept();
            opened.socket.close(1000);
            return this.#end({ code: 1006, reason: "", wasClean: false });
          }
          this.#open(opened);
          this.#tell(new Event("open"));
        },
        (error) => {
          if (this.#state === CONNECTING) this.#tell(new ErrorEvent("error", { error, message: error.message }));
          this.#end({ code: 1006, reason: "", wasClean: false });
        },
      );
    }

    #open({ socket, protocol }) {
      this.#socket = socket;
      this.#protocol = protocol;
      this.#state = OPEN;
      socket.binaryType = "arraybuffer";
      socket.addEventListener("message", ({ data }) => {
        const isBlob = typeof data !== "string" && this.binaryType === "blob";
        this.#tell(new MessageEvent("message", { data: isBlob ? new Blob([data]) : data }));
      });
      socket.addEventListener("close", (event) => this.#end(event));
      // The runtime tells of one after a close too, which no other WebSocket does.
      socket.addEventListener("error", ({ error, message }) => {
        if (this.#state !== CLOSED) this.#tell(new ErrorEvent("error", { error, message }));
      });
      socket.accept();
    }

    #end({ code, reason, wasClean }) {
      if (this.#state === CLOSED) return;
      this.#state = CLOSED;
      this.#tell(new CloseEvent("close", { code, reason: code === 1006 ? "" : reason, wasClean }));
    }

    #tell(event) {
      for (const [name, value] of Object.entries({ target: this, currentTarget: this }))
        Object.defineProperty(event, name, { value, configurable: true });
      this.#inCall(() => {
        for (const kept of [...this.#listeners]) {
          if (kept.type !== event.type || !this.#listeners.includes(kept)) continue;
          if (kept.once) this.#remove(kept);
          // What a listener throws is for the app's log, and ends neither the socket nor its call.
          try {
            if (typeof kept.listener === "function") kept.listener.call(this, event);
            else kept.listener.handleEvent(event);
          } catch (error) {
            console.error(error);
          }
        }
      });
    }
    #remove(kept) {
      this.#listeners = this.#listeners.filter((one) => one !== kept);
    }
    #find(type, listener) {
      return this.#listeners.find((one) => one.type === type && one.listener === listener);
    }

    addEventListener(type, listener, options) {
      if (!listener || this.#find(type, listener) || options?.signal?.aborted) return;
      const kept = { type, listener, once: options?.once === true };
      this.#listeners.push(kept);
      options?.signal?.addEventListener("abort", () => this.#remove(kept), { once: true });
    }
    removeEventListener(type, listener) {
      this.#remove(this.#find(type, listener));
    }
    dispatchEvent(event) {
      this.#tell(event);
      return !event.defaultPrevented;
    }

    send(data) {
      if (this.#state === CONNECTING) throw new DOMException("The socket is not open yet", "InvalidStateError");
      const isText = typeof data === "string";
      if (!isText && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data))
        throw new TypeError("a WebSocket sends a text or bytes: of a Blob, its `await blob.arrayBuffer()`");
      if (isTooLarge(data)) throw new PlatformError({ code: "message_too_large" });
      if (this.#state !== OPEN) return;
      // Half an emoji would go out as bytes that are no text, and the service would hang up.
      this.#socket.send(isText ? data.toWellFormed() : data);
    }

    close(code, reason) {
      if (this.#state >= CLOSING) return;
      if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999))
        throw new DOMException(`A socket closes with 1000 or 3000 to 4999, not ${code}`, "InvalidAccessError");
      if (reason !== undefined && bytesOf(String(reason)) > 123)
        throw new DOMException("The reason of a close takes 123 bytes", "SyntaxError");
      this.#state = CLOSING;
      if (reason === undefined) this.#socket?.close(code);
      else this.#socket?.close(code ?? 1000, String(reason).toWellFormed());
    }

    get bufferedAmount() {
      return this.#socket?.bufferedAmount ?? 0;
    }
    get readyState() {
      return this.#state;
    }
    get protocol() {
      return this.#protocol;
    }
    get extensions() {
      return "";
    }
    get url() {
      return this.#url;
    }

    /** One of `onopen` and the rest: one listener, in the place it was first given. */
    #handler(type, handler) {
      const own = this.#handlers[type];
      const given = typeof handler === "function" ? handler : null;
      if (own) own.handler = given;
      else if (given) {
        const kept = { handler: given };
        this.#handlers[type] = kept;
        this.addEventListener(type, (event) => kept.handler?.call(this, event));
      }
    }
    static {
      for (const type of ["open", "message", "error", "close"])
        Object.defineProperty(OutsideSocket.prototype, `on${type}`, {
          configurable: true,
          enumerable: true,
          get() {
            return this.#handlers[type]?.handler ?? null;
          },
          set(handler) {
            this.#handler(type, handler);
          },
        });
      for (const [name, value] of Object.entries(STATES))
        for (const one of [OutsideSocket, OutsideSocket.prototype]) Object.defineProperty(one, name, { value });
    }
  }
  Object.defineProperty(OutsideSocket, "name", { value: "WebSocket" });

  /** `ctx.openSocket`: a socket that is open, or why it was refused. */
  async function openSocket(url, { headers, protocols } = {}) {
    const address = addressOf(url);
    const opened = await dial(address, { headers, protocols: listOf(protocols) });
    return new OutsideSocket(null, OPENED, { ...opened, url: address.href.replace(/^http/, "ws") });
  }
  return { openSocket, OutsideSocket };
}
