import {
  APP_BUILD_BYTES,
  APP_BUILDS,
  APP_CEILING_SHARE,
  APP_HELD_BACK_BYTES,
  APP_LAST_LINE_BYTES,
} from "@agenteschat/adapters/app-guards";

/** The container as the kernel counts it, in bytes. */
export interface Container {
  limit: number;
  /** What it holds now, less its file cache, which the kernel gives back by itself. */
  held(): number;
}

/** A process as the memory rules see it. */
export interface MemoryHolder {
  orgId: string;
  /** What is the process's own, in bytes: neither the runtime's code nor any other file. */
  own: number;
  /** No call in flight, and still the one that new calls go to. */
  idle: boolean;
  /** When its last call ended. */
  lastUsed: number;
  /** Ended, and its memory perhaps not back yet. */
  leaving: boolean;
}

/** A build that has its memory: 900 MB of the container's limit until `done`, whatever it really holds. */
export interface BuildRoom {
  /** One of its processes, by its number, for as long as it runs: what it holds is the build's and not the apps'. */
  holds(pid: number): void;
  done(): void;
}

/** The container's count, and what of it is held by builds. */
interface Reading {
  held: number;
  builds: number;
}

/** After a build's process is gone its memory takes a moment to be back. */
const BACK_MS = 100;

const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0);

/**
 * The idle processes to stop for `over` bytes: always the one used longest ago of the workspace that holds the most
 * memory, among those that have an idle one. For a start of `asker`'s, nobody's is stopped once `asker` is the one that
 * holds the most: its own have to do. `enough`: stopping them frees that much.
 */
export function idleToStop<P extends MemoryHolder>(
  processes: P[],
  over: number,
  asker?: string,
): { stop: P[]; enough: boolean } {
  const holds = new Map<string, number>();
  for (const { orgId, own } of processes) holds.set(orgId, (holds.get(orgId) ?? 0) + own);
  const idle = new Set(processes.filter((process) => process.idle));
  const stop: P[] = [];
  for (let left = over; left > 0; ) {
    let next: P | undefined;
    for (const [orgId] of [...holds].sort((a, b) => b[1] - a[1])) {
      for (const process of idle)
        if (process.orgId === orgId && (!next || process.lastUsed < next.lastUsed)) next = process;
      if (next || orgId === asker) break;
    }
    if (!next) return { stop, enough: false };
    stop.push(next);
    idle.delete(next);
    holds.set(next.orgId, (holds.get(next.orgId) ?? 0) - next.own);
    left -= next.own;
  }
  return { stop, enough: true };
}

/**
 * The memory of all processes together (ADR 0402 §9): the ceiling on it, who gives way, who waits for room, and the last
 * line before the kernel ends one of its own choosing. What one process may hold is the watch's (`apps.ts`).
 */
export class Memory<P extends MemoryHolder> {
  private readonly ceiling: number;
  /** What starts under way were let in with, until their processes are read. */
  private starting = 0;
  private readonly starts: { orgId: string; bytes: number; go: (release: () => void) => void }[] = [];
  private readonly buildLine: ((room: BuildRoom) => void)[] = [];
  private readonly builds = new Set<Set<number>>();
  private buildLeft = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly container: Container,
    /** Every process whose memory is not back yet. */
    private readonly processes: () => P[],
    /** What a build's process holds, in bytes; null once it is gone. */
    private readonly ownOf: (pid: number) => number | null,
    private readonly end: (process: P, why: "idle" | "server_memory") => void,
  ) {
    const { limit } = container;
    this.ceiling = Math.min(limit * APP_CEILING_SHARE, limit - APP_HELD_BACK_BYTES);
  }

  /** At each reading of the watch. */
  tick() {
    const read = this.read();
    for (const process of idleToStop(this.live(), this.over(read)).stop) this.end(process, "idle");
    this.lastLine(read);
    this.startBuild(read);
    for (const start of [...this.starts]) {
      const release = this.now(start.orgId, start.bytes, read);
      if (!release) continue;
      this.starts.splice(this.starts.indexOf(start), 1);
      start.go(release);
    }
  }

  /** Room for a start of `bytes`, made now or not at all. Held until released: once the process is read for itself. */
  now(orgId: string, bytes: number, read = this.read()): (() => void) | null {
    const over = this.over(read, this.starting + bytes);
    if (over > 0) {
      const { stop, enough } = idleToStop(this.live(), over, orgId);
      if (!enough) return null;
      for (const process of stop) this.end(process, "idle");
    }
    this.starting += bytes;
    let held = true;
    return () => {
      if (held) this.starting -= bytes;
      held = false;
    };
  }

  /** The same, waited for until `signal` fires, and then it never comes. */
  async room(orgId: string, bytes: number, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    const release = this.now(orgId, bytes);
    if (release) return release;
    const { promise, resolve, reject } = Promise.withResolvers<() => void>();
    const start = { orgId, bytes, go: resolve };
    this.starts.push(start);
    const giveUp = () => {
      const at = this.starts.indexOf(start);
      if (at >= 0) this.starts.splice(at, 1);
      reject(signal.reason);
    };
    signal.addEventListener("abort", giveUp, { once: true });
    return promise;
  }

  /**
   * A build's memory (ADR 0402 §11), waited for in line until `signal` fires. Idle processes make way for it, starts then
   * wait for what it leaves, and no app is ended for the sake of what it was promised.
   */
  async build(signal: AbortSignal): Promise<BuildRoom> {
    signal.throwIfAborted();
    const { promise, resolve, reject } = Promise.withResolvers<BuildRoom>();
    this.buildLine.push(resolve);
    const giveUp = () => {
      const at = this.buildLine.indexOf(resolve);
      if (at >= 0) this.buildLine.splice(at, 1);
      reject(signal.reason);
    };
    signal.addEventListener("abort", giveUp, { once: true });
    return promise;
  }

  private live = () => this.processes().filter((process) => !process.leaving);

  private read(): Reading {
    let builds = 0;
    for (const pids of this.builds)
      for (const pid of pids) {
        const own = this.ownOf(pid);
        builds += own ?? 0;
        if (own !== null) continue;
        pids.delete(pid);
        this.buildLeft = performance.now();
      }
    return { held: this.container.held(), builds };
  }

  /** What was ended and is not back yet, in bytes. */
  private leaving = () => sum(this.processes().map((process) => (process.leaving ? process.own : 0)));

  /** How far the apps, and `more`, are past what they may hold: the ceiling, or what builds leave of the limit. */
  private over({ held, builds }: Reading, more = 0): number {
    const most = Math.min(this.ceiling, this.container.limit - APP_BUILD_BYTES * this.builds.size);
    return held - builds - this.leaving() + more - most;
  }

  /** Nothing is ended before the memory of what was ended last is back: it may be all that was missing. */
  private lastLine(read: Reading) {
    if (this.container.limit - read.held >= APP_LAST_LINE_BYTES) return;
    const processes = this.processes();
    if (processes.some(({ leaving, idle }) => leaving || idle)) return;
    if (performance.now() - this.buildLeft < BACK_MS) return;
    // What a build was promised is no shortage: only what the apps hold past the rest is.
    if (this.builds.size > 0 && this.over(read) <= 0) return;
    const [most] = [...processes].sort((a, b) => b.own - a.own);
    if (most) this.end(most, "server_memory");
  }

  private startBuild({ held, builds }: Reading) {
    const go = this.buildLine[0];
    if (!go || this.builds.size >= APP_BUILDS) return;
    const over = held - builds + this.starting + APP_BUILD_BYTES * (this.builds.size + 1) - this.container.limit;
    if (over <= 0) {
      this.buildLine.shift();
      const pids = new Set<number>();
      this.builds.add(pids);
      go({ holds: (pid) => void pids.add(pid), done: () => void this.builds.delete(pids) });
      return;
    }
    const { stop, enough } = idleToStop(this.live(), over - this.leaving());
    // Nobody makes way for a build that couldn't start all the same. The next readings see the memory come back.
    if (enough) for (const process of stop) this.end(process, "idle");
  }
}
