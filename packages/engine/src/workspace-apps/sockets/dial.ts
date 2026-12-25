/// <reference path="./ws.d.ts" />
/**
 * Dials an outside service's WebSocket (ADR 0408 §9). The connection is ours, to the address that was checked and with the
 * service's certificate held to its name. What speaks WebSocket on it is the `ws` module that Bun has of its own: it is
 * told to go to a door on this computer that opens for it alone, behind which its bytes are passed on. So no frame is read
 * or written here, and what is on its way can be counted and held.
 */
import type { EventEmitter } from "node:events";
import { type AddressInfo, createServer, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import {
  APP_SOCKET_DIAL_MS,
  APP_SOCKET_MESSAGE_BYTES,
  type AppFailure,
  AppRefusal,
  type SocketEnd,
  type SocketHeard,
} from "@agenteschat/adapters";
import { countFrames, type Pass, pass } from "@agenteschat/adapters/app-sandbox/pass";
import WS from "ws";
import { publicHostAddress, type ResolveAddresses, resolveHostDns } from "../../net-guard";

export interface DialDeps {
  /** For tests: the DNS, where an address is in truth, and whose word on certificates is taken. */
  resolve?: ResolveAddresses;
  reach?: (address: string, port: number) => { host: string; port: number };
  ca?: string;
}

export interface Dialling {
  url: URL;
  headers: Headers;
  protocols: string[];
  /** Reaches nothing of the operator's own network, whatever its lists open. */
  internet: boolean;
  /** What the service is shown of who calls (ADR 0408 §5), in PEM. */
  shown?: { key: string; cert: string };
  /** Nobody waits for it any more. */
  signal: AbortSignal;
}

/** The service's end of a socket that is open. */
export interface Dialled {
  /** The sub-protocol it chose. */
  protocol: string | null;
  end: SocketEnd;
  /** Says who hears it, and what it said meanwhile comes at once. It is read no further before. */
  hear(heard: SocketHeard): void;
}

const HERE = "127.0.0.1";
/** What the app may not say: it is about the connection, or the handshake's own. */
const OF_THE_HANDSHAKE = /^(sec-websocket-.*|accept-encoding|content-length|host)$/;

/** Null: it isn't one of the server's to call. */
async function addressOf({ url, internet }: Dialling, resolve?: ResolveAddresses): Promise<string | null> {
  const { hostname } = url;
  const found = await publicHostAddress(
    hostname,
    async (host) => {
      const all = resolve ? (await resolve(host)).map(({ address }) => address) : await resolveHostDns(host);
      // IPv4 first, as everything else that goes out: a server without IPv6 would wait on the other.
      return all.sort((a, b) => isIP(a) - isIP(b));
    },
    { internet },
  );
  if (found.ok) return found.address;
  if (found.reason === "blocked") return null;
  throw handshakeFailed(url, "no_answer", true);
}

function handshakeFailed(url: URL, reason: string, retryable: boolean): AppRefusal {
  return new AppRefusal({ code: "handshake_failed", what: url.hostname, reason, retryable });
}
/** Why it wasn't reached, in a word of ours: what the system said of it is neither shown nor kept. */
function failureOf(url: URL, error: Error & { code?: string }): AppRefusal {
  if (/CERT|TLS|SSL|EPROTO|SELF_SIGNED|VERIFY|ALTNAME/i.test(`${error.code} ${error.message}`))
    return handshakeFailed(url, "tls", false);
  return handshakeFailed(url, "no_answer", true);
}

/** Connected to the service, and it is who it says. It is held until somebody reads it. */
function reachService({ url, shown, signal }: Dialling, address: string, deps: DialDeps): Promise<Socket> {
  const name = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || 443);
  return new Promise((resolve, reject) => {
    const far = connectTls({
      ...(deps.reach?.(address, port) ?? { host: address, port }),
      // An address in the place of a name is what the certificate is held to by itself.
      ...(isIP(name) ? {} : { servername: name }),
      ...(deps.ca ? { ca: deps.ca } : {}),
      ...shown,
      ALPNProtocols: ["http/1.1"],
    });
    const given = () => far.destroy(new Error("given up"));
    signal.addEventListener("abort", given, { once: true });
    far.once("secureConnect", () => {
      signal.removeEventListener("abort", given);
      far.pause();
      far.setNoDelay(true);
      resolve(far);
    });
    far.on("error", (error) => reject(failureOf(url, error)));
    far.on("close", () => reject(handshakeFailed(url, "no_answer", true)));
  });
}

/** A door on this computer for one connection, behind which is `far`. */
function doorTo(far: Socket) {
  const opened = Promise.withResolvers<number>();
  let way: Pass | undefined;
  const door = createServer({ allowHalfOpen: true }, (near) => {
    door.close();
    near.pause();
    way = pass(far, near);
  });
  const cut = () => {
    door.close();
    far.destroy();
    way?.cut();
  };
  (door as unknown as EventEmitter).on("error", (error) => {
    opened.reject(error);
    cut();
  });
  door.listen(0, HERE, () => opened.resolve((door.address() as AddressInfo).port));
  return { port: opened.promise, way: () => way, cut };
}

export async function dialSocket(deps: DialDeps, asked: Dialling): Promise<Dialled> {
  const { url } = asked;
  const late = AbortSignal.timeout(APP_SOCKET_DIAL_MS);
  const signal = AbortSignal.any([asked.signal, late]);
  try {
    return await dial(deps, { ...asked, signal });
  } catch (error) {
    if (asked.signal.aborted) throw new AppRefusal({ code: "stopping", retryable: false });
    if (late.aborted) throw handshakeFailed(url, "no_answer", true);
    throw error;
  }
}

async function dial(deps: DialDeps, dialling: Dialling): Promise<Dialled> {
  const { url, protocols, signal } = dialling;
  const address = await addressOf(dialling, deps.resolve);
  if (address === null)
    throw new AppRefusal({ code: "host_not_approved", what: url.hostname, reason: "private", retryable: false });
  signal.throwIfAborted();
  const door = doorTo(await reachService(dialling, address, deps));
  const headers: Record<string, string> = { "user-agent": "agentes.chat" };
  for (const [name, value] of dialling.headers) if (!OF_THE_HANDSHAKE.test(name)) headers[name] = value;
  headers.host = url.host;
  const ws = new WS(`ws://${HERE}:${await door.port}${url.pathname}${url.search}`, protocols, {
    headers,
    maxPayload: APP_SOCKET_MESSAGE_BYTES,
    // A small message may open into one of any size.
    perMessageDeflate: false,
    followRedirects: false,
  });
  ws.binaryType = "nodebuffer";

  const { promise, resolve, reject } = Promise.withResolvers<Dialled>();
  let isOver = false;
  let heard: SocketHeard | undefined;
  /** What came before anybody heard. */
  let early: ((heard: SocketHeard) => void)[] = [];
  const tell = (one: (heard: SocketHeard) => void) => {
    if (heard) one(heard);
    else early.push(one);
  };
  let broken: "message_too_big" | "protocol" | undefined;
  let frames: ReturnType<typeof countFrames> | undefined;
  const over = (why: Error) => {
    isOver = true;
    door.cut();
    reject(why);
  };

  ws.on("open", () => {
    const way = door.way();
    if (!way || isOver) return door.cut();
    if (protocols.length > 0 && !ws.protocol) return over(handshakeFailed(url, "protocol", false));
    frames = countFrames(way, { isMasked: true });
    const counted = frames;
    way.pause();
    const end: SocketEnd = {
      send(message) {
        if (ws.readyState !== 1) return;
        ws.send(message);
        counted.sent(Buffer.byteLength(message));
      },
      get waiting() {
        return isOver ? 0 : counted.waiting;
      },
      get unfinished() {
        return isOver ? 0 : counted.unfinished;
      },
      pause: () => way.pause(),
      resume: () => way.resume(),
      close: (code, reason) => ws.close(code, reason),
      cut: door.cut,
    };
    resolve({
      protocol: ws.protocol || null,
      end,
      hear(who) {
        heard = who;
        for (const one of early) one(who);
        early = [];
        way.resume();
      },
    });
  });
  ws.on("message", (message, isBinary) => {
    frames?.heard();
    tell((to) => to.message(isBinary ? message : message.toString("utf8")));
  });
  ws.on("ping", (data) => frames?.pinged(data.byteLength));
  ws.on("pong", (data) => frames?.ponged(data.byteLength));
  ws.on("unexpected-response", (_request, response) => {
    const status = response.statusCode ?? 0;
    const reason = `status ${status}`;
    const isMoved = status >= 300 && status < 400;
    // Its answer is somebody else's words, and where it points is not for the code either.
    const failure: AppFailure = isMoved
      ? { code: "redirected", what: url.hostname, reason, retryable: false }
      : { code: "handshake_failed", what: url.hostname, reason, retryable: status >= 500 || status === 429 };
    over(new AppRefusal(failure));
  });
  ws.on("error", (error) => {
    // What answered speaks something else, or chose a sub-protocol that nobody offered.
    if (!frames) {
      const isProtocol = /protocol/i.test(error.message);
      return over(handshakeFailed(url, isProtocol ? "protocol" : "unknown", !isProtocol));
    }
    // Bun has hung up on it, and would still take all there is of the message.
    broken ??= error.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH" ? "message_too_big" : "protocol";
    door.cut();
  });
  ws.on("close", (code, reason) => {
    if (!frames) return over(handshakeFailed(url, "no_answer", true));
    if (isOver) return;
    isOver = true;
    const [why, words] = [broken, reason.toString("utf8")];
    tell((to) => to.closed(why ? 1006 : code, why ? "" : words, why));
  });
  const given = () => over(signal.reason);
  signal.addEventListener("abort", given, { once: true });
  if (signal.aborted) given();
  try {
    return await promise;
  } finally {
    signal.removeEventListener("abort", given);
  }
}
