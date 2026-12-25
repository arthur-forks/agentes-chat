import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:net";
import { join } from "node:path";
import { APP_DATA_BYTES, APP_START_MS } from "@agenteschat/adapters/app-guards";
import { causeOf } from "@agenteschat/adapters/app-sandbox/causes";
import {
  type AppEndReason,
  type AppFailure,
  type AppProgram,
  type AppStopReason,
  type AppVersionRef,
  KEY_HEADER,
  REPLY_BYTES,
  STOP_HEADER,
  stopMs,
  TICKET_HEADER,
} from "@agenteschat/adapters/app-sandbox/protocol";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { Computing, type ThreadTime } from "./computing";
import { type Confinement, WORKERD } from "./confine";
import { computedBy, kernelKills, ProcessReader } from "./kernel";
import type { MemoryHolder } from "./memory";
import { type OutboundCall, serveOutbound } from "./outbound";
import type { Sharer } from "./sharing";
import { processFiles } from "./workerd-config";

/** The end of what the runtime wrote about itself, kept to say why a program didn't load. */
const STDERR_CHARS = 4000;
/** What V8 writes as it ends a process whose heap is full. */
const HEAP_FULL = /V8 fatal error.*heap/;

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
  /** Always in flight, and told to stop before its process is ended for a new one. */
  listener: boolean;
  /** Where the code's requests go. */
  callback: URL | null;
  /** The port there that takes its WebSockets. */
  sockets: number;
  request: string;
  /** Fires at the call's time limit, or when the server gave it up. */
  over: AbortSignal;
  /** Fires once the server has it stop (`POST /stop`): its reason is the `AppStopReason`. */
  stop?: AbortSignal;
}

export interface ProcessReply {
  reply: Uint8Array;
  /** What this service itself refused on the call's way out. */
  refused?: AppFailure;
  /** The call was told to stop before it ended. */
  stopped?: AppStopReason;
}

/**
 * Why a process ended: at a limit, for its program, or (`idle`, `replaced`, `closed`, `suspended`) for no fault of
 * anybody's.
 */
export type EndReason = AppEndReason | "idle" | "replaced" | "closed" | "suspended" | "did_not_load";

/** What a call answers whose workspace was suspended. */
export const suspendedCall = () => new CallStopped({ code: "stopping", reason: "suspended", retryable: true });

interface Running extends OutboundCall {
  listener: boolean;
  stopped?: AppStopReason;
  cut: AbortController;
}

/** One Version's process: workerd, closed from outside (ADR 0402 §2, §3), with a folder and two sockets of its own. */
export class AppProcess implements MemoryHolder, Sharer {
  readonly orgId: string;
  readonly appId: string;
  /** What is resident, and what of it is its own, in bytes. As last read, like `thread`. */
  resident = 0;
  own = 0;
  /** The most that was resident since `mostHeld` was last asked. */
  private most = 0;
  thread: ThreadTime = { ran: 0, waited: 0 };
  /** What was its own as this second began, and as the one before did. */
  private second = { from: performance.now(), own: 0, before: 0 };
  lastUsed = performance.now();
  /** New calls go to another process of its app: it finishes those it has. */
  old = false;
  /** Null while it runs, and once it vanished: nobody ended it, and no limit did. */
  ended: EndReason | null = null;
  readonly startedAt = performance.now();
  /** It ran long enough to end a row of kills (ADR 0402 §8). */
  lasted = false;
  /** It answers calls. Fails with a `CallStopped` where it never came to that. */
  readonly ready: Promise<void>;

  private readonly calls = new Map<string, Running>();
  private readonly out: Server;
  private readonly child: Bun.Subprocess<"ignore", "ignore", "pipe">;
  private readonly reader: ProcessReader;
  private readonly key: string | null;
  private readonly computing = new Computing();
  private readonly gone = Promise.withResolvers<void>();
  private readonly kernelKillsBefore = kernelKills();
  /** The small call waits for its answer. */
  private asking = false;
  private stoppedAt: number | null = null;
  private stoppedMs = 0;
  /** What of its processor time was told already. */
  private toldMs = 0;
  private stderr = "";
  private heapFull = false;
  /** It answered once, so its program loads: an end that comes before is the app's fault, and told in its call. */
  private loaded = false;
  private exited = false;
  private emptied?: () => void;

  constructor(
    { orgId, appId }: AppVersionRef,
    program: AppProgram,
    private readonly dir: string,
    confinement: Confinement,
    /** Once it is gone and its memory is back, before any of its calls fails. */
    private readonly onEnd: (how: { code: number | null; signal: NodeJS.Signals | number | null }) => void,
    /** Hears why a connection failed that no ending explains. */
    private readonly onBroke: (cause: string) => void,
  ) {
    this.orgId = orgId;
    this.appId = appId;
    this.key = confinement.facts.sockets === "key" ? crypto.randomUUID() + crypto.randomUUID() : null;
    const files = processFiles(program, dir, this.key);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, { mode: 0o600 });
    this.out = serveOutbound(join(dir, "out.sock"), this.key, (ticket) => this.calls.get(ticket), onBroke);
    const command = [...confinement.closed(dir, { dataBytes: APP_DATA_BYTES }), WORKERD, "serve"];
    this.child = Bun.spawn([...command, join(dir, "config.capnp")], {
      env: {},
      cwd: dir,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
    this.reader = new ProcessReader(this.child.pid);
    const told = this.readStderr();
    void this.child.exited.then(() => told).then(() => this.settle());
    this.ready = this.whenReady(Object.keys(files));
    this.ready.catch(() => {});
  }

  get pid(): number {
    return this.child.pid;
  }
  get idle(): boolean {
    return this.loaded && !this.old && this.calls.size === 0;
  }
  get gained(): number {
    return Math.max(0, this.own - this.second.before);
  }
  get leaving(): boolean {
    return this.ended !== null || this.exited;
  }
  /** The ticket of one of its calls in flight. */
  get anyCall(): string | undefined {
    return this.calls.keys().next().value;
  }
  /** Milliseconds the supervisor has let it run. */
  get letRun(): number {
    return (this.stoppedAt ?? performance.now()) - this.startedAt - this.stoppedMs;
  }

  /** Reads what it holds and computes. True: it computed too long on end (ADR 0402 §10). */
  read(): boolean {
    const read = this.exited ? null : this.reader.read();
    // What has just ended holds nothing, and what it held is still to be told.
    if (!read?.resident) return false;
    Object.assign(this, read);
    this.most = Math.max(this.most, read.resident);
    const now = performance.now();
    if (now - this.second.from >= 1000) this.second = { from: now, own: this.own, before: this.second.own };
    const { letRun } = this;
    const computed = this.computing.read(letRun, read.thread);
    if (this.loaded && !this.asking && this.computing.due(letRun)) void this.smallCall();
    return computed;
  }

  /** The processor time it took since this was last asked, all its threads together. Once it is gone, the rest of it. */
  computedMs(): number {
    const all = this.exited ? computedBy(this.child) : (this.reader.computedMs() ?? this.toldMs);
    const more = Math.max(0, all - this.toldMs);
    this.toldMs += more;
    return more;
  }

  /** The most memory it held since this was last asked, in bytes. */
  mostHeld(): number {
    const { most } = this;
    this.most = this.exited ? 0 : this.resident;
    return most;
  }

  /** Runs one call and gives its reply as the process wrote it. */
  async call({ ticket, listener, callback, sockets, request, over, stop }: ProcessCall): Promise<ProcessReply> {
    // It never began.
    if (stop?.aborted) throw new CallStopped({ code: "stopping", reason: stop.reason, retryable: true });
    const call: Running = { callback, sockets, open: new Set(), listener, cut: new AbortController() };
    this.calls.set(ticket, call);
    stop?.addEventListener("abort", () => this.tellToStop(ticket, call, stop.reason), { once: true });
    try {
      const signal = AbortSignal.any([over, call.cut.signal]);
      const res = await this.send({ method: "POST", body: request, signal }, { [TICKET_HEADER]: ticket });
      const reply = await readCapped(res, REPLY_BYTES);
      if (!reply) throw new CallStopped({ code: "answer_too_large", retryable: false });
      this.computing.finished(this.letRun);
      return { reply, refused: call.refused, stopped: call.stopped };
    } catch (error) {
      if (error instanceof CallStopped) throw error;
      if (over.aborted) throw new CallStopped({ code: "timed_out", retryable: true });
      if (call.stopped) throw new CallStopped({ code: "stopping", reason: call.stopped, retryable: true });
      // The connection broke with the call in it: its process is gone, whoever ended it (ADR 0402 §8).
      await Promise.race([this.gone.promise, Bun.sleep(1000)]);
      if (!this.leaving) this.onBroke(`process: ${causeOf(error)}`);
      throw this.failure();
    } finally {
      this.calls.delete(ticket);
      this.lastUsed = performance.now();
      for (const cut of call.open) cut();
      if (this.calls.size === 0) this.emptied?.();
    }
  }

  /** Ends it at once, with every call it holds. */
  async end(why: EndReason): Promise<void> {
    this.ended ??= why;
    this.child.kill("SIGKILL");
    await this.gone.promise;
  }

  /**
   * Its Listeners' copies are told to stop and cut off 10 s later; every other call finishes. Back once it has none, or is
   * gone.
   */
  async drain(why: AppStopReason): Promise<void> {
    this.old = true;
    for (const [ticket, call] of this.calls) {
      if (call.listener) this.tellToStop(ticket, call, why);
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    this.emptied = resolve;
    if (this.calls.size === 0) resolve();
    await Promise.race([promise, this.gone.promise]);
  }

  /** Tells one of its calls why it has to stop, and cuts it off `stopMs` later. What it was told first stands. */
  private tellToStop(ticket: string, call: Running, why: AppStopReason) {
    if (call.stopped) return;
    call.stopped = why;
    const headers = { [TICKET_HEADER]: ticket, [STOP_HEADER]: why };
    this.send({ method: "POST", signal: call.cut.signal }, headers).catch(() => {});
    setTimeout(() => call.cut.abort(), stopMs(why));
  }

  stop() {
    if (this.stoppedAt !== null || this.leaving) return;
    this.child.kill("SIGSTOP");
    this.stoppedAt = performance.now();
  }
  go() {
    if (this.stoppedAt === null || this.leaving) return;
    this.child.kill("SIGCONT");
    this.stoppedMs += performance.now() - this.stoppedAt;
    this.stoppedAt = null;
  }

  /** What its calls fail with once it ended. */
  private failure(): CallStopped {
    const { ended } = this;
    if (ended === "did_not_load")
      return new CallStopped({ code: "failed", reason: "did_not_load", retryable: false }, this.stderr);
    if (ended === "suspended") return suspendedCall();
    const reason = ended === "memory" || ended === "computing" || ended === "server_memory" ? ended : undefined;
    return new CallStopped({ code: "unreachable", reason, retryable: true });
  }

  private send(init: RequestInit, headers: Record<string, string> = {}): Promise<Response> {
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

  /** The supervisor's own call, answered by the runtime part as soon as the app lets go of the thread (ADR 0402 §10). */
  private async smallCall(signal?: AbortSignal): Promise<boolean> {
    this.asking = true;
    try {
      const answered = (await this.send({ method: "GET", signal })).status === 204;
      if (answered) this.computing.finished(this.letRun);
      return answered;
    } catch {
      return false;
    } finally {
      this.asking = false;
    }
  }

  private async whenReady(files: string[]): Promise<void> {
    const deadline = AbortSignal.timeout(APP_START_MS);
    while (!deadline.aborted && !this.leaving) {
      if (await this.smallCall(deadline)) {
        this.loaded = true;
        // Read whole at the start. Left behind, they would be memory of the container's: the folder is in its /tmp.
        for (const name of files) rmSync(join(this.dir, name), { force: true });
        return;
      }
      await Bun.sleep(2);
    }
    if (!this.exited) await this.end("did_not_load");
    throw this.failure();
  }

  private async readStderr() {
    const decoder = new TextDecoder();
    for await (const chunk of this.child.stderr) {
      this.stderr += decoder.decode(chunk, { stream: true });
      this.heapFull ||= HEAP_FULL.test(this.stderr);
      this.stderr = this.stderr.slice(-STDERR_CHARS);
    }
  }

  private settle() {
    const { exitCode: code, signalCode: signal } = this.child;
    // V8 ends a process whose heap is full, and the kernel may end one before the watch does: both are the app's own
    // doing (ADR 0402 §8).
    const byKernel = signal === "SIGKILL" && kernelKills() > this.kernelKillsBefore;
    if (this.heapFull || byKernel) this.ended ??= "memory";
    if (!this.loaded) this.ended ??= "did_not_load";
    this.exited = true;
    this.reader.close();
    this.out.close();
    for (const { open } of this.calls.values()) for (const cut of open) cut();
    rmSync(this.dir, { recursive: true, force: true });
    this.onEnd({ code, signal });
    this.gone.resolve();
  }
}
