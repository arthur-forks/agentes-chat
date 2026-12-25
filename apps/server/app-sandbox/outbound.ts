import { connect, createServer, type Server } from "node:net";
import { APP_REQUEST_HEAD_BYTES } from "@agenteschat/adapters/app-guards";
import { causeOf } from "@agenteschat/adapters/app-sandbox/causes";
import { pass } from "@agenteschat/adapters/app-sandbox/pass";
import {
  type AppFailure,
  KEY_HEADER,
  PROGRAM_HEADER,
  REFUSED_HEADER,
  TICKET_HEADER,
} from "@agenteschat/adapters/app-sandbox/protocol";

/** Ends one request on its way, on both sides. */
export type Cut = () => void;

/** Where one call's requests go, and what it has open. */
export interface OutboundCall {
  /** Null: nowhere. */
  callback: URL | null;
  /** The port there that takes its WebSockets. */
  sockets: number;
  open: Set<Cut>;
  /** What was refused here for want of a server to ask: the server never saw that request. */
  refused?: AppFailure;
}

const NO_SERVER: AppFailure = { code: "unreachable", reason: "server", retryable: true };
const NO_CALL: AppFailure = { code: "failed", reason: "no_call", retryable: false };
/** Dialled by code that outlived its call. */
const CALL_OVER: AppFailure = { code: "stopping", retryable: false };

const refusal = (failure: AppFailure) =>
  `HTTP/1.1 403 Forbidden\r\n${REFUSED_HEADER}: ${JSON.stringify(failure)}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`;

/** The named header's one value, null when it is missing or there twice. */
function header(head: string, name: string): string | null {
  const values = head
    .split("\r\n")
    .slice(1)
    .filter((line) => line.slice(0, line.indexOf(":")).toLowerCase() === name);
  return values.length === 1 ? (values[0] as string).slice(name.length + 1).trim() : null;
}

/**
 * A process's way out (ADR 0402 §6): its own socket at `path`. Each connection carries one request, which is let through
 * only with the ticket of a call in flight in this very process, and with its key where it has one. It is then copied to
 * the server process that made the call, byte for byte both ways: a body of any size, and a WebSocket, pass as they come.
 */
export function serveOutbound(
  path: string,
  key: string | null,
  callOf: (ticket: string) => OutboundCall | undefined,
  onBroke: (cause: string) => void,
) {
  const server: Server = createServer({ allowHalfOpen: true }, (app) => {
    let head = Buffer.alloc(0);
    app.on("error", () => app.destroy());
    const refuse = (failure: AppFailure) => app.end(refusal(failure));
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0 && head.length < APP_REQUEST_HEAD_BYTES) return;
      app.off("data", onData);
      app.pause();
      const text = head.subarray(0, Math.max(end, 0)).toString("latin1");
      const call = callOf(header(text, TICKET_HEADER) ?? "");
      const isSocket = header(text, "upgrade") !== null;
      // A program is the supervisor's to ask for (`apps.ts`).
      const asksProgram = text.toLowerCase().includes(`\r\n${PROGRAM_HEADER}:`);
      if (!call?.callback || asksProgram || (key !== null && header(text, KEY_HEADER) !== key))
        return refuse(isSocket && !call ? CALL_OVER : NO_CALL);
      const { hostname, port } = call.callback;
      const toServer = connect({
        host: hostname.replace(/^\[|\]$/g, ""),
        port: isSocket ? call.sockets : Number(port || 80),
        allowHalfOpen: true,
      });
      const close: Cut = () => {
        app.destroy();
        // Reset, and never closed first: whoever does that keeps the port for a minute, and with one for each request the
        // App sandbox would run out of them (ADR 0402 §8).
        toServer.resetAndDestroy();
        call.open.delete(close);
      };
      let connected = false;
      call.open.add(close);
      app.on("close", close);
      if (!isSocket) {
        // The app is done, often before the server has closed its side.
        app.on("end", close);
        toServer.on("close", close);
      }
      toServer.on("connect", () => {
        connected = true;
        toServer.write(head);
        if (isSocket) {
          app.off("close", close);
          return void pass(app, toServer, () => call.open.delete(close));
        }
        app.pipe(toServer, { end: false });
        toServer.pipe(app);
      });
      toServer.on("error", (error) => {
        // A joined socket's two ends see to each other.
        if (connected) return void (isSocket || close());
        onBroke(`server: ${causeOf(error)}`);
        call.open.delete(close);
        app.off("close", close);
        call.refused = NO_SERVER;
        refuse(NO_SERVER);
      });
    };
    app.on("data", onData);
  });
  server.listen(path);
  return server;
}
