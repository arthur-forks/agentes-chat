/**
 * The memory of all apps together (ADR 0402 §9), on the App sandbox's real service in a container of 1 GB and of 2: who
 * gives way when it fills, and that the kernel never has to end anyone. `limits.test.ts` takes one app at a time.
 *
 * Only `scripts/app-sandbox-test.sh together` runs it.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  APP_CEILING_SHARE,
  APP_HELD_BACK_BYTES,
  APP_MEMORY_BYTES,
  APP_ROOM_WAIT_MS,
} from "@agenteschat/adapters/app-guards";
import type { AppCall } from "@agenteschat/adapters/app-sandbox";
import { type App, app, build, HEAVY, keepCalling, LIMITS_URL, MB, outcome, rows, sandbox, seen } from "./limits-apps";

/** What one process is let hold and what it may pass that by, before the next reading: what one start or one growth adds. */
const PASSES = APP_HELD_BACK_BYTES - APP_MEMORY_BYTES;
const mb = (bytes: number) => Math.round(bytes / MB);
const running = async () => {
  const status = await sandbox.status();
  return status.state === "unreachable" ? 0 : status.processes;
};
/** The most that a build took of all those tried (ADR 0402 §11). */
const BUILD_MB = 822;
const count = (outcomes: string[]) =>
  Object.fromEntries([...new Set(outcomes)].map((how) => [how, outcomes.filter((one) => one === how).length]));

/** An honest app in use: people read from it all the time, and it is never without a call, so nothing takes it for idle. */
const inUse = (one: App, on: () => boolean) => [
  keepCalling(on, () => one.call("reads")),
  keepCalling(on, () => one.call("reads")),
  keepCalling(on, () => one.call("wait", { ms: 400 })),
  keepCalling(on, () => one.call("wait", { ms: 700 })),
];

describe.skipIf(!LIMITS_URL)("all apps together", () => {
  let limit = 0;
  let ceiling = 0;
  let killsBefore = 0;
  beforeAll(async () => {
    ({ limit, kernelKills: killsBefore } = await seen());
    ceiling = Math.min(limit * APP_CEILING_SHARE, limit - APP_HELD_BACK_BYTES);
    console.log(`a container of ${mb(limit)} MB, its ceiling at ${mb(ceiling)}`);
  });
  /** Ends the test's own loops and build, also where it failed: neither is to weigh on the next test. */
  const after: (() => unknown)[] = [];
  afterEach(async () => {
    for (const one of after.splice(0)) await one();
    const { most, kernelKills, supervisor } = await seen();
    console.log(`held at most ${mb(most)} MB of ${mb(limit)}; the supervisor itself holds ${mb(supervisor)}`);
    const kills = kernelKills - killsBefore;
    killsBefore = kernelKills;
    expect(kills).toBe(0);
  });

  test("one busy workspace fills what there is, and then its own next start waits and is refused, takes nobody's process and keeps nobody out", async () => {
    // It holds 100 MB as it starts, so its next start is known to need them.
    const heavy = app("crowd");
    const start = (more: Partial<AppCall> = {}) => heavy.call("who", null, { code: HEAVY, ...more });
    expect(outcome(await start())).toBe("ok");

    const others = Array.from({ length: 3 }, (_, i) => app(`other-${i}`));
    const theirs = await Promise.all(others.map((other) => other.call("who")));
    let on = true;
    const calls = others.map((other) =>
      keepCalling(
        () => on,
        () => other.call("count"),
        200,
      ),
    );
    const over = new AbortController();
    const holders: Promise<unknown>[] = [];
    // Its workspace's own idle process is the first to make way: until it did, and there is no room for it again.
    while ((await running()) > others.length + holders.length || (await seen()).held < ceiling - 80 * MB) {
      const input = { mb: 20, every: 10, hold: 120_000 };
      const holds = app("crowd").call("grows", input, { kind: "listener", timeoutMs: undefined, signal: over.signal });
      holders.push(holds.catch(() => {}));
      await Bun.sleep(400);
    }

    // A page's read has 10 s in all, and is refused then as for want of room.
    let from = performance.now();
    expect(await start({ kind: "read", timeoutMs: undefined })).toMatchObject({
      error: { code: "rate_limited", retryable: true },
    });
    expect(performance.now() - from).toBeWithin(9900, 13_000);
    from = performance.now();
    expect(await start()).toMatchObject({ error: { code: "rate_limited", seconds: APP_ROOM_WAIT_MS / 1000 } });
    expect(performance.now() - from).toBeWithin(APP_ROOM_WAIT_MS - 100, APP_ROOM_WAIT_MS + 3000);
    expect(await Promise.all(others.map((other) => other.call("who")))).toEqual(theirs);
    // Somebody else's app starts all the same, in what is held back.
    expect(outcome(await app("newcomer").call("who"))).toBe("ok");

    const waits = start();
    await Bun.sleep(3000);
    from = performance.now();
    over.abort();
    expect(outcome(await waits)).toBe("ok");
    console.log(
      `${holders.length} busy apps of one workspace; a start went in ${Math.round(performance.now() - from)} ms after there was room`,
    );
    on = false;
    expect((await Promise.all(calls)).flatMap(({ outcomes }) => Object.keys(outcomes))).toEqual(["ok", "ok", "ok"]);
  }, 120_000);

  test("idle apps are stopped before their memory passes the ceiling, and each starts again on its next call", async () => {
    const apps = Array.from({ length: (100 * limit) / (1024 * MB) }, (_, i) => app(`fits-${i % 5}`));
    const line = [...apps];
    const outcomes: string[] = [];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let one = line.shift(); one; one = line.shift()) outcomes.push(outcome(await one.call("count")));
      }),
    );
    const { most } = await seen();
    console.log(`${apps.length} small apps called one after another: ${await running()} stay`);
    expect(count(outcomes)).toEqual({ ok: apps.length });
    expect(most).toBeLessThan(ceiling + PASSES);
    expect(await running()).toBeLessThan(apps.length);
    const first = await (apps[0] as App).call("count");
    expect(first).toMatchObject({ value: 1 });
  }, 120_000);

  test("with nothing idle and two apps growing one is ended, and the kernel ends none", async () => {
    // In 2 GB others hold most of the first one, each of them less than one that grows has when it gets tight.
    const held = limit > 1500 * MB ? Array(11).fill(105) : [150];
    const steady = held.map((size, i) => app(`steady-${i}`).call("grows", { mb: size, every: 20, hold: 12_000 }));
    await Bun.sleep(2500);
    const growers = [app("grower-1"), app("grower-2")].map((one) =>
      one.call("grows", { mb: 310, every: 30, hold: 6000 }),
    );
    const outcomes = (await Promise.all(growers)).map(outcome);
    console.log("two growing apps:", outcomes);
    expect(outcomes.sort()).toEqual(["ok", "unreachable/server_memory"]);
    expect(count((await Promise.all(steady)).map(outcome))).toEqual({ ok: steady.length });
  }, 60_000);

  test("two apps that fill memory as fast as they can are ended, and the kernel ends none", async () => {
    const outcomes = await Promise.all(
      ["one", "two"].map(async (who) => outcome(await app(`floods-${who}`).call("floods"))),
    );
    for (const how of outcomes) expect(["unreachable/memory", "unreachable/server_memory"]).toContain(how);
  }, 60_000);

  test("a build costs no app its process, and an app that takes the build's memory is ended", async () => {
    const honest = app("honest", rows);
    let on = true;
    after.push(
      () => build.end(),
      () => (on = false),
    );
    const calls = inUse(honest, () => on);
    await Bun.sleep(500);
    const asked = performance.now();
    await build.start(BUILD_MB);
    console.log(`the build waited ${Math.round(performance.now() - asked)} ms`);
    // What the build leaves of the limit is the apps' to hold: 124 MB in 1 GB, 1,148 in 2.
    const large = limit > 1500 * MB;
    const steady = Array.from({ length: large ? 3 : 0 }, (_, i) =>
      app(`steady-${i}`).call("grows", { mb: 170, every: 20, hold: 14_000 }),
    );
    await Bun.sleep(5000);
    const beside = await seen();
    // Nobody but the build came: nobody is ended for it.
    expect(beside.logs.filter(({ appId }) => appId === honest.appId)).toEqual([]);
    const growers = Array.from({ length: large ? 2 : 1 }, (_, i) => app(`beside-${i}`));
    const outcomes = await Promise.all(
      growers.map(async (one) => outcome(await one.call("grows", { mb: 310, every: 50, hold: 3000 }))),
    );
    const steadily = (await Promise.all(steady)).map(outcome);
    // The build's memory, on its way back as it ends, is nobody's to pay for either: not an idle app's.
    const idle = large ? app("idle") : null;
    const before = await idle?.call("who");
    await build.end();
    await Bun.sleep(500);
    expect(await idle?.call("who")).toEqual(before);
    on = false;
    const honestly = await Promise.all(calls);
    console.log(`beside a build ${mb(beside.most)} MB at most were held; the apps growing then:`, outcomes, honestly);
    expect(outcomes.filter((how) => how !== "ok")).toEqual(["unreachable/server_memory"]);
    expect(steadily.filter((how) => how !== "ok")).toEqual([]);
    // Also in 1 GB, where the two have 124 MB between them: who fills it goes, not who was there.
    expect(honestly.flatMap(({ outcomes }) => Object.keys(outcomes))).toEqual(["ok", "ok", "ok", "ok"]);
  }, 90_000);

  test("idle, busy, growing and looping apps with a build among them: the honest ones go on", async () => {
    let until = performance.now() + 60_000;
    after.push(
      () => build.end(),
      () => (until = 0),
    );
    const on = () => performance.now() < until;
    const busy = Array.from({ length: limit > 1500 * MB ? 6 : 1 }, (_, i) => app(`busy-${i % 3}`, rows));
    const now_and_then = Array.from({ length: 12 }, (_, i) => app(`seldom-${i % 4}`));
    const honest = busy.flatMap((one) => inUse(one, on));
    const seldom = now_and_then.map((one) => keepCalling(on, () => one.call("count"), 4000));
    const hostile = ["floods", "fillsHeap", "loops"].map((what) => {
      const one = app(`hostile-${what}`);
      return keepCalling(on, () => one.call(what), 1000);
    });
    const growing = app("growing");
    const grows = keepCalling(on, () => growing.call("grows", { mb: 250, every: 50, hold: 1000 }), 500);
    await Bun.sleep(10_000);
    const asked = performance.now();
    await build.start(BUILD_MB);
    const waited = performance.now() - asked;
    await Bun.sleep(10_000);
    await build.end();
    const [honestly, seldomly, badly, grew] = await Promise.all(
      [honest, seldom, hostile, [grows]].map((all) => Promise.all(all)),
    );
    console.log(
      "busy:",
      honestly,
      "seldom called:",
      seldomly,
      "hostile:",
      badly,
      "growing:",
      grew,
      `the build waited ${Math.round(waited)} ms`,
    );
    // In 1 GB a build leaves 124 MB for all of them. With three hostile apps and a growing one in there too, the busy one
    // may be the one that holds the most, and is then the one that goes (ADR 0402 §9).
    const mayHappen = limit > 1500 * MB ? ["ok"] : ["ok", "unreachable/server_memory"];
    for (const { outcomes } of honestly ?? [])
      for (const how of Object.keys(outcomes)) expect(mayHappen).toContain(how);
    // A start may be refused, after its wait. What runs is lost only where a busy one may be too: one that just started
    // gained all it holds, which counts twice, and in 1 GB that can be the most.
    for (const { outcomes } of seldomly ?? [])
      for (const how of Object.keys(outcomes)) expect([...mayHappen, "rate_limited"]).toContain(how);
  }, 180_000);
});
