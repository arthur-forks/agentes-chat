import { mkdirSync, rmSync } from "node:fs";
import {
  APP_SANDBOX_PORT,
  type AppAnswer,
  type AppFailure,
  type CallMessage,
  type HeldMessage,
  REFUSED_HEADER,
  REPLY_HEADER,
  type ReplyFrom,
  type SandboxFacts,
  STOP_HEADER,
} from "@agenteschat/adapters/app-sandbox/protocol";
import { Apps } from "./apps";
import type { Confinement } from "./confine";
import { CallStopped } from "./process";

/** Each app's process has a folder of its own in here. In the container's memory (`tmpfs`), so nothing outlives it. */
const PROCESSES = "/tmp/agentes-apps";
/** A call: an input of 1 MiB, JSON in JSON. */
const MESSAGE_BYTES = 8 * 1024 * 1024;

export type Say = (level: "info" | "warn" | "error", msg: string, fields?: Record<string, unknown>) => void;

const answer = (from: ReplyFrom, body: Uint8Array | string, headers?: Record<string, string>) =>
  new Response(body, { headers: { ...headers, "content-type": "application/json", [REPLY_HEADER]: from } });

/** The App sandbox's own word, where a call got no reply from its process. */
const failed = (error: AppFailure, detail?: string) => {
  const logs: AppAnswer["logs"] = detail ? [{ level: "error", text: detail, at: Date.now() }] : [];
  return answer("supervisor", JSON.stringify({ ok: false, error, logs } satisfies AppAnswer));
};

/**
 * The App sandbox's one process that is no app's (ADR 0402 §1): the server's calls come in here, and `Apps` runs them in
 * processes, one per Version, which nobody else can reach.
 */
export function startSupervisor(confinement: Confinement, say: Say, port = APP_SANDBOX_PORT) {
  rmSync(PROCESSES, { recursive: true, force: true });
  mkdirSync(PROCESSES, { recursive: true, mode: 0o700 });
  const apps = new Apps(confinement, PROCESSES, say);

  const call = async (message: CallMessage, from: string, given: AbortSignal): Promise<Response> => {
    if (confinement.facts.sockets === "none") {
      return failed({ code: "unreachable", reason: "kernel_too_old", retryable: false });
    }
    const { version, kind, ticket, callback, timeoutMs, request } = message;
    const over = timeoutMs === null ? given : AbortSignal.any([given, AbortSignal.timeout(timeoutMs)]);
    const to = new URL(callback.startsWith(":") ? `http://${from}${callback}` : callback);
    try {
      const ran = await apps.call(version, { ticket, listener: kind === "listener", callback: to, request, over });
      return answer("process", ran.reply, {
        ...(ran.refused && { [REFUSED_HEADER]: JSON.stringify(ran.refused) }),
        ...(ran.stopped && { [STOP_HEADER]: ran.stopped }),
      });
    } catch (error) {
      if (error instanceof CallStopped) return failed(error.failure, error.detail);
      throw error;
    }
  };

  const held = ({ ticket, bytes }: HeldMessage): Response => {
    const refused = apps.held(ticket, bytes);
    return refused ? Response.json(refused) : new Response(null, { status: 204 });
  };

  const server = Bun.serve({
    port,
    idleTimeout: 0,
    maxRequestBodySize: MESSAGE_BYTES,
    async fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (req.method === "GET" && pathname === "/status") {
        const { running: processes, vanished, killed } = apps;
        return Response.json({ ...confinement.facts, processes, vanished, killed } satisfies SandboxFacts);
      }
      if (req.method === "POST" && pathname === "/held") return held((await req.json()) as HeldMessage);
      if (req.method !== "POST" || pathname !== "/call") return new Response(null, { status: 404 });
      const address = srv.requestIP(req)?.address.replace(/^::ffff:/, "") ?? "";
      const from = address.includes(":") ? `[${address}]` : address;
      return call((await req.json()) as CallMessage, from, req.signal);
    },
    error(error) {
      say("error", "a call failed in the supervisor", { error: String(error) });
      return new Response(null, { status: 500 });
    },
  });

  return {
    /** A build's memory, for as long as it runs (ADR 0402 §11): see `Apps.build`. */
    build: (signal: AbortSignal) => apps.build(signal),
    async stop() {
      server.stop();
      await apps.close();
      rmSync(PROCESSES, { recursive: true, force: true });
    },
  };
}
