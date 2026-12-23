import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  APP_SANDBOX_PORT,
  type AppFailure,
  type CallMessage,
  type CallReply,
  type SandboxFacts,
} from "@agenteschat/adapters/app-sandbox/protocol";
import type { Confinement } from "./confine";
import { AppProcess, CallStopped } from "./process";

/** Each app's process has a folder of its own in here. In the container's memory (`tmpfs`), so nothing outlives it. */
const PROCESSES = "/tmp/agentes-apps";
/** A call with its program: a bundle of 12 MiB, escaped as JSON, and an input. */
const MESSAGE_BYTES = 64 * 1024 * 1024;

export type Say = (level: "info" | "warn" | "error", msg: string, fields?: Record<string, unknown>) => void;

const failed = (error: AppFailure, detail?: string): CallReply => ({
  ok: false,
  error,
  logs: detail ? [{ level: "error", text: detail, at: Date.now() }] : [],
});

/**
 * The App sandbox's one process that is no app's (ADR 0402 §1): starts, watches and ends those that are, one per
 * Version, and is the only thing they talk to. It keeps no code: whoever calls a Version with no process here is asked
 * for its program.
 */
export function startSupervisor(confinement: Confinement, say: Say, port = APP_SANDBOX_PORT) {
  rmSync(PROCESSES, { recursive: true, force: true });
  mkdirSync(PROCESSES, { recursive: true, mode: 0o700 });
  const processes = new Map<string, AppProcess>();
  let started = 0;

  const start = ({ version, program }: CallMessage & { program: NonNullable<CallMessage["program"]> }) => {
    const ids = { versionId: version.id, appId: version.appId, orgId: version.orgId };
    const process: AppProcess = new AppProcess(
      version,
      program,
      join(PROCESSES, String(++started)),
      confinement,
      ({ byItself, code, signal }) => {
        if (processes.get(version.id) === process) processes.delete(version.id);
        // Nobody asked for it, so it is the platform's fault and not the app's (ADR 0402 §8).
        if (byItself) say("error", "an app's process ended by itself", { ...ids, code, signal });
      },
    );
    processes.set(version.id, process);
    return process;
  };

  const call = async (message: CallMessage, from: string, given: AbortSignal): Promise<CallReply | Uint8Array> => {
    if (confinement.sockets === "none") {
      return failed({ code: "unreachable", reason: "kernel_too_old", retryable: false });
    }
    const { version, program, ticket, callback, timeoutMs, request } = message;
    const over = timeoutMs === null ? given : AbortSignal.any([given, AbortSignal.timeout(timeoutMs)]);
    let process = processes.get(version.id);
    if (!process) {
      if (!program) return { needs: "program" };
      // A program made by a newer server, for a runtime this one doesn't have (ADR 0402 §13).
      if (program.compatibilityDate.replaceAll("-", "") > (confinement.runtime.split(".")[1] ?? "")) {
        return failed({ code: "failed", reason: "runtime_too_old", retryable: false });
      }
      process = start({ ...message, program });
    }
    try {
      const to = callback.startsWith(":") ? `http://${from}${callback}` : callback;
      return await process.call({ ticket, callback: new URL(to), request, over });
    } catch (error) {
      if (error instanceof CallStopped) return failed(error.failure, error.detail);
      throw error;
    }
  };

  const server = Bun.serve({
    port,
    idleTimeout: 0,
    maxRequestBodySize: MESSAGE_BYTES,
    async fetch(req, srv) {
      const { pathname } = new URL(req.url);
      if (req.method === "GET" && pathname === "/status") {
        const { kernel, landlockAbi, sockets, runtime } = confinement;
        return Response.json({
          kernel,
          landlockAbi,
          sockets,
          runtime,
          processes: processes.size,
        } satisfies SandboxFacts);
      }
      if (req.method !== "POST" || pathname !== "/call") return new Response(null, { status: 404 });
      const address = srv.requestIP(req)?.address.replace(/^::ffff:/, "") ?? "";
      const from = address.includes(":") ? `[${address}]` : address;
      const reply = await call((await req.json()) as CallMessage, from, req.signal);
      return reply instanceof Uint8Array
        ? new Response(reply, { headers: { "content-type": "application/json" } })
        : Response.json(reply);
    },
    error(error) {
      say("error", "a call failed in the supervisor", { error: String(error) });
      return new Response(null, { status: 500 });
    },
  });

  return {
    async stop() {
      server.stop();
      await Promise.all([...processes.values()].map((process) => process.end()));
      rmSync(PROCESSES, { recursive: true, force: true });
    },
  };
}
