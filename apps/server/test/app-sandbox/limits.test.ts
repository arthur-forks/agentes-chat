/**
 * What one app may hold and compute (ADR 0402 §7, §8, §10), on the App sandbox's real service: an app past a limit loses
 * its process, by no more than the ADR says it may pass, and the others go on. The tolerances are the ADR's own
 * measurements; where one is of time, a machine that is busy with other things only makes it later.
 *
 * Only `scripts/app-sandbox-test.sh limits` runs it.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  APP_HELD_BACK_BYTES,
  APP_MEMORY_BYTES,
  APP_REPLACE_EVERY_MS,
  APP_SHARING_FROM,
} from "@agenteschat/adapters/app-guards";
import type { AppAnswer } from "@agenteschat/adapters/app-sandbox";
import { type App, app, hub, keepCalling, LIMITS_URL, MB, outcome, rows, sandbox, seen } from "./limits-apps";

const killsOf = async ({ appId }: App) => {
  const status = await sandbox.status();
  if (status.state === "unreachable") throw new Error("the App sandbox is gone");
  return status.killed.find((kills) => kills.appId === appId);
};
/** Everything the service logged of an app. */
const logsOf = async ({ appId }: App) => (await seen()).logs.filter((line) => line.appId === appId);

describe.skipIf(!LIMITS_URL)("one app past its limits", () => {
  /** Turns of the app's loop in a second of one processor, on this machine. */
  let second = 0;
  beforeAll(async () => {
    const one = app("calibrates");
    const turns = 1e8;
    await one.call("compute", { turns });
    let least = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i++) {
      const from = performance.now();
      await one.call("compute", { turns });
      least = Math.min(least, performance.now() - from);
    }
    second = (turns * 1000) / least;
  }, 60_000);

  test("filling memory ends its process with every call in it, five times in a row, and touches no other app", async () => {
    const hostile = app("hostile");
    const honest = app("honest");
    let on = true;
    const beside = keepCalling(
      () => on,
      () => honest.call("count"),
      10,
    );
    for (let inARow = 1; inARow <= 5; inARow++) {
      const waits = hostile.call("wait", { ms: 30_000 });
      await hostile.call("count");
      expect(outcome(await hostile.call("floods"))).toBe("unreachable/memory");
      expect(await waits).toMatchObject({ ok: false, error: { code: "unreachable", retryable: true } });
      expect(await killsOf(hostile)).toMatchObject({ inARow, reason: "memory" });
    }
    on = false;
    expect(Object.keys((await beside).outcomes)).toEqual(["ok"]);
    expect(await killsOf(honest)).toBeUndefined();
    // It starts again on its next call.
    expect(await hostile.call("count")).toMatchObject({ value: 1 });

    const { kernelKills, logs } = await seen();
    const most = logs
      .filter((line) => line.appId === hostile.appId && line.limit)
      .map((line) => (line.bytes ?? 0) / MB);
    console.log("memory at the kill, MB:", most.map(Math.round));
    expect(most).toHaveLength(5);
    // What is held back for one process is its limit and what it may pass it by.
    for (const mb of most) expect(mb).toBeWithin(APP_MEMORY_BYTES / MB, APP_HELD_BACK_BYTES / MB);
    expect(kernelKills).toBe(0);
  }, 60_000);

  test("three apps with all the calls they may have in flight hold up nobody else", async () => {
    const { stdout } = Bun.spawn([process.execPath, join(import.meta.dir, "full.ts")], { stderr: "inherit" });
    const said = (await new Response(stdout).text()).trim().split("\n");
    const { another, ms, others } = JSON.parse(said.at(-1) as string);
    expect([another, ...others]).toEqual(["ok", "ok"]);
    expect(ms).toBeLessThan(4000);
  }, 60_000);

  test("calls that come while its process is being ended get a new one, and everyone else is answered", async () => {
    const hostile = app("hostile");
    const honest = app("honest");
    let on = true;
    const beside = keepCalling(
      () => on,
      () => honest.call("count"),
    );
    const itself = Array.from({ length: 20 }, () =>
      keepCalling(
        () => on,
        () => hostile.call("count"),
      ),
    );
    for (let i = 0; i < 3; i++) {
      expect(outcome(await hostile.call("floods"))).toBe("unreachable/memory");
      // For the new one to answer some, before it is filled as well.
      await Bun.sleep(300);
    }
    on = false;
    const outcomes = (await Promise.all(itself)).map((calls) => Object.keys(calls.outcomes));
    expect([...new Set(outcomes.flat())].sort()).toEqual(["ok", "unreachable/memory"]);
    expect(Object.keys((await beside).outcomes)).toEqual(["ok"]);
  }, 60_000);

  test("filling V8's heap ends it before the watch does, and counts as the app's own doing", async () => {
    const hostile = app("hostile");
    expect(outcome(await hostile.call("fillsHeap"))).toBe("unreachable/memory");
    expect(await killsOf(hostile)).toMatchObject({ inARow: 1, reason: "memory" });
    const [{ bytes = 0 } = {}] = await logsOf(hostile);
    console.log("a full heap ended it at, MB:", Math.round(bytes / MB));
    expect(bytes).toBeLessThan(APP_MEMORY_BYTES);
  }, 60_000);

  test("a loop is ended after 5 s of computing, and others are answered meanwhile", async () => {
    const hostile = app("hostile");
    const honest = app("honest");
    await hostile.call("count");
    let on = true;
    const beside = keepCalling(
      () => on,
      () => honest.call("count"),
      20,
    );
    const from = performance.now();
    expect(outcome(await hostile.call("loops"))).toBe("unreachable/computing");
    const lived = performance.now() - from;
    on = false;
    const { outcomes, slowest } = await beside;
    console.log(`a loop alone lived ${Math.round(lived)} ms; the slowest call beside it took ${slowest}`);
    // 4.6 to 5.1 s, measured.
    expect(lived).toBeWithin(4500, 7000);
    expect(Object.keys(outcomes)).toEqual(["ok"]);
    expect(await killsOf(hostile)).toMatchObject({ inARow: 1, reason: "computing" });
  }, 60_000);

  test("a loop left behind by a call that was answered is ended all the same", async () => {
    const hostile = app("hostile");
    expect(await hostile.call("loopsAfter")).toMatchObject({ value: "answered" });
    for (let i = 0; i < 80 && !(await killsOf(hostile)); i++) await Bun.sleep(100);
    expect(await killsOf(hostile)).toMatchObject({ reason: "computing" });
  }, 60_000);

  test("a Listener busy with a burst is left alone, and a loop in one is ended", async () => {
    const honest = app("honest");
    const pieces = 60;
    const from = performance.now();
    const handled = await honest.call("burst", { pieces, turns: second / 5 }, { kind: "listener" });
    console.log(`a Listener's burst of ${pieces} pieces took ${Math.round(performance.now() - from)} ms`);
    expect(outcome(handled)).toBe("ok");
    const hostile = app("hostile");
    expect(outcome(await hostile.call("loops", {}, { kind: "listener" }))).toBe("unreachable/computing");
  }, 120_000);

  test("eight loops at once leave the others their share, and all are ended", async () => {
    const loops = Array.from({ length: 8 }, (_, i) => app(`loops-${i}`));
    const quiet = app("quiet");
    const heavy = app("heavy");
    await Promise.all([...loops, quiet, heavy].map((one) => one.call("count")));
    const before = await seen();
    const from = performance.now();
    let on = true;
    const calls = keepCalling(
      () => on,
      () => quiet.call("count"),
      20,
    );
    // An honest call that computes for a second or so, stopped for most of the time.
    const honest = keepCalling(
      () => on,
      () => heavy.call("compute", { turns: second }),
      500,
    );
    const lived = await Promise.all(
      loops.map(async (loop) => {
        expect(outcome(await loop.call("loops"))).toBe("unreachable/computing");
        return Math.round(performance.now() - from);
      }),
    );
    const after = await seen();
    const share = (after.computed - before.computed) / (performance.now() - from) / after.cpus;
    on = false;
    const { outcomes, slowest } = await calls;
    console.log(
      "eight loops lived, ms:",
      lived,
      `of the processors used: ${share.toFixed(2)}; slowest quiet call ${slowest}`,
    );
    // Beside 20 busy apps a loop lived 24 to 35 s, and beside seven about 11.4.
    for (const ms of lived) expect(ms).toBeLessThan(35_000);
    expect(Object.keys(outcomes)).toEqual(["ok"]);
    expect(Object.keys((await honest).outcomes)).toEqual(["ok"]);
    // Three quarters are the apps' and the supervisor needs some: never all of them, which would hold everyone back.
    expect(share).toBeLessThan(0.95);
    // Nothing a person would notice.
    expect(slowest).toBeLessThan(1000);
  }, 120_000);

  test("a workspace with eight busy apps leaves another's one app the share of a whole workspace", async () => {
    const busy = Array.from({ length: 8 }, () => app("busy"));
    const other = app("other");
    await Promise.all([...busy, other].map((one) => one.call("count")));
    let on = true;
    const calls = busy.map((one) =>
      keepCalling(
        () => on,
        () => one.call("compute", { turns: second / 4 }),
      ),
    );
    await Bun.sleep(1500);
    const took: number[] = [];
    for (let i = 0; i < 10; i++) {
      const from = performance.now();
      expect(outcome(await other.call("compute", { turns: second * 0.4 }))).toBe("ok");
      took.push(Math.round(performance.now() - from));
      await Bun.sleep(600);
    }
    on = false;
    const outcomes = (await Promise.all(calls)).flatMap(({ outcomes }) => Object.keys(outcomes));
    expect([...new Set(outcomes)]).toEqual(["ok"]);
    const { cpus } = await seen();
    const each = (APP_SHARING_FROM * cpus) / 9;
    console.log("400 ms of computing beside a busy workspace took, ms:", took);
    // Counted app by app it would get a ninth of what is shared out. In half the time that takes, it got twice as much.
    if (each < 0.4) expect(took.sort((a, b) => a - b)[5]).toBeLessThan(400 / each / 2);
  }, 60_000);
});

describe.skipIf(!LIMITS_URL)("a process grown past its mark, under load", () => {
  test("an app that keeps nothing doesn't grow with its calls", async () => {
    const one = app("answers");
    const answers = Array.from({ length: 4 }, async () => {
      for (let i = 0; i < 2500; i++) expect(outcome(await one.call("count"))).toBe("ok");
    });
    await Promise.all(answers);
    const holds = (await seen()).largest / MB;
    console.log(`after 10,000 calls it holds ${Math.round(holds)} MB`);
    // Left to itself V8 let them grow to 62 MB, and to 104 with a key.
    expect(holds).toBeLessThan(50);
  }, 60_000);

  test("a new one takes its place once a minute, no call is lost, and its Listener is never there twice", async () => {
    const outside = hub();
    const growing = app("growing", (request, whole) =>
      request.url.endsWith("/connect") ? outside.ask(request, whole) : rows(request, whole),
    );
    // Until it was replaced twice and the third process has had it to itself for a moment.
    let until = performance.now() + 2 * APP_REPLACE_EVERY_MS;
    const on = () => performance.now() < until;
    const processes = new Set<unknown>();
    const over = new AbortController();
    /** As the server keeps a Listener: started again whenever its copy ended, and where the app then runs. */
    const listener = (async () => {
      const ends: string[] = [];
      while (!over.signal.aborted) {
        const ended = growing.call("listens", {}, { kind: "listener", timeoutMs: undefined, signal: over.signal });
        await ended.then(
          (answer) => ends.push(outcome(answer)),
          () => {},
        );
      }
      return ends;
    })();
    const leaking = Array.from({ length: 4 }, () =>
      keepCalling(on, async () => {
        const answer = await growing.call("leaks", { mb: 270 });
        if (answer.ok && !processes.has(answer.value) && processes.add(answer.value).size === 3)
          until = performance.now() + 5000;
        return answer;
      }),
    );
    const reading = Array.from({ length: 4 }, () => keepCalling(on, () => growing.call("reads")));
    const slow = keepCalling(on, () => growing.call("wait", { ms: 3000 }));
    const calls = await Promise.all([...leaking, ...reading, slow]);
    over.abort();
    const ends = await listener;

    const replaced = (await logsOf(growing)).filter((line) => line.msg.includes("replaced"));
    console.log(
      "calls:",
      calls,
      "replaced at, s:",
      replaced.map(({ at }) => Math.round(at / 1000)),
      "copies:",
      outside.told,
    );
    expect(calls.flatMap(({ outcomes }) => Object.keys(outcomes)).filter((how) => how !== "ok")).toEqual([]);
    expect(await killsOf(growing)).toBeUndefined();
    expect(processes.size).toBe(3);
    expect(replaced).toHaveLength(2);
    // Told as the old one ended, which its slowest call puts off by up to 3 s.
    expect((replaced[1]?.at ?? 0) - (replaced[0]?.at ?? 0)).toBeGreaterThan(APP_REPLACE_EVERY_MS - 5000);
    expect(ends).toEqual(["stopping/new_process", "stopping/new_process"]);
    expect(outside.told).toEqual({ most: 1, opened: 3 });
  }, 150_000);

  /** Fills the app until a new process has taken over; `old` is what its first one answers to `who`. */
  const replaced = async (growing: App, old: AppAnswer) => {
    for (let i = 0; i < 7; i++) await Promise.all(Array.from({ length: 45 }, () => growing.call("leaks", { mb: 280 })));
    const from = performance.now();
    let now = old;
    while (now.ok && old.ok && now.value === old.value && performance.now() - from < 8000)
      now = await growing.call("who");
    expect(now).toMatchObject({ ok: true });
    expect(now).not.toMatchObject({ value: old.ok && old.value });
    return from;
  };

  test("a Listener that hears leaves at once and one that doesn't is cut off after its 10 s, and only then starts anew", async () => {
    for (const isDeaf of [false, true]) {
      const outside = hub();
      const one = app("listening", (request, whole) => outside.ask(request, whole));
      const listens = (signal?: AbortSignal) =>
        one.call("listens", { deaf: isDeaf }, { kind: "listener", timeoutMs: undefined, signal });
      const first = listens().then((answer) => ({ answer, at: performance.now() }));
      // Its new calls go to the new process at once, whatever its Listener does.
      const from = await replaced(one, await one.call("who"));
      const { answer, at } = await first;
      expect(outcome(answer)).toBe("stopping/new_process");
      console.log(`a ${isDeaf ? "deaf" : "hearing"} Listener was gone after ${Math.round(at - from)} ms`);
      if (isDeaf) expect(at - from).toBeWithin(9000, 13_000);
      else expect(at - from).toBeLessThan(5000);
      const over = new AbortController();
      const second = listens(over.signal);
      for (let i = 0; i < 100 && outside.told.opened < 2; i++) await Bun.sleep(50);
      expect(outside.told).toEqual({ most: 1, opened: 2 });
      over.abort();
      await second.catch(() => {});
    }
  }, 60_000);

  test("its calls in flight are counted over the old process and the new one together", async () => {
    const one = app("counted");
    const waits = (length: number) => Array.from({ length }, () => one.call("wait", { ms: 10_000 }));
    const inOld = waits(50);
    await replaced(one, await one.call("who"));
    const inNew = waits(50);
    await Bun.sleep(200);
    expect(await one.call("who")).toMatchObject({ error: { code: "limit_reached", what: "calls_in_flight" } });
    const outcomes = (await Promise.all([...inOld, ...inNew])).map(outcome);
    expect(outcomes.filter((how) => how !== "ok")).toEqual([]);
    expect(await one.call("who")).toMatchObject({ ok: true });
  }, 60_000);
});
