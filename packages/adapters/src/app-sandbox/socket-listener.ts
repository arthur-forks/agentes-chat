/**
 * Where the WebSockets of apps' code come in: a port of its own, whose connections are passed on to Bun's server byte for
 * byte. That server tells of whole messages alone, and an app may keep each of its sockets one byte short of 8 MiB: what
 * such a message takes is counted on the way in (ADR 0408 §12).
 */
import type { EventEmitter } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { APP_SOCKET_MESSAGE_BYTES } from "../app-guards";
import { countFrames, type Pass, pass } from "./pass";
import type { AppSocketAnswer, AppSocketHeard, AppSocketOver, SocketEnd } from "./socket";

/** What came of an opening: an answer for the code, or a socket and where to say that its code is done with it. */
export type Opening = Response | { answer: AppSocketAnswer; until: (tell: (why: AppSocketOver) => void) => void };

interface Joined {
  opening: Exclude<Opening, Response>;
  way: Pass;
  frames: ReturnType<typeof countFrames>;
  heard?: AppSocketHeard;
}

const HERE = "127.0.0.1";

export function listenForSockets({
  hostname,
  port,
  open,
}: {
  hostname?: string;
  /** 0: one the system picks. */
  port: number;
  open: (request: Request) => Promise<Opening>;
}) {
  /** The way each connection of the server behind came in, by its port. */
  const ways = new Map<number, Pass>();
  const behind = Bun.serve<Joined>({
    hostname: HERE,
    port: 0,
    idleTimeout: 0,
    async fetch(request, server) {
      const way = ways.get(server.requestIP(request)?.port ?? 0);
      if (!way) return new Response(null, { status: 403, headers: { connection: "close" } });
      const opening = await open(request);
      if (opening instanceof Response) return opening;
      const { protocol, drop } = opening.answer;
      const data: Joined = { opening, way, frames: countFrames(way, { isMasked: false }) };
      if (server.upgrade(request, { data, headers: protocol ? { "sec-websocket-protocol": protocol } : undefined }))
        return;
      drop();
      return new Response(null, { status: 400, headers: { connection: "close" } });
    },
    error: () => new Response(null, { status: 502, headers: { connection: "close" } }),
    websocket: {
      idleTimeout: 0,
      sendPings: false,
      perMessageDeflate: false,
      maxPayloadLength: APP_SOCKET_MESSAGE_BYTES,
      // Whoever sends looks at what waits by itself, and nothing is dropped here.
      backpressureLimit: 2 ** 30,
      open(ws) {
        const { data } = ws;
        const { frames } = data;
        frames.heard();
        const isClosed = () => ws.readyState === WebSocket.CLOSED;
        const end: SocketEnd = {
          send(message) {
            // 0: dropped, as the socket had just closed.
            if (ws.send(message) !== 0) frames.sent(Buffer.byteLength(message));
          },
          get waiting() {
            return isClosed() ? 0 : frames.waiting;
          },
          get unfinished() {
            return isClosed() ? 0 : frames.unfinished;
          },
          pause: () => data.way.pause(),
          resume: () => data.way.resume(),
          close: (code, reason) => (code === undefined ? ws.close() : ws.close(code, reason)),
          cut: () => data.way.cut(),
        };
        const heard = data.opening.answer.join(end);
        data.heard = heard;
        data.opening.until((why) => heard.over(why));
      },
      message({ data }, message) {
        data.frames.heard();
        data.heard?.message(message);
      },
      ping: ({ data }, bytes) => data.frames.pinged(bytes.byteLength),
      pong: ({ data }, bytes) => data.frames.ponged(bytes.byteLength),
      close({ data }, code, reason) {
        // Bun hangs up by itself on what no WebSocket may send, and says so in words.
        const broken = code === 1006 && reason ? (/too big/i.test(reason) ? "message_too_big" : "protocol") : undefined;
        data.heard?.closed(code, broken ? "" : reason, broken);
      },
    },
  });

  const front = createServer({ allowHalfOpen: true }, (far) => {
    far.pause();
    const near = connect({ host: HERE, port: behind.port as number, allowHalfOpen: true });
    const early = () => near.destroy();
    far.on("error", early);
    far.on("close", early);
    near.on("error", () => far.destroy());
    near.on("connect", () => {
      far.off("close", early);
      const { localPort = 0 } = near;
      const way = pass(far, near, () => ways.delete(localPort));
      ways.set(localPort, way);
    });
  });
  const listening = new Promise<number>((done, failed) => {
    (front as unknown as EventEmitter).on("error", failed);
    front.listen({ host: hostname, port }, () => done((front.address() as AddressInfo).port));
  });
  listening.catch(() => {});
  return {
    /** The port, once it listens. */
    port: listening,
    async close() {
      front.close();
      for (const way of [...ways.values()]) way.cut();
      await behind.stop(true);
    },
  };
}
