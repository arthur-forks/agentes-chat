import { lookup } from "node:dns/promises";
import { createWriteStream, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  APP_BUILD_BYTES,
  APP_BUILD_MS,
  APP_BUILD_WAIT_MS,
  APP_CALL_MS,
  APP_LAST_LINE_BYTES,
  APP_MEMORY_BYTES,
  APP_SOURCE_BYTES,
  APP_SOURCE_FILES,
  APP_STAGE_BYTES,
  APP_WATCH_MS,
} from "@agenteschat/adapters/app-guards";
import { processReply } from "@agenteschat/adapters/app-sandbox";
import type { Stage, StageEnd } from "@agenteschat/adapters/app-sandbox/build/pipeline";
import { pathProblem } from "@agenteschat/adapters/app-sandbox/build/source";
import type { Incoming } from "@agenteschat/adapters/app-sandbox/build/wire";
import type {
  AppAnswer,
  AppProgram,
  AppRequest,
  BuildMessage,
  BuildReply,
} from "@agenteschat/adapters/app-sandbox/protocol";
import type { Apps } from "./apps";
import type { Confinement } from "./confine";
import { computedBy, container, kernelKills, ownMemory } from "./kernel";
import type { BuildRoom, Container } from "./memory";
import { AppProcess, CallStopped } from "./process";
import type { Say } from "./supervisor";

/** Where builds keep their files: a volume of this service's own (`docker-compose.yml`), for its memory is the apps'. */
const BUILDS = "/builds";

/** What a build made, and what is left to do once it was read. */
export interface Built {
  reply: BuildReply;
  /** The files that follow it. */
  paths: string[];
  done: () => void;
}
const failed = (reason: string, retryable: boolean): BuildReply => ({
  ok: false,
  error: { code: "unreachable", reason, retryable },
});

/**
 * The builds of Versions (ADR 0402 §11), those the platform begins by itself behind every one that a person waits for:
 * one of a workspace at a time, each once its memory can be had, with every stage a
 * confined process that is read every 50 ms and ended at a limit. `pipeline.ts` says what the stages are.
 */
export class Builds {
  /** Each workspace's last build in line. */
  private readonly lines = new Map<string, Promise<void>>();
  private readonly memory: Container = container();
  private readonly hasFolder: boolean;
  private started = 0;
  /** Builds that people asked for and aren't over, and who hears that one more came, or that the last of them is over. */
  private people = 0;
  private readonly crowd = new EventTarget();

  constructor(
    private readonly confinement: Confinement,
    private readonly apps: Pick<Apps, "build" | "used">,
    private readonly say: Say,
    private readonly waitMs = APP_BUILD_WAIT_MS,
  ) {
    this.hasFolder = this.emptied();
  }

  /** Reads the source off `incoming`, waits, builds. `callback`: the server that asked. */
  async build(message: BuildMessage, incoming: Incoming, callback: URL, given: AbortSignal): Promise<Built> {
    const { orgId, byPlatform } = message;
    const answer = (reply: BuildReply): Built => ({ reply, paths: [], done: () => {} });
    if (this.confinement.facts.sockets === "none") return answer(failed("kernel_too_old", false));
    if (!this.hasFolder) return answer(failed("no_build_folder", false));
    const dir = join(BUILDS, String(++this.started));
    if (!byPlatform && ++this.people === 1) this.crowd.dispatchEvent(new Event("came"));
    const done = () => rmSync(dir, { recursive: true, force: true });
    try {
      const waiting = AbortSignal.any([given, AbortSignal.timeout(this.waitMs)]);
      await receive(message, incoming, join(dir, "received"));
      const { leave, room } = await (byPlatform ? this.behind(orgId, waiting) : this.place(orgId, waiting));
      try {
        given.throwIfAborted();
        if (!room) {
          this.say("warn", "a build gave up waiting for memory", { orgId });
          done();
          return answer(failed("server_memory", true));
        }
        return { ...(await this.run(message, dir, callback, room, given)), done };
      } finally {
        leave?.();
      }
    } catch (error) {
      done();
      throw error;
    } finally {
      if (!byPlatform && --this.people === 0) this.crowd.dispatchEvent(new Event("gone"));
    }
  }

  /** The workspace's turn and memory to build in, or null of either once `signal` fires. */
  private async place(orgId: string, signal: AbortSignal) {
    const leave = await this.turn(orgId, signal);
    return { leave, room: leave && (await this.apps.build(signal).catch(() => null)) };
  }

  /** The same while no person's build waits or runs: it lets go of its place in line for the next that comes. */
  private async behind(orgId: string, signal: AbortSignal): Promise<Awaited<ReturnType<Builds["place"]>>> {
    while (!signal.aborted) {
      if (this.people > 0) {
        await this.hears("gone", signal);
        continue;
      }
      const came = new AbortController();
      const makeWay = () => came.abort();
      this.crowd.addEventListener("came", makeWay, { once: true });
      const { leave, room } = await this.place(orgId, AbortSignal.any([signal, came.signal]));
      this.crowd.removeEventListener("came", makeWay);
      if (room) return { leave, room };
      leave?.();
    }
    return { leave: null, room: null };
  }

  private hears(what: "gone", signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const over = () => {
        this.crowd.removeEventListener(what, over);
        signal.removeEventListener("abort", over);
        resolve();
      };
      this.crowd.addEventListener(what, over);
      signal.addEventListener("abort", over);
    });
  }

  /** The workspace's turn: until it is let go of, no other build of its starts. Null once `signal` fires. */
  private async turn(orgId: string, signal: AbortSignal): Promise<(() => void) | null> {
    const before = this.lines.get(orgId);
    const { promise, resolve } = Promise.withResolvers<void>();
    const mine = Promise.all([before, promise]).then(() => {
      if (this.lines.get(orgId) === mine) this.lines.delete(orgId);
    });
    this.lines.set(orgId, mine);
    const gaveUp = Promise.withResolvers<true>();
    signal.addEventListener("abort", () => gaveUp.resolve(true), { once: true });
    if (!(await Promise.race([before, gaveUp.promise]))) return resolve;
    resolve();
    return null;
  }

  private async run(
    { orgId, appId, byPlatform, ticket, files }: BuildMessage,
    dir: string,
    callback: URL,
    room: BuildRoom,
    given: AbortSignal,
  ): Promise<Omit<Built, "done">> {
    // Loaded with the first build: it brings a compiler's worth of paths and Zod, and an instance may never build.
    const { BuildRefused, buildApp } = await import("@agenteschat/adapters/app-sandbox/build/pipeline");
    const watch = new BuildWatch(this.confinement, this.memory, room, orgId, dir, given, {
      broke: (cause) => this.say("warn", "a build's app broke off", { orgId, cause }),
      computed: (cpuMs) => !byPlatform && this.apps.used.add({ appId, orgId }, { cpuMs }),
    });
    const startedAt = performance.now();
    const said = () => ({ orgId, ms: Math.round(performance.now() - startedAt), peakBytes: watch.peak });
    try {
      // The installer looks up no name: a name's question goes over UDP, which it has no socket for.
      const { address, family } = await lookup(callback.hostname.replace(/^\[|\]$/g, ""));
      const registry = new URL(`/npm/${ticket}/`, callback);
      registry.hostname = family === 6 ? `[${address}]` : address;
      const source = { source: join(dir, "received"), files: new Set(files.map(({ name }) => name)), registry };
      const built = await buildApp(watch, source);
      const listed = built.files.map(({ name, path }) => ({ name, size: statSync(path).size }));
      const facts = { ...built.facts, peakBytes: watch.peak };
      this.say("info", "an app was built", said());
      return { reply: { ok: true, facts, files: listed }, paths: built.files.map(({ path }) => path) };
    } catch (error) {
      given.throwIfAborted();
      if (!(error instanceof BuildRefused)) throw error;
      const { problems } = error;
      this.say("info", "a build was refused", {
        ...said(),
        problems: problems.map(({ kind, limit }) => limit ?? kind),
      });
      return { reply: { ok: false, problems }, paths: [] };
    } finally {
      watch.close();
      room.done();
    }
  }

  /** What an earlier run left, taken away. False: there is no folder to build in. */
  private emptied(): boolean {
    try {
      const probe = join(BUILDS, "probe");
      for (const name of new Bun.Glob("*").scanSync({ cwd: BUILDS, onlyFiles: false, dot: true }))
        rmSync(join(BUILDS, name), { recursive: true, force: true });
      mkdirSync(probe);
      rmSync(probe, { recursive: true });
      return true;
    } catch (error) {
      this.say("error", `the App sandbox builds no apps: it can't write to ${BUILDS} (SELF_HOSTING.md)`, {
        error: String(error),
      });
      return false;
    }
  }
}

/** The source written to `dir`. The server has checked it: this holds what it could do to this service. */
async function receive({ files }: BuildMessage, incoming: Incoming, dir: string) {
  const size = files.reduce((all, { size }) => all + size, 0);
  if (files.length > APP_SOURCE_FILES || size > APP_SOURCE_BYTES || files.some(({ name }) => pathProblem(name)))
    throw new Error("the server sent what is no app's source");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const { name, size } of files) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    await pipeline(Readable.from(incoming.bytes(size)), createWriteStream(path, { flags: "wx", mode: 0o600 }));
  }
}

/** Fails as a call past its time does, once `over` fires. */
const timedOut = (over: AbortSignal) =>
  new Promise<never>((_, fail) => {
    const tell = () => fail(new CallStopped({ code: "timed_out", retryable: true }));
    if (over.aborted) tell();
    over.addEventListener("abort", tell, { once: true });
  });

/** One of a build's processes. */
interface Watched {
  pid: number;
  /** The most it may hold. More only where the build as a whole may. */
  most?: number;
  kill: (why: { memory: number }) => void;
}

/** Where one build runs: its processes, started closed, and read all together until it is over. */
class BuildWatch {
  /** The most its processes held together. */
  peak = 0;
  private readonly processes = new Set<Watched>();
  private readonly timer = setInterval(() => this.look(), APP_WATCH_MS);
  private readonly over: AbortSignal;

  constructor(
    private readonly confinement: Confinement,
    private readonly memory: Container,
    private readonly room: BuildRoom,
    private readonly orgId: string,
    readonly dir: string,
    given: AbortSignal,
    private readonly tell: { broke: (cause: string) => void; computed: (cpuMs: number) => void },
  ) {
    this.over = AbortSignal.any([given, AbortSignal.timeout(APP_BUILD_MS)]);
  }

  async run(stage: Stage): Promise<StageEnd> {
    const { openFiles } = await import("@agenteschat/adapters/app-sandbox/build/pipeline");
    if (this.over.aborted) return { code: null, outOfTime: true };
    const { stdio, close } = openFiles(stage);
    const killsBefore = kernelKills();
    const child = Bun.spawn([...this.confinement.stage(stage), ...stage.command], {
      cwd: stage.cwd,
      env: { HOME: stage.cwd, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...stage.env },
      stdio: stdio as ["ignore", number, number],
    });
    close();
    let stopped: { memory: number } | undefined;
    const kill = () => child.kill("SIGKILL");
    const watched = {
      pid: child.pid,
      kill: (why: { memory: number }) => {
        stopped ??= why;
        kill();
      },
    };
    this.over.addEventListener("abort", kill, { once: true });
    this.watch(watched);
    await child.exited;
    this.tell.computed(computedBy(child));
    this.processes.delete(watched);
    this.over.removeEventListener("abort", kill);
    const code = child.exitCode ?? child.signalCode;
    if (stopped) return { code, ...stopped };
    if (code === "SIGKILL" && kernelKills() > killsBefore) return { code, memory: this.most(0) };
    return { code, outOfTime: this.over.aborted };
  }

  /** The app's process as any other of its kind, but for its way out: there is none. */
  async declare(program: AppProgram): Promise<AppAnswer> {
    const { promise: ended, resolve: onEnd } = Promise.withResolvers<unknown>();
    const version = { id: "", appId: "", orgId: this.orgId };
    const process = new AppProcess(version, program, join(this.dir, "run"), this.confinement, onEnd, this.tell.broke);
    const watched = { pid: process.pid, most: APP_MEMORY_BYTES, kill: () => void process.end("memory") };
    this.watch(watched);
    // Its start counts too: an app may loop as it loads, and never come to be asked.
    const over = AbortSignal.any([this.over, AbortSignal.timeout(APP_CALL_MS.declaration)]);
    try {
      await Promise.race([process.ready, timedOut(over)]);
      const request = { kind: "declaration", name: "", input: null, caller: { via: "execution" } } satisfies AppRequest;
      const { reply } = await process.call({
        ticket: crypto.randomUUID(),
        listener: false,
        callback: null,
        sockets: 0,
        request: JSON.stringify(request),
        over,
      });
      return processReply(new TextDecoder().decode(reply), new Map());
    } catch (error) {
      if (!(error instanceof CallStopped)) throw error;
      const { failure, detail } = error;
      return { ok: false, error: failure, logs: detail ? [{ level: "error", text: detail, at: Date.now() }] : [] };
    } finally {
      await process.end("closed");
      await ended;
      this.tell.computed(process.computedMs());
      this.processes.delete(watched);
    }
  }

  close() {
    clearInterval(this.timer);
  }

  private watch(process: Watched) {
    this.processes.add(process);
    this.room.holds(process.pid);
  }

  /** What a build may hold now: 900 MB always, and up to 1.5 GiB of what nobody else holds, short of the last line. */
  private most(held: number): number {
    const free = this.memory.limit - (this.memory.held() - held) - APP_LAST_LINE_BYTES;
    return Math.min(APP_STAGE_BYTES, Math.max(APP_BUILD_BYTES, free));
  }

  private look() {
    const holding = [...this.processes].map((process) => ({ process, own: ownMemory(process.pid) ?? 0 }));
    const held = holding.reduce((all, { own }) => all + own, 0);
    this.peak = Math.max(this.peak, held);
    const most = this.most(held);
    for (const { process, own } of holding)
      if (held > most || own > (process.most ?? most)) process.kill({ memory: Math.min(most, process.most ?? most) });
  }
}
