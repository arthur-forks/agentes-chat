/**
 * Listeners on the App sandbox's real service (ADR 0407, ADR 0402 §10): the same tests the fake passes, and what only the
 * kernel's counts decide: a copy that is busy for long with honest work is left alone, one in a loop loses its process, and
 * copies take none of the calls an app may have in flight.
 *
 * Only `scripts/app-sandbox-test.sh listeners 2g` runs it: it needs the service, on Linux.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { APP_CALLS_IN_FLIGHT, APP_COMPUTING_MS, APP_LISTENER_KEYS } from "@agenteschat/adapters/app-guards";
import { type AppCall, type AppProgram, type AppSandbox, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { built, source } from "../../../../packages/adapters/test/app-build-contract";
import { listenerContract } from "../../../../packages/adapters/test/app-listener-contract";
import { LIMITS_URL, outcome } from "./limits-apps";

let made: AppSandbox | undefined;
const sandbox = () => (made ??= createAppSandbox({ url: LIMITS_URL as string }));
afterAll(() => made?.close());

if (LIMITS_URL) listenerContract("a Listener in the App sandbox", sandbox);

/** Time stands still in an app as it computes, so its work is counted in turns of a loop. */
const APP = `import { defineApp, listener, query, z } from "@agenteschat/app";
const compute = (turns: number) => { let x = 1; for (let i = 0; i < turns; i++) x = (x * 48271) % 2147483647; return x; };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
export default defineApp({
  name: "Busy", description: "Works", language: "en",
  tools: {
    compute: query({ description: "Computes", input: z.object({ turns: z.number() }), output: z.any() },
      async (_, { turns }) => compute(turns)),
    waits: query({ description: "Waits", input: z.object({ ms: z.number() }), output: z.any() },
      async (_, { ms }) => { await sleep(ms); return "waited"; }),
  },
  listeners: {
    line: listener({ keyed: true }, async (ctx, run) => {
      let handled = 0;
      run.onMessage(async ({ turns }: any) => {
        while (turns === "for ever");
        compute(turns);
        return ++handled;
      });
      await new Promise<void>((done) => run.signal.addEventListener("abort", () => done()));
    }),
  },
});
`;

describe.skipIf(!LIMITS_URL)("copies of a Listener", () => {
  let program: Promise<AppProgram> | undefined;
  const ready = () =>
    (program ??= sandbox()
      .build({ orgId: "org-busy", appId: "app-1", files: source({ "index.ts": APP }) })
      .then((answer) => built(answer).program));
  const over = new AbortController();
  afterAll(() => over.abort());
  let apps = 0;
  /** One app: its calls, and its copies, which are given `messages` one after another as they answer. */
  const app = () => {
    const id = `busy-${process.pid}-${++apps}`;
    const version = { id, appId: `app-of-${id}`, orgId: "org-busy" };
    const call = async (more: Partial<AppCall>) => {
      const app = await ready();
      return sandbox().call({
        ...{
          version,
          program: () => app,
          kind: "read" as const,
          name: "",
          input: {},
          caller: { via: "page" as const },
        },
        ask: () => new Response("null"),
        ...more,
      });
    };
    const copy = (key: string, messages: unknown[] = []) => {
      const answered: unknown[] = [];
      let up = false;
      const ended = call({
        ...{
          kind: "listener",
          name: "line",
          input: { key, reason: "started", attempt: 1 },
          caller: { via: "listener" },
        },
        signal: over.signal,
        ask: async (request) => {
          const what = new URL(request.url).pathname.split("/")[2];
          if (what === "up") up = true;
          if (what === "answer") answered.push(((await request.json()) as { answered: unknown }).answered);
          if (what !== "messages") return new Response("null");
          if (messages.length > 0) return Response.json({ id: String(messages.length), message: messages.shift() });
          await Bun.sleep(500);
          return new Response(null, { status: 204 });
        },
      }).then(outcome, () => "given up");
      return { ended, answered, isUp: () => up };
    };
    return { call, copy };
  };
  const until = async (what: () => boolean) => {
    for (let i = 0; i < 6000 && !what(); i++) await Bun.sleep(10);
    expect(what()).toBe(true);
  };

  test("one with three times the limit's work to do, a message after another, is left alone, and one in a loop is ended", async () => {
    const honest = app();
    await honest.call({ name: "compute", input: { turns: 1e8 } });
    const began = performance.now();
    await honest.call({ name: "compute", input: { turns: 1e8 } });
    // A second of one processor for each message, on this machine.
    const turns = (1e8 * 1000) / (performance.now() - began);
    const count = (3 * APP_COMPUTING_MS) / 1000;
    const from = performance.now();
    const busy = honest.copy("busy", Array(count).fill({ turns }));
    await until(() => busy.answered.length === count);
    console.log(`${count} messages of a second each took ${Math.round(performance.now() - from)} ms`);
    expect(busy.answered.at(-1)).toEqual({ ok: true, value: count });
    // Idle again, it is still there.
    await Bun.sleep(APP_COMPUTING_MS);
    expect(await Promise.race([busy.ended, "there"])).toBe("there");

    const looping = app().copy("loops", [{ turns: "for ever" }]);
    const since = performance.now();
    expect(await looping.ended).toBe("unreachable/computing");
    console.log(`a copy in a loop lived ${Math.round(performance.now() - since)} ms`);
    expect(performance.now() - since).toBeWithin(4000, 9000);
  }, 120_000);

  test("as many as an app may run take none of the calls it may have in flight", async () => {
    const { call, copy } = app();
    const copies = Array.from({ length: APP_LISTENER_KEYS }, (_, i) => copy(`k${i}`));
    await until(() => copies.every((one) => one.isUp()));
    const waits = Array.from({ length: APP_CALLS_IN_FLIGHT }, () => call({ name: "waits", input: { ms: 2000 } }));
    expect((await Promise.all(waits)).map(outcome)).toEqual(Array(APP_CALLS_IN_FLIGHT).fill("ok"));
    expect(await Promise.race([...copies.map((one) => one.ended), "there"])).toBe("there");
  }, 120_000);
});
