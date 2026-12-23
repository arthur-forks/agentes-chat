import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:net";
import { join } from "node:path";
import { APP_START_MS } from "@agenteschat/adapters/app-guards";
import {
  type AppFailure,
  type AppProgram,
  KEY_HEADER,
  REPLY_BYTES,
  TICKET_HEADER,
} from "@agenteschat/adapters/app-sandbox/protocol";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { type Confinement, WORKERD } from "./confine";
import { type OutboundCall, serveOutbound } from "./outbound";
import { processFiles } from "./workerd-config";

/** The end of what the runtime wrote about itself, kept to say why a program didn't load. */
const STDERR_CHARS = 4000;

/** Why a call got no reply from its process. */
export class CallStopped extends Error {
  constructor(
    readonly failure: AppFailure,
    readonly detail?: string,
  ) {
    super(failure.code);
  }
}

export interface ProcessCall {
  ticket: string;
  /** Where the code's requests go. */
  callback: URL;
  request: string;
  /** Fires at the call's time limit, or when the server gave it up. */
  over: AbortSignal;
}

/** One Version's process: workerd, closed from outside (ADR 0402 §2, §3), with a folder and two sockets of its own. */
export class AppProcess {
  private readonly calls = new Map<string, OutboundCall>();
  private readonly out: Server;
  private readonly child: Bun.Subprocess<"ignore", "ignore", "pipe">;
  private readonly key: string | null;
  private readonly ready: Promise<void>;
  private stderr = "";
  /** It answered once, so its program loads: an end that comes before is the app's fault, and told in its call. */
  private loaded = false;
  /** Set when this service ended it: anything else that ends is not the service's doing. */
  private ending = false;
  private exited = false;

  constructor(
    program: AppProgram,
    private readonly dir: string,
    confinement: Confinement,
    private readonly onEnd: (how: {
      byItself: boolean;
      code: number | null;
      signal: NodeJS.Signals | number | null;
    }) => void,
  ) {
    this.key = confinement.facts.sockets === "key" ? crypto.randomUUID() + crypto.randomUUID() : null;
    const files = processFiles(program, dir, this.key);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, { mode: 0o600 });
    this.out = serveOutbound(join(dir, "out.sock"), this.key, (ticket) => this.calls.get(ticket));
    this.child = Bun.spawn([...confinement.closed(dir), WORKERD, "serve", join(dir, "config.capnp")], {
      env: {},
      cwd: dir,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
    void this.readStderr();
    void this.child.exited.then(() => this.gone());
    this.ready = this.whenReady(Object.keys(files));
    this.ready.catch(() => {});
  }

  /**
   * Runs one call and gives its reply as the process wrote it, with what this service itself refused on its way out.
   */
  async call(call: ProcessCall): Promise<{ reply: Uint8Array; refused?: AppFailure }> {
    const outbound: OutboundCall = { callback: call.callback, open: new Set() };
    try {
      await Promise.race([this.ready, rejectWhen(call.over)]);
      this.calls.set(call.ticket, outbound);
      const res = await this.send({ method: "POST", body: call.request, signal: call.over }, call.ticket);
      const reply = await readCapped(res, REPLY_BYTES);
      if (!reply) throw new CallStopped({ code: "answer_too_large", retryable: false });
      return { reply, refused: outbound.refused };
    } catch (error) {
      if (error instanceof CallStopped) throw error;
      // The connection broke with the call in it: its process is gone, whoever ended it (ADR 0402 §8).
      throw new CallStopped({ code: call.over.aborted ? "timed_out" : "unreachable", retryable: true });
    } finally {
      this.calls.delete(call.ticket);
      for (const socket of outbound.open) socket.destroy();
    }
  }

  /** Ends it at once, with every call it holds. */
  async end(): Promise<void> {
    this.ending = true;
    this.child.kill("SIGKILL");
    await this.child.exited;
  }

  private send(init: RequestInit, ticket = ""): Promise<Response> {
    const headers: Record<string, string> = { [TICKET_HEADER]: ticket };
    if (this.key) headers[KEY_HEADER] = this.key;
    // `keepalive: false`: Bun sends a request again by itself when a kept connection turns out to be gone, and a call is
    // never made twice.
    return fetch("http://app/", {
      ...init,
      headers,
      unix: join(this.dir, "in.sock"),
      keepalive: false,
      timeout: false,
      redirect: "manual",
      decompress: false,
    } as BunFetchRequestInit);
  }

  private async whenReady(files: string[]): Promise<void> {
    const deadline = performance.now() + APP_START_MS;
    while (performance.now() < deadline && !this.exited) {
      const up = await this.send({ method: "GET", signal: AbortSignal.timeout(APP_START_MS) }).then(
        (res) => res.status === 204,
        () => false,
      );
      if (up) {
        this.loaded = true;
        // Read whole at the start. Left behind, they would be memory of the container's: the folder is in its /tmp.
        for (const name of files) rmSync(join(this.dir, name), { force: true });
        return;
      }
      await Bun.sleep(2);
    }
    const detail = this.stderr;
    void this.end();
    throw new CallStopped({ code: "failed", reason: "did_not_load", retryable: false }, detail);
  }

  private async readStderr() {
    const decoder = new TextDecoder();
    for await (const chunk of this.child.stderr) {
      this.stderr = (this.stderr + decoder.decode(chunk, { stream: true })).slice(-STDERR_CHARS);
    }
  }

  private gone() {
    this.exited = true;
    this.out.close();
    for (const { open } of this.calls.values()) for (const socket of open) socket.destroy();
    rmSync(this.dir, { recursive: true, force: true });
    this.onEnd({ byItself: this.loaded && !this.ending, code: this.child.exitCode, signal: this.child.signalCode });
  }
}

async function rejectWhen(signal: AbortSignal): Promise<never> {
  if (!signal.aborted) await once(signal, "abort");
  throw new CallStopped({ code: "timed_out", retryable: true });
}
