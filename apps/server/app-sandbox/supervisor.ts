import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  APP_SANDBOX_PORT,
  type AppAnswer,
  type AppFailure,
  type AppProgram,
  type CallMessage,
  REFUSED_HEADER,
  REPLY_HEADER,
  type ReplyFrom,
  type SandboxFacts,
} from "@agenteschat/adapters/app-sandbox/protocol";
import type { Confinement } from "./confine";
import { AppProcess, CallStopped } from "./process";
import { BadProgram } from "./workerd-config";

/** Each app's process has a folder of its own in here. In the container's memory (`tmpfs`), so nothing outlives it. */
const PROCESSES = "/tmp/agentes-apps";
/** A call with its program: a bundle of 12 MiB, escaped as JSON, and an input. */
const MESSAGE_BYTES = 64 * 1024 * 1024;

export type Say = (level: "info" | "warn" | "error", msg: string, fields?: Record<string, unknown>) => void;

const answer = (from: ReplyFrom, body: Uint8Array | string, headers?: Record<string, string>) =>
  new Response(body, { headers: { ...headers, "content-type": "application/json", [REPLY_HEADER]: from } });

/** The App sandbox's own word, where a call got no reply from its process. */
const failed = (error: AppFailure, detail?: string) => {
  const logs: AppAnswer["logs"] = detail ? [{ level: "error", text: detail, at: Date.now() }] : [];
  return answer("supervisor", JSON.stringify({ ok: false, error, logs } satisfies AppAnswer));
};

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
  let vanished = 0;

  const start = ({ version, program }: CallMessage & { program: NonNullable<CallMessage["program"]> }) => {
    const ids = { versionId: version.id, appId: version.appId, orgId: version.orgId };
    const process: AppProcess = new AppProcess(
      program,
      join(PROCESSES, String(++started)),
      confinement,
      ({ byItself, code, signal }) => {
        if (processes.get(version.id) === process) processes.delete(version.id);
        // Nobody asked for it, so it is the platform's fault and not the app's (ADR 0402 §8).
        if (!byItself) return;
        vanished++;
        say("error", "an app's process ended by itself", { ...ids, code, signal });
      },
    );
    processes.set(version.id, process);
    return process;
  };

  const call = async (message: CallMessage, from: string, given: AbortSignal): Promise<Response> => {
    if (confinement.facts.sockets === "none") {
      return failed({ code: "unreachable", reason: "kernel_too_old", retryable: false });
    }
    const { version, program, ticket, callback, timeoutMs, request } = message;
    const over = timeoutMs === null ? given : AbortSignal.any([given, AbortSignal.timeout(timeoutMs)]);
    let process = processes.get(version.id);
    if (!process) {
      if (!program) return answer("needs-program", "");
      // A program made by a newer server, for a runtime this one doesn't have (ADR 0402 §13).
      if (program.compatibilityDate.replaceAll("-", "") > (confinement.facts.runtime.split(".")[1] ?? "")) {
        return failed({ code: "failed", reason: "runtime_too_old", retryable: false });
      }
    }
    try {
      process ??= start({ ...message, program: program as AppProgram });
      const to = callback.startsWith(":") ? `http://${from}${callback}` : callback;
      const { reply, refused } = await process.call({ ticket, callback: new URL(to), request, over });
      return answer("process", reply, refused && { [REFUSED_HEADER]: JSON.stringify(refused) });
    } catch (error) {
      if (error instanceof BadProgram)
        return failed({ code: "failed", reason: "did_not_load", retryable: false }, error.message);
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
        return Response.json({
          ...confinement.facts,
          processes: processes.size,
          vanished,
        } satisfies SandboxFacts);
      }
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
    async stop() {
      server.stop();
      await Promise.all([...processes.values()].map((process) => process.end()));
      rmSync(PROCESSES, { recursive: true, force: true });
    },
  };
}
