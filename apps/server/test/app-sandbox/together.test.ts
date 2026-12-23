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
import { type App, app, build, keepCalling, LIMITS_URL, MB, outcome, rows, sandbox, seen } from "./limits-apps";

/** What one process is let hold and what it may pass that by, before the next reading: what one start or one growth adds. */
const PASSES = APP_HELD_BACK_BYTES - APP_MEMORY_BYTES;
const mb = (bytes: number) => Math.round(bytes / MB);
const running = async () => {
  const status = await sandbox.status();
  return status.state === "unreachable" ? 0 : status.processes;
};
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
  beforeAll(async () => {
    ({ limit } = await seen());
    ceiling = Math.min(limit * APP_CEILING_SHARE, limit - APP_HELD_BACK_BYTES);
    console.log(`a container of ${mb(limit)} MB, its ceiling at ${mb(ceiling)}`);
  });
  afterEach(async () => {
    const { most, kernelKills, supervisor } = await seen();
    console.log(`held at most ${mb(most)} MB of ${mb(limit)}; the supervisor itself holds ${mb(supervisor)}`);
    expect(kernelKills).toBe(0);
  });

  test("idle apps are stopped before their memory passes the ceiling, and each starts again on its next call", async () => {
    const apps = Array.from({ length: (60 * limit) / (1024 * MB) }, (_, i) => app(`fits-${i % 5}`));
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

  test("one busy workspace takes all but what the others use, and then its own next start waits, and is refused", async () => {
    const others = Array.from({ length: 3 }, (_, i) => app(`other-${i}`));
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
    const hold = async () => {
      const one = app("crowd");
      const answer = await one.call("who", null, { kind: "read", timeoutMs: undefined });
      if (answer.ok) {
        holders.push(
          one
            .call(
              "grows",
              { mb: 60, step: 20, every: 10, hold: 90_000 },
              { kind: "listener", timeoutMs: undefined, signal: over.signal },
            )
            .catch(() => {}),
        );
        await Bun.sleep(100);
      }
      return answer;
    };
    // A page's read has 10 s in all: it is refused then, and as for want of room.
    let from = performance.now();
    let last = await hold();
    while (last.ok) {
      from = performance.now();
      last = await hold();
    }
    expect(last).toMatchObject({ error: { code: "rate_limited", retryable: true } });
    expect(performance.now() - from).toBeWithin(9900, 13_000);
    const theirs = await Promise.all(others.map((other) => other.call("who")));

    from = performance.now();
    const waited = await app("crowd").call("who");
    expect(waited).toMatchObject({ error: { code: "rate_limited", seconds: APP_ROOM_WAIT_MS / 1000 } });
    expect(performance.now() - from).toBeWithin(APP_ROOM_WAIT_MS - 100, APP_ROOM_WAIT_MS + 3000);
    // All that time the workspace that holds the most took nobody's process.
    expect(await Promise.all(others.map((other) => other.call("who")))).toEqual(theirs);
    // And anyone else's start goes in, or waits, but the crowd's processes in use are left alone.
    from = performance.now();
    const waits = app("crowd").call("who");
    await Bun.sleep(3000);
    over.abort();
    expect(outcome(await waits)).toBe("ok");
    console.log(
      `${holders.length} busy apps of one workspace; a start went in ${Math.round(performance.now() - from - 3000)} ms after there was room`,
    );
    on = false;
    expect((await Promise.all(calls)).flatMap(({ outcomes }) => Object.keys(outcomes))).toEqual(["ok", "ok", "ok"]);
  }, 120_000);

  test("with nothing idle and two apps growing one is ended, and the kernel ends none", async () => {
    // In 2 GB others hold most of the first one.
    const held = [150, ...Array.from({ length: Math.round(limit / (1024 * MB) - 1) * 4 }, () => 240)];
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

  test("no app that did nothing wrong is ended beside a build, and one that takes the build's memory is", async () => {
    const honest = app("honest", rows);
    let on = true;
    const calls = inUse(honest, () => on);
    await Bun.sleep(500);
    const asked = performance.now();
    await build.start(850);
    console.log(`the build waited ${Math.round(performance.now() - asked)} ms`);
    await Bun.sleep(5000);
    const beside = await seen();
    // What the builds leave of the limit is the apps' to hold: 124 MB in 1 GB, 1,148 in 2.
    const growers = Array.from({ length: limit > 1500 * MB ? 4 : 1 }, (_, i) => app(`beside-${i}`));
    const outcomes = await Promise.all(
      growers.map(async (one) => outcome(await one.call("grows", { mb: 310, every: 50, hold: 3000 }))),
    );
    await build.end();
    on = false;
    const honestly = await Promise.all(calls);
    console.log(`beside a build ${mb(beside.most)} MB at most were held; the apps growing then:`, outcomes, honestly);
    expect(outcomes).toContain("unreachable/server_memory");
    expect(count(honestly.flatMap(({ outcomes }) => Object.keys(outcomes)))).toEqual({ ok: 4 });
  }, 90_000);

  test("idle, busy, growing and looping apps with a build among them: the honest ones lose no call", async () => {
    const until = performance.now() + 60_000;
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
    await build.start(850);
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
    for (const { outcomes } of honestly ?? []) expect(Object.keys(outcomes)).toEqual(["ok"]);
    // A start may be refused, after its wait: nothing that ran is ever lost.
    for (const { outcomes } of seldomly ?? [])
      for (const how of Object.keys(outcomes)) expect(["ok", "rate_limited"]).toContain(how);
  }, 180_000);
});
