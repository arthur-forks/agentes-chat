import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import type { ThreadTime } from "./computing";
import type { Container } from "./memory";

/** The container's own counts, as the kernel gives them inside it (cgroup v2). */
const CGROUP = "/sys/fs/cgroup";
/** The kernel's name for a page's size among what it tells a program at its start. */
const AT_PAGESZ = 6n;
/** The unit Linux counts a process's time in towards programs, whatever its own clock: a hundredth of a second. */
const TICK_MS = 10;

const buffer = Buffer.alloc(16 * 1024);
/** A file of the kernel's kept open: opening it for each reading would cost more than reading it. */
class Counter {
  private readonly fd: number;
  constructor(path: string) {
    this.fd = openSync(path, "r");
  }
  read(): string {
    return buffer.toString("latin1", 0, readSync(this.fd, buffer, 0, buffer.length, 0));
  }
  close() {
    closeSync(this.fd);
  }
}

const text = (path: string): string => {
  try {
    return readFileSync(path, "latin1");
  } catch {
    return "";
  }
};
const field = (from: string, name: string) => Number(new RegExp(`^${name}:?\\s+(\\d+)`, "m").exec(from)?.[1] ?? 0);

const pageSize = (() => {
  const told = readFileSync("/proc/self/auxv");
  for (let at = 0; at + 16 <= told.length; at += 16)
    if (told.readBigUInt64LE(at) === AT_PAGESZ) return Number(told.readBigUInt64LE(at + 8));
  return 4096;
})();

/**
 * The container's memory (ADR 0402 §9): the kernel's count of it less its file cache, against its limit, or against the
 * machine's memory where it has none. A machine that doesn't keep such counts is taken as one container.
 */
export function container(): Container {
  const limit = Math.min(Number(text(`${CGROUP}/memory.max`)) || Number.POSITIVE_INFINITY, totalmem());
  if (!text(`${CGROUP}/memory.current`)) {
    const meminfo = new Counter("/proc/meminfo");
    return {
      limit,
      held: () => {
        const now = meminfo.read();
        return 1024 * (field(now, "MemTotal") - field(now, "MemAvailable"));
      },
    };
  }
  const current = new Counter(`${CGROUP}/memory.current`);
  const stat = new Counter(`${CGROUP}/memory.stat`);
  return {
    limit,
    held: () => {
      const parts = stat.read();
      return Number(current.read()) - field(parts, "active_file") - field(parts, "inactive_file");
    },
  };
}

/** The container's processors (ADR 0402 §10): its quota, or the machine's count where it has none. */
export function processors(): number {
  const [quota, period] = text(`${CGROUP}/cpu.max`).split(" ").map(Number);
  return quota && period ? quota / period : availableParallelism();
}

/** How many processes the kernel ended for want of memory in this container, since it began. */
export const kernelKills = (): number => field(text(`${CGROUP}/memory.events`), "oom_kill");

/** What one process holds, in bytes: all that is resident, and what of it is its own and no file. */
export interface Resident {
  resident: number;
  own: number;
}

const resident = (statm: string): Resident => {
  const [, all = 0, shared = 0] = statm.split(" ").map(Number);
  return { resident: all * pageSize, own: (all - shared) * pageSize };
};

/**
 * What the process with this number holds of its own: 0 while it ends and its memory comes back, which took 0.1 s for 850
 * MB, and null once it is gone.
 */
export function ownMemory(pid: number): number | null {
  const statm = text(`/proc/${pid}/statm`);
  return statm ? resident(statm).own : null;
}

/** The processor time an ended process took, in milliseconds. */
export const computedBy = (child: Pick<Bun.Subprocess, "resourceUsage">): number =>
  Number(child.resourceUsage()?.cpuTime.total ?? 0) / 1000;

/** Reads one process again and again, by files that stay its own even once its number is another's. */
export class ProcessReader {
  private readonly statm: Counter;
  private readonly schedstat: Counter;
  private readonly stat: Counter;

  constructor(pid: number) {
    this.statm = new Counter(`/proc/${pid}/statm`);
    this.schedstat = new Counter(`/proc/${pid}/schedstat`);
    this.stat = new Counter(`/proc/${pid}/stat`);
  }

  /** The processor time all its threads took so far, to a hundredth of a second. Null once it is gone. */
  computedMs(): number | null {
    try {
      // Its own name stands in brackets, and may be anything: what counts comes after it.
      const [, , , , , , , , , , , user, system] = this.stat.read().split(") ").at(-1)?.split(" ") ?? [];
      return (Number(user) + Number(system)) * TICK_MS;
    } catch {
      return null;
    }
  }

  /** Null once it is gone. */
  read(): (Resident & { thread: ThreadTime }) | null {
    try {
      const [ran = 0, waited = 0] = this.schedstat.read().split(" ").map(Number);
      return { ...resident(this.statm.read()), thread: { ran: ran / 1e6, waited: waited / 1e6 } };
    } catch {
      return null;
    }
  }

  close() {
    this.statm.close();
    this.schedstat.close();
    this.stat.close();
  }
}
