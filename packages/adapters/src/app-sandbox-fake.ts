/**
 * The App sandbox for tests: runs an app's real code, one Bun worker per Version, with no service, kernel rules or
 * Docker. It keeps the adapter's promises (`packages/adapters/test/app-sandbox-contract.ts` holds both to the same
 * tests) and confines nothing: what closes an app from outside is proved on the real one, in CI's `app-sandbox` job.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { APP_KILLS_IN_A_ROW } from "./app-guards";
import {
  type AppAnswer,
  type AppCall,
  type AppKillReason,
  type AppKills,
  AppRefusal,
  type AppSandbox,
  type AppSandboxStatus,
  AppSocketAnswer,
  type AppSocketHeard,
  type AppSocketOver,
  type AppStopReason,
  type AppUsed,
  answerAsk,
  answerWhole,
  appFailed,
  onStop,
  overOf,
  processReply,
  type Refusals,
  stoppedCall,
  withCallLimits,
} from "./app-sandbox";
import { type AppBuild, withBuildChecks } from "./app-sandbox/build/ask";
import type { NpmMirror } from "./app-sandbox/build/npm";
import { type BuildPlace, BuildRefused, buildApp, openFiles } from "./app-sandbox/build/pipeline";
import type { AskMessage, FromWorker, SocketDoes, ToWorker } from "./app-sandbox/fake-worker";
import { type CallInFlight, InFlight } from "./app-sandbox/in-flight";
import { type AppProgram, type BuildReply, stopMs } from "./app-sandbox/protocol";
import { Used } from "./app-sandbox/used";

/** The folders of apps still open: a test that closes no sandbox, or a run cut short, leaves none behind either. */
const folders = new Set<string>();
let isWatched = false;
const removeFolder = (folder: string) => {
  rmSync(folder, { recursive: true, force: true });
  folders.delete(folder);
};
function folderForApps() {
  if (!isWatched) process.once("exit", () => folders.forEach(removeFolder));
  isWatched = true;
  const folder = mkdtempSync(join(tmpdir(), "agentes-fake-apps-"));
  folders.add(folder);
  return folder;
}

export interface FakeAppSandbox extends AppSandbox {
  /**
   * Stops answering and ends every process, as a service that went down; `up` brings back another start of it, which
   * knows nothing of what apps used before.
   */
  down(): void;
  up(): void;
  /** Kills an app's processes, as at a limit it passed: with every call they hold, and one more kill in a row. */
  kill(appId: string, reason: AppKillReason): void;
  /** An app's processes computed for so long, one holding so much: neither can be read of a worker. */
  compute(app: Pick<AppUsed, "appId" | "orgId">, cpuMs: number, memoryBytes?: number): void;
  /** While `none`, a build answers as one that found no memory for 5 minutes. */
  noMemoryForBuilds(none: boolean): void;
}

interface RunningCall {
  ask: AppCall["ask"];
  listener: boolean;
  held: CallInFlight;
  over: AbortController;
  refusals: Refusals;
  done: (answer: AppAnswer) => void;
  sockets: Map<number, { hear: (does: SocketDoes) => void; over: (why: AppSocketOver) => void }>;
  /** Tells it to stop, and ends it 10 s later. */
  stop: (why: AppStopReason) => void;
}

/** The app's end of a socket whose code is in a worker: `tell` says to it what the server's end does. */
function socketOf(answer: AppSocketAnswer, tell: (does: SocketDoes) => void) {
  let waiting = 0;
  let isClosed = false;
  /** What the app said while nobody read it. Null: it is read as it comes. */
  let unread: SocketDoes[] | null = null;
  let heard: AppSocketHeard | undefined;
  const closed = (code: number, reason: string) => {
    if (isClosed) return;
    isClosed = true;
    waiting = 0;
    heard?.closed(code, reason);
  };
  const close = (code: number, reason: string) => {
    if (isClosed) return;
    tell({ closed: [code, reason] });
    setTimeout(() => closed(code, reason));
  };
  const hear = (does: SocketDoes) => {
    if (isClosed) return;
    if ("took" in does) waiting = Math.max(0, waiting - does.took);
    else if (unread) unread.push(does);
    else if ("says" in does) {
      tell({ took: Buffer.byteLength(does.says) });
      heard?.message(does.says);
    } else {
      // The runtime's own goodbye, answered as the other side of any WebSocket does.
      tell(does);
      closed(...does.closed);
    }
  };
  heard = answer.join({
    send(says) {
      waiting += Buffer.byteLength(says);
      tell({ says });
    },
    get waiting() {
      return waiting;
    },
    unfinished: 0,
    pause() {
      unread ??= [];
    },
    resume() {
      const said = unread ?? [];
      unread = null;
      for (const does of said) hear(does);
    },
    close: (code = 1005, reason = "") => close(code, reason),
    cut: () => close(1006, ""),
  });
  return {
    hear,
    over(why: AppSocketOver) {
      heard?.over(why);
      closed(1006, "");
    },
  };
}

/** `npmRegistry`: a stand-in's address (`packages/adapters/test/npm-registry.ts`). Left out, apps bring no packages. */
export function createFakeAppSandbox({ npmRegistry = null }: { npmRegistry?: string | null } = {}): FakeAppSandbox {
  let running = true;
  let noMemory = false;
  let next = 0;
  let root: string | null = null;
  let used = new Used();
  const processes = new Map<string, FakeProcess>();
  const apps = new Map<string, InFlight>();
  const killed = new Map<string, AppKills>();
  /** How often each workspace was suspended, and each app ended: a start that began before one comes to nothing. */
  const suspended = new Map<string, number>();
  const inFlightOf = (appId: string) => {
    const known = apps.get(appId) ?? new InFlight();
    apps.set(appId, known);
    return known;
  };

  class FakeProcess {
    readonly inFlight = new Map<number, RunningCall>();
    private readonly unread = new Map<number, AbortController>();
    private old = false;
    private readonly worker = new Worker(new URL("./app-sandbox/fake-worker.ts", import.meta.url).href);
    private dir = "";

    /** What its code says of itself, as the service's says it: it knows nothing of a folder here. */
    private asThere = (text: string) => (this.dir ? text.replaceAll(`${this.dir}/`, "file:///bundle/") : text);

    constructor(readonly version: AppCall["version"]) {
      this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        const call = this.inFlight.get(data.call);
        if (!call) return;
        if ("reply" in data) call.done(processReply(this.asThere(data.reply), call.refusals));
        else if ("broken" in data)
          this.end({
            ...appFailed("failed", false, { reason: "did_not_load" }),
            logs: [{ level: "error", text: data.broken, at: Date.now() }],
          });
        else if ("unread" in data) this.unread.get(data.unread)?.abort();
        else if ("socket" in data) call.sockets.get(data.socket)?.hear(data.does);
        else void this.answer(call, data);
      };
      this.worker.onerror = () => this.end(appFailed("unreachable", true));
    }

    private async answer(call: RunningCall, { call: id, ask, url, method, headers, body }: AskMessage) {
      const unread = new AbortController();
      this.unread.set(ask, unread);
      const signal = AbortSignal.any([call.over.signal, unread.signal]);
      const isLog = url === `${PLATFORM_URL}/listeners/log` && body !== null;
      const given = isLog ? this.asThere(new TextDecoder().decode(body)) : body;
      const request = new Request(url, { method, headers, body: given, redirect: "manual", signal });
      const whole = answerWhole(
        () => {
          const refused = call.held.nextAnswer();
          if (refused) throw new AppRefusal(refused);
        },
        (bytes) => call.held.hand(bytes),
      );
      const answer = await answerAsk(call.ask, request, whole, call.refusals);
      if (answer instanceof AppSocketAnswer) {
        this.unread.delete(ask);
        if (call.over.signal.aborted) return answer.drop();
        this.post({ call: id, socket: ask, protocol: answer.protocol });
        call.sockets.set(
          ask,
          socketOf(answer, (does) => this.post({ call: id, socket: ask, does })),
        );
        return;
      }
      const sent = { status: answer.status, headers: [...answer.headers] as [string, string][] };
      this.post({ call: id, answer: ask, ...sent, body: answer.body !== null });
      const reader = answer.body?.getReader();
      const drop = () => void reader?.cancel().catch(() => {});
      signal.addEventListener("abort", drop, { once: true });
      if (signal.aborted) drop();
      try {
        for (let read = await reader?.read(); read && !read.done; read = await reader?.read())
          this.post({ call: id, of: ask, piece: read.value });
        this.post({ call: id, of: ask, piece: null });
      } catch {
        this.post({ call: id, of: ask, piece: "broken" });
      } finally {
        signal.removeEventListener("abort", drop);
        this.unread.delete(ask);
      }
    }

    post(message: ToWorker) {
      this.worker.postMessage(message);
    }

    load(program: AppProgram) {
      root ??= folderForApps();
      const dir = join(root, String(++next));
      this.dir = dir;
      mkdirSync(dir);
      for (const [name, source] of Object.entries(program.modules)) writeFileSync(join(dir, name), source);
      this.post({ load: join(dir, program.main) });
    }

    /** Its new calls go elsewhere: a Listener's copy is told to stop, and it ends once the others are done. */
    retire(why: AppStopReason) {
      processes.delete(this.version.id);
      this.old = true;
      for (const call of this.inFlight.values()) if (call.listener) call.stop(why);
      this.left();
    }

    left() {
      if (this.old && this.inFlight.size === 0) this.worker.terminate();
    }

    end(answer: AppAnswer) {
      if (processes.get(this.version.id) === this) processes.delete(this.version.id);
      this.worker.terminate();
      for (const call of this.inFlight.values()) call.done(answer);
    }
  }

  const start = async (call: AppCall) => {
    const times = () => [call.version.orgId, call.version.appId].map((id) => suspended.get(id) ?? 0).join();
    const before = times();
    const program = await call.program();
    if (times() !== before) return null;
    const started = processes.get(call.version.id);
    if (started) return started;
    const process = new FakeProcess(call.version);
    processes.set(call.version.id, process);
    if (call.kind !== "declaration") used.add(call.version, { starts: 1 });
    process.load(program);
    return process;
  };

  const endAtOnce = (ids: readonly string[], of: (version: AppCall["version"]) => string) => {
    if (!running) return false;
    for (const id of ids) suspended.set(id, (suspended.get(id) ?? 0) + 1);
    for (const process of [...processes.values()])
      if (ids.includes(of(process.version))) process.end(stoppedCall("suspended"));
    return true;
  };

  const run = async (call: AppCall, request: string, timeoutMs: number | null): Promise<AppAnswer> => {
    if (!running) return appFailed("unreachable", true);
    const inFlight = inFlightOf(call.version.appId);
    const counted = call.kind !== "listener";
    const refused = counted ? inFlight.nextCall() : null;
    if (refused) return { ok: false, error: refused, logs: [] };
    const held = inFlight.enter(Buffer.byteLength(request), counted);
    try {
      return await runIn(call, request, timeoutMs, held);
    } finally {
      held.leave();
    }
  };
  const runIn = async (
    call: AppCall,
    request: string,
    timeoutMs: number | null,
    held: CallInFlight,
  ): Promise<AppAnswer> => {
    const process = processes.get(call.version.id) ?? (await start(call));
    if (!process) return stoppedCall("suspended");
    const id = ++next;
    const over = new AbortController();
    const { promise, resolve } = Promise.withResolvers<AppAnswer>();
    const timer = timeoutMs === null ? undefined : setTimeout(() => resolve(appFailed("timed_out", true)), timeoutMs);
    const givenUp = () => resolve(appFailed("timed_out", true));
    call.signal?.addEventListener("abort", givenUp, { once: true });
    const retired = new AbortController();
    process.inFlight.set(id, {
      ask: call.ask,
      listener: call.kind === "listener",
      held,
      over,
      refusals: new Map(),
      done: resolve,
      sockets: new Map(),
      stop: (why) => retired.abort(why),
    });
    process.post({ call: id, request });
    const stop = call.stop ? AbortSignal.any([call.stop, retired.signal]) : retired.signal;
    const { heard, end } = onStop(stop, (reason) => {
      process.post({ call: id, stop: reason });
      return setTimeout(() => resolve(stoppedCall(reason)), stopMs(reason));
    });
    let came: AppAnswer | null = null;
    try {
      const answer = await promise;
      came = answer;
      call.signal?.throwIfAborted();
      const stopped = heard();
      if (!stopped || (stopped === "cancelled" && answer.ok)) return answer;
      return { ...stoppedCall(stopped), logs: answer.logs };
    } finally {
      end();
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", givenUp);
      const its = process.inFlight.get(id)?.sockets.values() ?? [];
      process.inFlight.delete(id);
      process.left();
      over.abort();
      const why = overOf(call.kind, came, heard() !== null || call.signal?.aborted === true);
      for (const one of its) one.over(why);
    }
  };

  /** The build's real stages, with nothing around them. */
  const build = async (
    { files, appId, orgId, byPlatform }: AppBuild,
    mirror: NpmMirror,
  ): Promise<{ reply: BuildReply; files: Map<string, Uint8Array> }> => {
    root ??= folderForApps();
    const dir = join(root, String(++next));
    const received = join(dir, "received");
    for (const { path, data } of files) {
      mkdirSync(dirname(join(received, path)), { recursive: true });
      writeFileSync(join(received, path), data);
    }
    const registry: Bun.Server<undefined> = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => mirror.answer(new URL(req.url).pathname.slice(1), `${registry.url}`, req.headers.get("accept")),
    });
    const place: BuildPlace = {
      dir,
      async run(stage) {
        const { stdio, close } = openFiles(stage);
        const env = { HOME: dir, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...stage.env };
        const child = Bun.spawn(stage.command, { cwd: stage.cwd, env, stdio: stdio as ["ignore", number, number] });
        close();
        const code = await child.exited;
        if (!byPlatform)
          used.add({ appId, orgId }, { cpuMs: Number(child.resourceUsage()?.cpuTime.total ?? 0) / 1000 });
        return { code };
      },
      async declare(program) {
        const version = { id: `build-${++next}`, appId: `build-${next}`, orgId: "" };
        const ask = () => {
          throw new AppRefusal({ code: "failed", reason: "no_call", retryable: false });
        };
        const caller = { via: "execution" } as const;
        const answer = await sandbox.call({
          version,
          program: () => program,
          kind: "declaration",
          name: "",
          caller,
          ask,
        });
        processes.get(version.id)?.end(appFailed("unreachable", true));
        return answer;
      },
    };
    try {
      const names = new Set(files.map(({ path }) => path));
      const built = await buildApp(place, { source: received, files: names, registry: registry.url });
      const made = new Map<string, Uint8Array>();
      for (const { name, path } of built.files) made.set(name, await Bun.file(path).bytes());
      return { reply: { ok: true, facts: { ...built.facts, peakBytes: 0 }, files: [] }, files: made };
    } catch (error) {
      if (!(error instanceof BuildRefused)) throw error;
      return { reply: { ok: false, problems: error.problems }, files: new Map() };
    } finally {
      await registry.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const endAll = () => {
    for (const process of [...processes.values()]) process.end(appFailed("unreachable", true));
  };
  const sandbox: FakeAppSandbox = {
    build: async (asked) => {
      const answer = await withBuildChecks(asked, npmRegistry, async (mirror) =>
        running && !noMemory
          ? build(asked, mirror)
          : {
              reply: {
                ok: false,
                error: { code: "unreachable", retryable: true, reason: noMemory ? "server_memory" : undefined },
              },
              files: new Map(),
            },
      );
      asked.signal?.throwIfAborted();
      return answer;
    },
    call: (call) => withCallLimits(call, (request, timeoutMs) => run(call, request, timeoutMs)),
    async retire(appId, keep) {
      for (const process of [...processes.values()])
        if (process.version.appId === appId && !keep.includes(process.version.id)) process.retire("new_version");
    },
    suspend: async (orgIds) => endAtOnce(orgIds, ({ orgId }) => orgId),
    endApp: async (id) => endAtOnce([id], ({ appId }) => appId),
    used: async (kept) => (running ? structuredClone(used.take(kept)) : null),
    compute: (app, cpuMs, memoryBytes) => used.add(app, { cpuMs, memoryBytes }),
    status: async (): Promise<AppSandboxStatus> =>
      running
        ? {
            state: "on",
            kernel: "0.0.0",
            landlockAbi: 0,
            sockets: "landlock",
            runtime: "fake",
            processes: processes.size,
            vanished: 0,
            killed: [...killed.values()],
          }
        : { state: "unreachable" },
    down() {
      running = false;
      endAll();
    },
    up() {
      running = true;
      used = new Used();
    },
    kill(appId, reason) {
      const { inARow, times } = killed.get(appId) ?? { inARow: 0, times: [] };
      const last = [...times, Date.now()].slice(-APP_KILLS_IN_A_ROW);
      for (const process of [...processes.values()]) {
        if (process.version.appId !== appId) continue;
        killed.set(appId, { appId, orgId: process.version.orgId, inARow: inARow + 1, reason, times: last });
        used.add(process.version, { kill: reason });
        process.end(appFailed("unreachable", true, { reason }));
      }
    },
    noMemoryForBuilds(none) {
      noMemory = none;
    },
    async close() {
      running = false;
      endAll();
      if (root) removeFolder(root);
      root = null;
    },
  };
  return sandbox;
}
