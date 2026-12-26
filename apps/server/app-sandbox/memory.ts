import {
  APP_BUILD_BYTES,
  APP_BUILDS,
  APP_CEILING_SHARE,
  APP_FILLING_BYTES,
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
  /** What of it is of the last second or two. */
  gained: number;
  /** No call in flight, and still the one that new calls go to. */
  idle: boolean;
  /** When its last call ended. */
  lastUsed: number;
  /** Ended, and its memory perhaps not back yet. */
  leaving: boolean;
}

/** A build that has its memory: 900 MB of the container's limit until `done`, whatever it really holds. */
export interface BuildRoom {
  /** One of its processes, by its number, until it is gone: what it holds is the build's and not the apps'. */
  holds(pid: number): void;
  done(): void;
}

interface Reading {
  /** What the container holds. */
  held: number;
  /** The same without what builds hold. */
  apps: number;
  /**
   * A build's process is ending: it can't be told any more what of `apps` is still its own. Until that is back nothing is
   * ended and no room is given on a count that may be too high.
   */
  unsure: boolean;
}

/** Someone in a line, with what they wait for. */
type Waiting<What, Given> = What & { go: (given: Given) => void };

/** Waits in `line` until whoever watches it takes one out and lets it go, or until `signal` fires. */
function wait<What, Given>(line: Waiting<What, Given>[], what: What, signal: AbortSignal): Promise<Given> {
  const { promise, resolve, reject } = Promise.withResolvers<Given>();
  const one = { ...what, go: resolve };
  line.push(one);
  const giveUp = () => {
    const at = line.indexOf(one);
    if (at >= 0) line.splice(at, 1);
    reject(signal.reason);
  };
  signal.addEventListener("abort", giveUp, { once: true });
  return promise;
}

const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0);

/** What each workspace's processes hold. */
function heldBy(processes: MemoryHolder[]): Map<string, number> {
  const holds = new Map<string, number>();
  for (const { orgId, own } of processes) holds.set(orgId, (holds.get(orgId) ?? 0) + own);
  return holds;
}

/**
 * The idle processes to stop for `over` bytes: always the one used longest ago of the workspace that holds the most
 * memory, among those that have an idle one. For a start of `asker`'s, nobody's is stopped once `asker` is the one that
 * holds the most: its own have to do. `enough`: stopping them frees that much.
 */
function idleToStop<P extends MemoryHolder>(
  processes: P[],
  over: number,
  asker?: string,
): { stop: P[]; enough: boolean } {
  const holds = heldBy(processes);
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
  private readonly starts: Waiting<{ orgId: string; bytes: number }, () => void>[] = [];
  private readonly buildLine: Waiting<object, BuildRoom>[] = [];
  private builds = 0;
  private readonly buildPids = new Set<number>();
  /** What the container held at the last reading. */
  private held = 0;

  constructor(
    private readonly container: Container,
    /** Every process whose memory is not back yet. */
    private readonly processes: () => P[],
    /** What a build's process holds, in bytes: 0 while it is ending, and null once it is gone with its memory back. */
    private readonly ownOf: (pid: number) => number | null,
    private readonly end: (process: P, why: "idle" | "server_memory") => void,
  ) {
    const { limit } = container;
    this.ceiling = Math.min(limit * APP_CEILING_SHARE, limit - APP_HELD_BACK_BYTES);
  }

  /** So little is free that one reading to the next may be too long. */
  get tight(): boolean {
    return this.container.limit - this.held < APP_LAST_LINE_BYTES;
  }
  /** Whether that little is being filled, since the last reading: a look at one number, for in between. */
  filling(): boolean {
    return this.tight && this.container.held() - this.held >= APP_FILLING_BYTES;
  }

  /** At each reading of the watch. */
  tick() {
    const read = this.read();
    this.held = read.held;
    if (!read.unsure) for (const process of idleToStop(this.live(), this.over(read)).stop) this.end(process, "idle");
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
      if (read.unsure) return null;
      const { stop, enough } = idleToStop(this.live(), over, orgId);
      if (!enough && !this.mayPass(orgId, read, bytes)) return null;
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
    return this.now(orgId, bytes) ?? wait(this.starts, { orgId, bytes }, signal);
  }

  /**
   * A build's memory (ADR 0402 §11), waited for in line until `signal` fires. Idle processes make way for it, starts then
   * wait for what it leaves, and no app is ended for the sake of what it was promised.
   */
  async build(signal: AbortSignal): Promise<BuildRoom> {
    signal.throwIfAborted();
    return wait(this.buildLine, {}, signal);
  }

  /**
   * Whether a start may go past the ceiling, into what is held back: where its workspace isn't the one that holds the most,
   * so that one busy workspace keeps nobody out, and down to the last line and no further.
   */
  private mayPass(orgId: string, { apps }: Reading, bytes: number): boolean {
    const holds = heldBy(this.live());
    const own = holds.get(orgId) ?? 0;
    if (![...holds.values()].some((other) => other > own)) return false;
    // What builds were promised is theirs, also what they don't hold yet.
    const most = this.container.limit - APP_BUILD_BYTES * this.builds - APP_LAST_LINE_BYTES;
    return apps + this.starting + bytes <= most;
  }

  private live = () => this.processes().filter((process) => !process.leaving);

  private read(): Reading {
    let builds = 0;
    let unsure = false;
    for (const pid of this.buildPids) {
      const own = this.ownOf(pid);
      if (own === null) this.buildPids.delete(pid);
      builds += own ?? 0;
      unsure ||= own === 0;
    }
    const held = this.container.held();
    return { held, apps: held - builds, unsure };
  }

  /** What was ended and is not back yet, in bytes. */
  private leaving = () => sum(this.processes().map((process) => (process.leaving ? process.own : 0)));

  /** How far the apps, and `more`, are past what they may hold: the ceiling, or what builds leave of the limit. */
  private over({ apps }: Reading, more = 0): number {
    const most = Math.min(this.ceiling, this.container.limit - APP_BUILD_BYTES * this.builds);
    return apps - this.leaving() + more - most;
  }

  /** Nothing is ended before the memory of what was ended last is back: it may be all that was missing. */
  private lastLine(read: Reading) {
    if (read.unsure || !this.tight) return;
    const processes = this.processes();
    if (processes.some(({ leaving, idle }) => leaving || idle)) return;
    // What a build was promised is no shortage: only what the apps hold past the rest is.
    if (this.builds > 0 && this.over(read) <= 0) return;
    // Whoever is filling memory now, before one that holds a little more and stays as it is.
    const weight = ({ own, gained }: P) => own + gained;
    const [most] = [...processes].sort((a, b) => weight(b) - weight(a));
    if (most) this.end(most, "server_memory");
  }

  private startBuild({ apps, unsure }: Reading) {
    const [next] = this.buildLine;
    if (!next || this.builds >= APP_BUILDS) return;
    const over = apps + this.starting + APP_BUILD_BYTES * (this.builds + 1) - this.container.limit;
    if (over <= 0) {
      this.buildLine.shift();
      this.builds++;
      let running = true;
      const done = () => {
        if (running) this.builds--;
        running = false;
      };
      next.go({ holds: (pid) => void this.buildPids.add(pid), done });
      return;
    }
    if (unsure) return;
    const { stop, enough } = idleToStop(this.live(), over - this.leaving());
    // Nobody makes way for a build that couldn't start all the same. The next readings see the memory come back.
    if (enough) for (const process of stop) this.end(process, "idle");
  }
}
