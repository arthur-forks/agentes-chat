/**
 * What the App sandbox does after five minutes (ADR 0402 §7, §8), on its real service and by the clock.
 *
 * Only `scripts/app-sandbox-test.sh lasting` runs it.
 */
import { expect, test } from "bun:test";
import { APP_IDLE_MS, APP_LASTING_MS } from "@agenteschat/adapters/app-guards";
import { app, hub, LIMITS_URL, outcome, sandbox } from "./limits-apps";

const killed = async () => {
  const status = await sandbox.status();
  return status.state === "unreachable" ? null : status.killed.map(({ appId, inARow }) => ({ appId, inARow }));
};

test.skipIf(!LIMITS_URL)(
  "an app idle for 5 minutes is stopped and starts again, one with a Listener stays, and a process that lasts ends a row of kills",
  async () => {
    const [idle, seldom, hostile] = [app("idle"), app("seldom"), app("hostile")];
    const outside = hub();
    const listening = app("listening", outside.ask);
    const over = new AbortController();
    const listener = listening.call("listens", {}, { kind: "listener", timeoutMs: undefined, signal: over.signal });
    const gone = listener.then(outcome, () => "given up");
    for (const one of [idle, seldom, listening]) expect(await one.call("count")).toMatchObject({ value: 1 });
    const from = performance.now();
    const at = (ms: number) => Bun.sleep(from + ms - performance.now());
    for (let i = 0; i < 2; i++) expect(outcome(await hostile.call("floods"))).toBe("unreachable/memory");
    // This process is called now and then, so it lasts.
    const since = performance.now();
    await hostile.call("count");
    expect(await killed()).toEqual([{ appId: hostile.appId, inARow: 2 }]);

    await at(APP_IDLE_MS - 20_000);
    expect(await seldom.call("count")).toMatchObject({ value: 2 });
    expect(await hostile.call("count")).toMatchObject({ value: 2 });
    expect(await killed()).toEqual([{ appId: hostile.appId, inARow: 2 }]);

    await at(Math.max(APP_IDLE_MS, since - from + APP_LASTING_MS) + 2000);
    expect(await idle.call("count")).toMatchObject({ value: 1 });
    expect(await seldom.call("count")).toMatchObject({ value: 3 });
    expect(await listening.call("count")).toMatchObject({ value: 2 });
    expect(outside.told).toEqual({ most: 1, opened: 1 });
    expect(await killed()).toEqual([]);
    over.abort();
    expect(await gone).toBe("given up");
  },
  APP_IDLE_MS + 60_000,
);
