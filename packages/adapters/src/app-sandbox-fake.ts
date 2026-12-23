/**
 * The App sandbox for tests: runs an app's real code, one Bun worker per Version, with no service, kernel rules or
 * Docker. It keeps the adapter's promises (`packages/adapters/test/app-sandbox-contract.ts` holds both to the same
 * tests) and confines nothing: what closes an app from outside is proved on the real one, in CI's `app-sandbox` job.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppAnswer,
  type AppCall,
  type AppKillReason,
  type AppKills,
  AppRefusal,
  type AppSandbox,
  type AppSandboxStatus,
  answerAsk,
  answerWhole,
  appFailed,
  processReply,
  type Refusals,
  withCallLimits,
} from "./app-sandbox";
import type { AskMessage, FromWorker, ToWorker } from "./app-sandbox/fake-worker";
import { type CallInFlight, InFlight } from "./app-sandbox/in-flight";
import type { AppProgram } from "./app-sandbox/protocol";

export interface FakeAppSandbox extends AppSandbox {
  /** Stops answering and ends every process, as a service that went down; `up` brings it back. */
  down(): void;
  up(): void;
  /** Kills an app's processes, as at a limit it passed: with every call they hold, and one more kill in a row. */
  kill(appId: string, reason: AppKillReason): void;
}

interface RunningCall {
  ask: AppCall["ask"];
  held: CallInFlight;
  over: AbortController;
  refusals: Refusals;
  done: (answer: AppAnswer) => void;
}

export function createFakeAppSandbox(): FakeAppSandbox {
  let running = true;
  let next = 0;
  let root: string | null = null;
  const processes = new Map<string, FakeProcess>();
  const apps = new Map<string, InFlight>();
  const killed = new Map<string, AppKills>();
  const inFlightOf = (appId: string) => {
    const known = apps.get(appId) ?? new InFlight();
    apps.set(appId, known);
    return known;
  };

  class FakeProcess {
    readonly inFlight = new Map<number, RunningCall>();
    private readonly worker = new Worker(new URL("./app-sandbox/fake-worker.ts", import.meta.url).href);

    constructor(readonly version: AppCall["version"]) {
      this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        const call = this.inFlight.get(data.call);
        if (!call) return;
        if ("reply" in data) call.done(processReply(data.reply, call.refusals));
        else if ("broken" in data) this.end(appFailed("failed", false, { reason: "did_not_load" }));
        else void this.answer(call, data);
      };
      this.worker.onerror = () => this.end(appFailed("unreachable", true));
    }

    private async answer(call: RunningCall, { call: id, ask, url, method, headers, body }: AskMessage) {
      const request = new Request(url, { method, headers, body, redirect: "manual", signal: call.over.signal });
      const whole = answerWhole(
        () => {
          const refused = call.held.nextAnswer();
          if (refused) throw new AppRefusal(refused);
        },
        (bytes) => call.held.hand(bytes),
      );
      const answer = await answerAsk(call.ask, request, whole, call.refusals);
      const sent = { status: answer.status, headers: [...answer.headers] as [string, string][] };
      const bytes = answer.body ? await answer.arrayBuffer().catch(() => null) : null;
      this.post({ call: id, answer: ask, ...sent, body: bytes });
    }

    post(message: ToWorker) {
      this.worker.postMessage(message);
    }

    load(program: AppProgram) {
      root ??= mkdtempSync(join(tmpdir(), "agentes-fake-apps-"));
      const dir = join(root, String(++next));
      mkdirSync(dir);
      for (const [name, source] of Object.entries(program.modules)) writeFileSync(join(dir, name), source);
      this.post({ load: join(dir, program.main) });
    }

    end(answer: AppAnswer) {
      processes.delete(this.version.id);
      this.worker.terminate();
      for (const call of this.inFlight.values()) call.done(answer);
    }
  }

  const start = async (call: AppCall) => {
    const program = await call.program();
    const started = processes.get(call.version.id);
    if (started) return started;
    const process = new FakeProcess(call.version);
    processes.set(call.version.id, process);
    process.load(program);
    return process;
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
    const id = ++next;
    const over = new AbortController();
    const { promise, resolve } = Promise.withResolvers<AppAnswer>();
    const timer = timeoutMs === null ? undefined : setTimeout(() => resolve(appFailed("timed_out", true)), timeoutMs);
    const givenUp = () => resolve(appFailed("timed_out", true));
    call.signal?.addEventListener("abort", givenUp, { once: true });
    process.inFlight.set(id, { ask: call.ask, held, over, refusals: new Map(), done: resolve });
    process.post({ call: id, request });
    try {
      const answer = await promise;
      call.signal?.throwIfAborted();
      return answer;
    } finally {
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", givenUp);
      process.inFlight.delete(id);
      over.abort();
    }
  };

  const endAll = () => {
    for (const process of [...processes.values()]) process.end(appFailed("unreachable", true));
  };
  return {
    call: (call) => withCallLimits(call, (request, timeoutMs) => run(call, request, timeoutMs)),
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
    },
    kill(appId, reason) {
      const { inARow } = killed.get(appId) ?? { inARow: 0 };
      for (const process of [...processes.values()]) {
        if (process.version.appId !== appId) continue;
        killed.set(appId, { appId, orgId: process.version.orgId, inARow: inARow + 1, reason, at: Date.now() });
        process.end(appFailed("unreachable", true, { reason }));
      }
    },
    async close() {
      running = false;
      endAll();
      if (root) rmSync(root, { recursive: true, force: true });
      root = null;
    },
  };
}
