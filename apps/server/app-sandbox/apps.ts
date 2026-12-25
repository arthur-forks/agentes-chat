import { join } from "node:path";
import {
  APP_IDLE_MS,
  APP_KILLS_IN_A_ROW,
  APP_LASTING_MS,
  APP_MEMORY_BYTES,
  APP_OLD_VERSION_MS,
  APP_PERIOD_MS,
  APP_REPLACE_BYTES,
  APP_REPLACE_EVERY_MS,
  APP_ROOM_WAIT_MS,
  APP_START_BYTES,
  APP_TIGHT_WATCH_MS,
  APP_WATCH_MS,
} from "@agenteschat/adapters/app-guards";
import { causeOf, tellCauses } from "@agenteschat/adapters/app-sandbox/causes";
import { type CallInFlight, InFlight } from "@agenteschat/adapters/app-sandbox/in-flight";
import {
  type AppFailure,
  type AppKillReason,
  type AppKills,
  type AppProgram,
  type AppStopReason,
  type AppVersionRef,
  PROGRAM_HEADER,
  type RetireMessage,
  type StopMessage,
  type SuspendMessage,
  TICKET_HEADER,
  type UsedBatch,
  type UsedKept,
} from "@agenteschat/adapters/app-sandbox/protocol";
import { Used } from "@agenteschat/adapters/app-sandbox/used";
import type { Confinement } from "./confine";
import { container, ownMemory, processors } from "./kernel";
import { type BuildRoom, Memory } from "./memory";
import { AppProcess, CallStopped, type EndReason, type ProcessCall, type ProcessReply, suspendedCall } from "./process";
import { Sharing } from "./sharing";
import type { Say } from "./supervisor";
import { BadProgram } from "./workerd-config";

/** A replacement whose program couldn't be had is tried again after it. */
const AGAIN_MS = 5000;

const NO_SERVER: AppFailure = { code: "unreachable", reason: "server", retryable: true };

/** What is kept of an app, whichever of its Versions run. It outlives their processes: it is small, and is a memory. */
interface App {
  id: string;
  orgId: string;
  inFlight: InFlight;
  /** What a start of it needs: what its last new process held once it answered. */
  startBytes: number;
  /** No process of it is replaced before then. */
  replaceFrom: number;
  kills?: AppKills;
}

/** A Version's place here: its process, and the one that is starting to take its new calls. */
interface Place {
  version: AppVersionRef;
  app: App;
  current?: AppProcess;
  start?: Start;
}

/** A call of a running app, which the server that made it answers for. A build's has nobody. */
interface AppsCall extends Omit<ProcessCall, "stop"> {
  callback: URL;
}

interface Caller extends AppsCall {
  stop: AbortSignal;
  /** Fires `stop`. */
  tellToStop(why: AppStopReason): void;
  held: CallInFlight;
  app: App;
  /** Settles once the server was asked for the program in this call's name: until then the call can't be let go of. */
  lent?: Promise<unknown>;
}

/** A process on its way, for everyone who waits for it. */
interface Start {
  /** The calls in whose name the server can be asked for the program. */
  callers: Set<Caller>;
  /** It has its memory, so nobody is refused for want of it any more. */
  roomy: boolean;
  /** Fires when nobody waits for it any more. */
  dropped: AbortController;
  /** Its workspace was suspended meanwhile, or its app ended at once: no process comes of it. */
  suspended: boolean;
  process: Promise<AppProcess>;
}

const rejectWhen = (signal: AbortSignal, why: () => CallStopped): Promise<never> => {
  const { promise, reject } = Promise.withResolvers<never>();
  if (signal.aborted) reject(why());
  else signal.addEventListener("abort", () => reject(why()), { once: true });
  return promise;
};

/**
 * The apps' processes (ADR 0402 §7 to §10): starts one on a Version's first call, reads them all every 50 ms, and stops,
 * replaces or kills them by the rules of `memory.ts`, `computing.ts` and `sharing.ts`.
 */
export class Apps {
  private readonly apps = new Map<string, App>();
  private readonly places = new Map<string, Place>();
  private readonly calls = new Map<string, Caller>();
  /** Every process whose memory is not back yet. */
  private readonly processes = new Set<AppProcess>();
  private readonly memory: Memory<AppProcess>;
  private readonly sharing = new Sharing<AppProcess>(processors());
  /** What the apps and their builds used (ADR 0413 §3). */
  readonly used = new Used();
  private planDue = 0;
  private started = 0;
  private closed = false;
  private readonly watch: Promise<void>;
  /** Processes that ended with nobody ending them. */
  vanished = 0;
  /** What broke between here and a process, or the server, with neither of them known to be gone. */
  private readonly broke = tellCauses((cause, times) =>
    this.say("warn", "a call or a request of an app's broke off on its way", { cause, times }),
  );

  constructor(
    private readonly confinement: Confinement,
    /** Each process has a folder of its own in here. */
    private readonly dir: string,
    private readonly say: Say,
  ) {
    this.memory = new Memory(
      container(),
      () => [...this.processes],
      ownMemory,
      (process, why) => void this.end(process, why),
    );
    this.watch = this.keepWatch();
  }

  get running(): number {
    return [...this.processes].filter(({ leaving }) => !leaving).length;
  }
  get killed(): AppKills[] {
    return [...this.apps.values()].flatMap(({ kills }) => kills ?? []);
  }

  /** What was used since the last batch that is kept, by what runs too: a Listener's copy may run for days. */
  takeUsed(kept: UsedKept | null): UsedBatch {
    for (const process of this.processes)
      this.used.add(process, { cpuMs: process.computedMs(), memoryBytes: process.mostHeld() });
    return this.used.take(kept);
  }

  /** Runs one call of a Version, in its process or in one started for it. Fails with a `CallStopped`. */
  async call(version: AppVersionRef, call: AppsCall): Promise<ProcessReply> {
    const app = this.appOf(version);
    const counted = !call.listener;
    const refused = counted ? app.inFlight.nextCall() : null;
    if (refused) throw new CallStopped(refused);
    const stop = new AbortController();
    const held = app.inFlight.enter(Buffer.byteLength(call.request), counted);
    const caller: Caller = { ...call, app, held, stop: stop.signal, tellToStop: (why) => stop.abort(why) };
    this.calls.set(call.ticket, caller);
    try {
      let process: AppProcess;
      // It may have ended, or grown old, since its first answer.
      do process = await this.processFor(version, app, caller);
      while (process.leaving || process.old);
      return await process.call(caller);
    } finally {
      this.calls.delete(call.ticket);
      caller.held.leave();
      await caller.lent;
    }
  }

  /** What a call is about to be handed whole, and then what it was (`POST /held`). Why not, where it may not. */
  held(ticket: string, bytes?: number): AppFailure | null {
    const caller = this.calls.get(ticket);
    if (!caller) return null;
    if (bytes === undefined) return caller.held.nextAnswer();
    caller.held.hand(bytes);
    return null;
  }

  /** The server has a call stop (`POST /stop`). */
  stopCall({ ticket, reason }: StopMessage) {
    this.calls.get(ticket)?.tellToStop(reason);
  }

  /** A build's 900 MB (ADR 0402 §11), once they can be had. Fails when `signal` fires. */
  build(signal: AbortSignal): Promise<BuildRoom> {
    return this.memory.build(signal);
  }

  async close() {
    this.closed = true;
    await this.watch;
    this.sharing.end();
    await Promise.all([...this.processes].map((process) => process.end("closed")));
  }

  private appOf({ appId, orgId }: Pick<AppVersionRef, "appId" | "orgId">): App {
    let app = this.apps.get(appId);
    if (!app) {
      app = { id: appId, orgId, inFlight: new InFlight(), startBytes: APP_START_BYTES, replaceFrom: 0 };
      this.apps.set(appId, app);
    }
    return app;
  }

  private processFor(version: AppVersionRef, app: App, caller: Caller): Promise<AppProcess> {
    let place = this.places.get(version.id);
    if (!place) {
      place = { version, app };
      this.places.set(version.id, place);
    }
    // One that is ending is still there until the kernel says it is gone.
    if (place.current && !place.current.leaving) {
      this.replace(place, caller);
      return Promise.resolve(place.current);
    }
    place.start ??= this.start(place, new Set());
    return this.join(place.start, caller);
  }

  private async join(start: Start, caller: Caller): Promise<AppProcess> {
    const noRoom = new CallStopped({ code: "rate_limited", seconds: APP_ROOM_WAIT_MS / 1000, retryable: true });
    const left = new AbortController();
    const timer = setTimeout(() => !start.roomy && left.abort(noRoom), APP_ROOM_WAIT_MS);
    start.callers.add(caller);
    try {
      return await Promise.race([
        start.process,
        rejectWhen(left.signal, () => noRoom),
        rejectWhen(caller.over, () => (start.roomy ? new CallStopped({ code: "timed_out", retryable: true }) : noRoom)),
      ]);
    } finally {
      clearTimeout(timer);
      start.callers.delete(caller);
      if (start.callers.size === 0) start.dropped.abort(noRoom);
    }
  }

  /** Starts a process that takes the place's new calls. `release`: its memory, where it was had before. */
  private start(place: Place, callers: Set<Caller>, release?: () => void): Start {
    const dropped = new AbortController();
    const start: Start = {
      callers,
      roomy: release !== undefined,
      dropped,
      suspended: false,
      process: Promise.resolve().then(() => this.launch(place, start, release)),
    };
    const settled = () => {
      if (place.start === start) place.start = undefined;
      this.tidy(place);
    };
    start.process.then(settled, settled);
    return start;
  }

  private async launch(place: Place, start: Start, given?: () => void): Promise<AppProcess> {
    const { version, app } = place;
    const release = given ?? (await this.memory.room(version.orgId, app.startBytes, start.dropped.signal));
    start.roomy = true;
    try {
      const program = await this.programFor(start);
      if (start.suspended) throw suspendedCall();
      // A program made by a newer server, for a runtime this one doesn't have (ADR 0402 §13).
      if (program.compatibilityDate.replaceAll("-", "") > (this.confinement.facts.runtime.split(".")[1] ?? ""))
        throw new CallStopped({ code: "failed", reason: "runtime_too_old", retryable: false });
      const process = this.spawn(place, program);
      await process.ready;
      process.read();
      app.startBytes = Math.max(APP_START_BYTES, process.own);
      place.current = process;
      return process;
    } catch (error) {
      if (!(error instanceof BadProgram)) throw error;
      throw new CallStopped({ code: "failed", reason: "did_not_load", retryable: false }, error.message);
    } finally {
      release();
    }
  }

  private spawn(place: Place, program: AppProgram): AppProcess {
    const process: AppProcess = new AppProcess(
      place.version,
      program,
      join(this.dir, String(++this.started)),
      this.confinement,
      (how) => {
        this.processes.delete(process);
        if (place.current === process) place.current = undefined;
        this.tidy(place);
        this.used.add(process, { cpuMs: process.computedMs(), memoryBytes: process.mostHeld() });
        this.count(place, process, how);
      },
      this.broke,
    );
    this.processes.add(process);
    this.used.add(process, { starts: 1 });
    return process;
  }

  /** The Version's program, asked for in the name of a call that waits for it: this service keeps no code. */
  private async programFor(start: Start): Promise<AppProgram> {
    for (;;) {
      const [caller] = start.callers;
      if (!caller) throw new CallStopped(NO_SERVER);
      const asked = this.askProgram(caller);
      caller.lent = asked;
      const program = await asked;
      if (program) return program;
      // That call is over, or its server gone or unable to read it. Another's may do.
      start.callers.delete(caller);
    }
  }

  private async askProgram({ callback, ticket, over }: Caller): Promise<AppProgram | null> {
    try {
      const res = await fetch(callback, {
        headers: { [TICKET_HEADER]: ticket, [PROGRAM_HEADER]: "1" },
        signal: over,
        keepalive: false,
        timeout: false,
        redirect: "manual",
      } as BunFetchRequestInit);
      return res.ok ? ((await res.json()) as AppProgram) : null;
    } catch (error) {
      if (!over.aborted) this.broke(`program: ${causeOf(error)}`);
      return null;
    }
  }

  /**
   * Has a process that has grown past its mark make way for a new one (ADR 0402 §7), if there is room for that now: once
   * the new one answers it takes the calls, and the old one ends with its last. `next` or a call in flight lends its name
   * for the program.
   */
  private replace(place: Place, next?: Caller) {
    const { current: old, app } = place;
    if (!old || place.start || old.resident <= APP_REPLACE_BYTES || performance.now() < app.replaceFrom) return;
    const caller = next ?? this.calls.get(old.anyCall ?? "");
    if (!caller) return;
    const release = this.memory.now(app.orgId, app.startBytes);
    if (!release) return;
    app.replaceFrom = performance.now() + APP_REPLACE_EVERY_MS;
    const from = old.resident;
    const start = this.start(place, new Set([caller]), release);
    place.start = start;
    void start.process.then(
      async () => {
        await old.drain("new_process");
        if (!old.leaving)
          this.say("info", "an app's process had grown and was replaced", { ...this.names(place), bytes: from });
        await this.end(old, "replaced");
      },
      () => {
        app.replaceFrom = performance.now() + AGAIN_MS;
      },
    );
  }

  /**
   * Another Version of the app is live: a process of any but those in `keep` gets no new call, and ends with its last or
   * after half an hour (ADR 0402 §7). Such a Version called later has a new process.
   */
  retire({ appId, keep }: RetireMessage) {
    for (const [id, place] of this.places) {
      const { current: old } = place;
      if (place.version.appId !== appId || keep.includes(id) || !old || old.leaving) continue;
      place.current = undefined;
      this.tidy(place);
      const late = setTimeout(() => void this.end(old, "replaced"), APP_OLD_VERSION_MS);
      void old.drain("new_version").then(() => {
        clearTimeout(late);
        return this.end(old, "replaced");
      });
    }
  }

  /**
   * These workspaces were suspended, or these apps deleted or held by the operator: every process of theirs ends at once,
   * one that is starting and one that only finishes its calls too (ADR 0414 §3, §6, §10). Back once they are gone.
   */
  async suspend({ orgIds, appIds = [] }: SuspendMessage): Promise<void> {
    const isTheirs = ({ orgId, appId }: Pick<AppVersionRef, "orgId" | "appId">) =>
      orgIds.includes(orgId) || appIds.includes(appId);
    for (const { version, start } of this.places.values()) {
      if (!start || !isTheirs(version)) continue;
      start.suspended = true;
      start.dropped.abort(suspendedCall());
    }
    const theirs = [...this.processes].filter(isTheirs);
    if (theirs.length > 0)
      this.say("info", "suspended workspaces' or stopped apps' processes were ended", { times: theirs.length });
    await Promise.all(theirs.map((process) => process.end("suspended")));
  }

  private names = ({ version }: Place) => ({ versionId: version.id, appId: version.appId, orgId: version.orgId });

  private tidy(place: Place) {
    if (!place.current && !place.start && this.places.get(place.version.id) === place)
      this.places.delete(place.version.id);
  }

  private async end(process: AppProcess, why: EndReason) {
    if (!process.leaving) await process.end(why);
  }

  /** What an ending comes to for its app (ADR 0402 §8). */
  private count(place: Place, { ended, resident }: AppProcess, how: Record<string, unknown>) {
    const what = { ...this.names(place), bytes: resident, ...how };
    if (ended === null) {
      // Nobody asked for it, so it is the platform's fault and not the app's.
      this.vanished++;
      this.say("error", "an app's process ended by itself", what);
    } else if (ended === "server_memory") {
      this.say("warn", "an app's process was ended because the App sandbox ran short of memory", what);
    } else if (ended === "memory" || ended === "computing") {
      this.kill(place.app, ended);
      this.say("warn", "an app's process was killed at a limit", { ...what, limit: ended });
    }
  }

  private kill(app: App, reason: AppKillReason) {
    const { id: appId, orgId } = app;
    this.used.add({ appId, orgId }, { kill: reason });
    const { inARow: before, times } = app.kills ?? { inARow: 0, times: [] };
    const inARow = before + 1;
    app.kills = { appId, orgId, inARow, reason, times: [...times, Date.now()].slice(-APP_KILLS_IN_A_ROW) };
    if (inARow === APP_KILLS_IN_A_ROW)
      this.say("warn", "an app's processes were killed again and again", { appId, orgId, inARow });
  }

  private async keepWatch() {
    let due = performance.now();
    while (!this.closed) {
      const left = Math.max(0, due - performance.now());
      await Bun.sleep(this.memory.tight ? Math.min(APP_TIGHT_WATCH_MS, left) : left);
      const now = performance.now();
      if (now >= due) due = Math.max(due + APP_WATCH_MS, now);
      else if (!this.memory.filling()) continue;
      try {
        this.look(now);
      } catch (error) {
        this.say("error", "a reading of the apps' processes failed", { error: String(error) });
      }
    }
  }

  /** One reading of everything, and what follows from it. */
  private look(now: number) {
    for (const process of this.processes) {
      if (process.leaving) continue;
      const computed = process.read();
      if (process.resident > APP_MEMORY_BYTES) void this.end(process, "memory");
      else if (computed) void this.end(process, "computing");
      else if (process.idle && now - process.lastUsed >= APP_IDLE_MS) void this.end(process, "idle");
      else if (!process.lasted && now - process.startedAt >= APP_LASTING_MS) {
        process.lasted = true;
        this.appOf(process).kills = undefined;
      }
    }
    this.memory.tick();
    for (const place of this.places.values()) this.replace(place);
    if (now < this.planDue) return;
    this.planDue = Math.max(this.planDue + APP_PERIOD_MS, now);
    this.sharing.plan(
      [...this.processes].filter(({ leaving }) => !leaving),
      now,
    );
  }
}
