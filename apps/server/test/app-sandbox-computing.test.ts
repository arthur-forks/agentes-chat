import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { Computing } from "../app-sandbox/computing";
import { type Sharer, Sharing } from "../app-sandbox/sharing";

// The two rules on the processors (ADR 0402 §10), on made-up threads. With real processes, stopped and killed by real
// signals: apps/server/test/app-sandbox/limits.test.ts.

describe("the limit on unbroken computing", () => {
  /**
   * A thread read every 50 ms of the clock, that wants the processor for `busy` of the time and is let run for `letRun` of
   * it: when it was killed, in milliseconds of the clock, or null after `ms`.
   */
  const killedAt = (
    ms: number,
    {
      busy = 1,
      letRun = 1,
      waits = 0,
      each = () => {},
    }: Partial<Record<"busy" | "letRun" | "waits", number>> & {
      each?: (rule: Computing, at: { clock: number; letRun: number }) => void;
    },
  ) => {
    const rule = new Computing();
    for (let clock = 0; clock <= ms; clock += 50) {
      const free = clock * letRun;
      each(rule, { clock, letRun: free });
      if (rule.read(free, { ran: free * busy * (1 - waits), waited: free * busy * waits })) return clock;
    }
    return null;
  };

  test("a loop is killed after 5 s, and as soon where it mostly waits for a processor", () => {
    expect(killedAt(60_000, {})).toBe(5000);
    expect(killedAt(60_000, { waits: 0.95 })).toBe(5000);
  });

  test("only the time it was let run counts, so a stopped one lives longer by the clock", () => {
    expect(killedAt(60_000, { letRun: 0.25 })).toBe(20_000);
  });

  test("code that lets go of the thread a fifth of the time isn't", () => {
    expect(killedAt(60_000, { busy: 0.8 })).toBeNull();
  });

  test("a call that finishes starts the 5 s again", () => {
    const each = (rule: Computing, at: { clock: number; letRun: number }) => {
      if (at.clock > 0 && at.clock <= 12_000 && at.clock % 4000 === 0) rule.finished(at.letRun);
    };
    expect(killedAt(60_000, { each })).toBeWithin(17_000, 17_101);
  });

  test("the small call saves a Listener with a long burst, that answers it, and no loop", () => {
    const asked: number[] = [];
    const listener = (rule: Computing, { letRun }: { letRun: number }) => {
      if (rule.due(letRun)) rule.finished(letRun);
    };
    expect(killedAt(120_000, { busy: 0.95, each: listener })).toBeNull();
    const loop = (rule: Computing, { clock, letRun }: { clock: number; letRun: number }) => {
      if (rule.due(letRun)) asked.push(clock);
    };
    expect(killedAt(60_000, { each: loop })).toBe(5000);
    expect(asked.length).toBeGreaterThan(3);
  });

  test("a waiting process is asked nothing", () => {
    let asked = 0;
    killedAt(60_000, { busy: 0.1, each: (rule, { letRun }) => void (rule.due(letRun) && asked++) });
    expect(asked).toBe(0);
  });
});

describe("sharing the processors", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  class Thread implements Sharer {
    letRun = 0;
    thread = { ran: 0, waited: 0 };
    ran = 0;
    waited = 0;
    stopped = false;
    stops = 0;
    constructor(
      readonly orgId: string,
      readonly appId: string,
      /** How much of a processor it wants. */
      public wants: number,
    ) {}
    stop() {
      if (!this.stopped) this.stops++;
      this.stopped = true;
    }
    go() {
      this.stopped = false;
    }
  }

  /**
   * An instance whose kernel gives every thread that wants to run its even part of the processors, `ms` long. Returns the
   * part of one processor that each used after the first second.
   */
  const run = (cpus: number, threads: Thread[], ms = 6000) => {
    const sharing = new Sharing<Thread>(cpus);
    let before: number[] = [];
    for (let clock = 0; clock < ms; clock++) {
      if (clock === 1000) before = threads.map((thread) => thread.ran);
      if (clock % 100 === 0) {
        for (const thread of threads) thread.thread = { ran: thread.ran, waited: thread.waited };
        sharing.plan(threads, clock);
      }
      // It wants the processor in one stretch of every 20 ms.
      const want = threads.filter((thread) => !thread.stopped && clock % 20 < 20 * thread.wants);
      for (const thread of threads) if (!thread.stopped) thread.letRun++;
      for (const thread of want) {
        const part = Math.min(1, cpus / want.length);
        thread.ran += part;
        thread.waited += 1 - part;
      }
      jest.advanceTimersByTime(1);
    }
    sharing.end();
    expect(threads.filter(({ stopped }) => stopped)).toEqual([]);
    return threads.map((thread, i) => (thread.ran - (before[i] as number)) / (ms - 1000));
  };
  const total = (used: number[]) => used.reduce((all, one) => all + one, 0);

  test("below three quarters of the processors nobody is stopped", () => {
    const threads = [new Thread("o", "a", 1), new Thread("o", "b", 1), new Thread("o", "c", 0.8)];
    run(4, threads);
    expect(threads.map(({ stops }) => stops)).toEqual([0, 0, 0]);
  });

  test("beside looping apps a quiet one is never stopped, and the loops share what is left of three quarters", () => {
    const quiet = new Thread("quiet", "quiet", 0.05);
    const loops = Array.from({ length: 8 }, (_, i) => new Thread(`o${i}`, `loop${i}`, 1));
    const used = run(4, [quiet, ...loops]);
    expect(quiet.stops).toBe(0);
    expect(total(used)).toBeWithin(2.8, 3.2);
    for (const loop of used.slice(1)) expect(loop).toBeWithin(0.33, 0.42);
  });

  test("shares below 15 ms come in one window of several periods", () => {
    const loops = Array.from({ length: 30 }, (_, i) => new Thread(`o${i}`, `loop${i}`, 1));
    const used = run(2, loops, 11_000);
    expect(total(used)).toBeWithin(1.35, 1.65);
    for (const loop of used) expect(loop).toBeWithin(0.035, 0.065);
    // 5 ms of every 100 is 15 ms of every 300: a window each three periods, in the ten seconds.
    for (const { stops } of loops) expect(stops).toBeWithin(30, 41);
  });

  test("workspaces share first: one with many busy apps leaves another's what it wants", () => {
    const crowd = Array.from({ length: 12 }, (_, i) => new Thread("crowd", `app${i}`, 1));
    const other = [new Thread("other", "x", 0.4), new Thread("other", "y", 0.4)];
    const used = run(4, [...crowd, ...other]);
    expect(other.map(({ stops }) => stops)).toEqual([0, 0]);
    expect(total(used.slice(0, 12))).toBeWithin(2, 2.4);
  });

  test("an app with two processes at once has one share", () => {
    const two = [new Thread("o", "two", 1), new Thread("o", "two", 1)];
    const used = run(2, [...two, new Thread("o", "one", 1)]);
    expect(total(used.slice(0, 2))).toBeWithin(0.65, 0.85);
    expect(used[2]).toBeWithin(0.65, 0.85);
  });

  test("a loop that ends is let go", () => {
    const loops = Array.from({ length: 6 }, (_, i) => new Thread(`o${i}`, `loop${i}`, 1));
    const sharing = new Sharing<Thread>(2);
    const period = (n: number) => {
      for (const thread of loops) {
        thread.letRun += 30;
        thread.ran += 30 * thread.wants;
        thread.thread = { ran: thread.ran, waited: 0 };
      }
      sharing.plan(loops, n * 100);
    };
    for (let n = 0; n < 10; n++) period(n);
    expect(loops.some(({ stopped }) => stopped)).toBe(true);
    for (const loop of loops) loop.wants = 0.1;
    for (let n = 10; n < 12; n++) period(n);
    expect(loops.filter(({ stopped }) => stopped)).toEqual([]);
    sharing.end();
  });
});
