import { APP_LEAST_WINDOW_MS, APP_PERIOD_MS, APP_SHARING_FROM } from "@agenteschat/adapters/app-guards";
import type { ThreadTime } from "./computing";

/** A process as the sharing rule sees it. */
export interface Sharer {
  orgId: string;
  appId: string;
  /** Milliseconds the supervisor has let it run. */
  readonly letRun: number;
  /** Its main thread, as last read. */
  readonly thread: ThreadTime;
  /** The stop and the continue signal. Either twice is the same as once. */
  stop(): void;
  go(): void;
}

/** Periods that what an app asks for is read over: a short burst passes, and the rule starts within half a second. */
const PERIODS = 5;
/** Computing for this much of the time it was let run, a held process would use more. */
const FULL = 0.9;

/** The level at which everyone's `asks` cut to it come to `budget`: a fair share. Infinite where there is enough. */
function fairShare(asks: number[], budget: number): number {
  let left = budget;
  let sharers = asks.length;
  for (const ask of [...asks].sort((a, b) => a - b)) {
    if (ask > left / sharers) return left / sharers;
    left -= ask;
    sharers--;
  }
  return Number.POSITIVE_INFINITY;
}

/** What a process may use of each period, in milliseconds: infinite where nothing holds it. */
type Shares<P> = Map<P, number>;

/** Divides `budget` between workspaces, each one's between its apps, and each app's between its processes. */
function shares<P extends { orgId: string; appId: string }>(asks: Map<P, number>, budget: number): Shares<P> {
  const given: Shares<P> = new Map();
  const divide = (among: P[], left: number, keys: ((process: P) => unknown)[]) => {
    const [key, ...further] = keys;
    if (!key) {
      for (const process of among) given.set(process, left);
      return;
    }
    const by = new Map<unknown, P[]>();
    for (const process of among) by.set(key(process), [...(by.get(key(process)) ?? []), process]);
    const groups = [...by.values()];
    const wants = groups.map((group) => group.reduce((all, process) => all + (asks.get(process) ?? 0), 0));
    const share = fairShare(wants, left);
    groups.forEach((group, i) => {
      divide(group, (wants[i] as number) > share ? share : Number.POSITIVE_INFINITY, further);
    });
  };
  divide([...asks.keys()], budget, [({ orgId }) => orgId, ({ appId }) => appId, (process) => process]);
  return given;
}

/** When a held process runs in one period, in milliseconds from its start. Past its end, it goes on at its beginning. */
interface Window {
  from: number;
  to: number;
}

/**
 * The windows of the held processes in this period, one after another round it. Null: none in this one, for its share is
 * less than the least window and it gets several periods' in one.
 */
function windows(allowances: number[], period: number): (Window | null)[] {
  let offset = 0;
  return allowances.map((allowance, i) => {
    const turns = Math.max(1, Math.ceil(APP_LEAST_WINDOW_MS / allowance));
    if ((period + i) % turns !== 0) return null;
    const length = Math.min(APP_PERIOD_MS, allowance * turns);
    // One window of several periods has nothing at the next one's beginning to go on with, so it stays whole in this one.
    const from = turns > 1 ? Math.min(offset % APP_PERIOD_MS, APP_PERIOD_MS - length) : offset % APP_PERIOD_MS;
    offset += length;
    return { from, to: from + length };
  });
}

interface Followed {
  at: number;
  letRun: number;
  thread: ThreadTime;
  used: number[];
  /** What it may use of each period. */
  share: number;
}

/**
 * Busy neighbours (ADR 0402 §10): once apps use `APP_SHARING_FROM` of the processors, one that asks for more than its
 * share runs for a window in each period and is stopped for the rest of it.
 */
export class Sharing<P extends Sharer> {
  private readonly followed = new Map<P, Followed>();
  private timers: ReturnType<typeof setTimeout>[] = [];
  private period = 0;

  constructor(
    /** The instance's processors, in whole or in part. */
    private readonly cpus: number,
  ) {}

  /** Once in each period, with every process that runs, as just read. */
  plan(processes: P[], now: number) {
    this.period++;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    const running = new Set(processes);
    for (const process of this.followed.keys()) if (!running.has(process)) this.followed.delete(process);
    const asks = new Map<P, number>();
    for (const process of processes) asks.set(process, this.askOf(process, now));
    const given = shares(asks, APP_SHARING_FROM * this.cpus * APP_PERIOD_MS);
    const held: P[] = [];
    for (const [process, share] of given) {
      (this.followed.get(process) as Followed).share = share;
      if (share < APP_PERIOD_MS) held.push(process);
      else process.go();
    }
    const plan = windows(
      held.map((process) => given.get(process) as number),
      this.period,
    );
    held.forEach((process, i) => {
      this.run(process, plan[i] as Window | null);
    });
  }

  /** Lets everything run. */
  end() {
    for (const timer of this.timers) clearTimeout(timer);
    for (const process of this.followed.keys()) process.go();
  }

  /** What it would use of a period: what it did, and all of one where it was held and used what it was given. */
  private askOf(process: P, now: number): number {
    const { letRun, thread } = process;
    const known = this.followed.get(process);
    if (!known) {
      this.followed.set(process, { at: now, letRun, thread, used: [], share: Number.POSITIVE_INFINITY });
      return 0;
    }
    const ran = thread.ran - known.thread.ran;
    const busy = ran + thread.waited - known.thread.waited;
    const used = Math.min(APP_PERIOD_MS, (ran * APP_PERIOD_MS) / Math.max(1, now - known.at));
    const full = busy >= FULL * (letRun - known.letRun);
    known.used = [...known.used, used].slice(-PERIODS);
    Object.assign(known, { at: now, letRun, thread });
    if (known.share < APP_PERIOD_MS) return full ? APP_PERIOD_MS : used;
    return known.used.reduce((all, one) => all + one, 0) / known.used.length;
  }

  private run(process: P, window: Window | null) {
    if (!window) return process.stop();
    const { from, to } = window;
    if (to - from >= APP_PERIOD_MS) return process.go();
    const later = (at: number, signal: () => void) => void this.timers.push(setTimeout(signal, at));
    const goesRound = to > APP_PERIOD_MS;
    if (from === 0 || goesRound) process.go();
    else process.stop();
    if (from > 0) later(from, () => process.go());
    if (to !== APP_PERIOD_MS) later(goesRound ? to - APP_PERIOD_MS : to, () => process.stop());
  }
}
