/**
 * A suspension that lands on an app's work (ADR 0414 §3): its code is killed at once, wherever it runs, none starts, nothing
 * is cancelled, and what was cut off is done once it lifts.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_SUSPENDED_TOLD_EVERY_MS } from "@agenteschat/adapters";
import { toolCall } from "../../adapters/test/app-sandbox-contract";
import { appExecutionStep, setOrgStanding, standingSandbox } from "../src/index";
import { executionsSandbox, MINUTE } from "./executions-app";
import { declares, type WebhooksApp, webhooksApp } from "./webhooks-app";

/** Each writes that it began, and ends only once a note says so. On a timer: workerd ends a call that waits for nothing. */
const OPENS = `
const opened = async (ctx: Any, what: string) => {
  await note(ctx, what + " began");
  if (!(await isNoted(ctx, "open"))) await new Promise((done) => setTimeout(done, 60_000));
  await note(ctx, what + " ended");
};
(tools as Any).waits = mutation({ description: "Waits", input: any }, (ctx) => opened(ctx, "call"));
`;
const FUNCTIONS = `{
  works: durable({ input: any }, async (step) => {
    await step.do("first", (ctx) => note(ctx, "first"));
    await step.do("long", (ctx) => opened(ctx, "step"));
    await step.do("last", (ctx) => note(ctx, "last"));
  }),
  hears: durable({ input: any }, async (step) => { await step.waitFor("go"); await step.do("heard", (ctx) => note(ctx, "heard")); }),
  sleeps: durable({ input: any }, (step) => step.sleep("a while", "1 minute")),
}`;
const WEBHOOKS = `{
  kept: webhook({ methods: ["POST"], signature: none(), handle: (ctx: Any) => opened(ctx, "webhook") }),
  asks: webhook({ methods: ["POST"], signature: none(), respond: { POST: async (ctx: Any) => { await opened(ctx, "answer"); return { status: 200 }; } }, handle: async () => {} }),
}`;
const SUSPENDED = { code: "stopping", reason: "suspended" };

const sandbox = executionsSandbox();
let a: WebhooksApp;
/** Of the workspaces of the tests before, which nobody suspended. */
let others: number;
beforeEach(async () => {
  others = await processes();
  a = await webhooksApp(
    sandbox,
    declares(WEBHOOKS, "", FUNCTIONS).replace("const functions =", `${OPENS}\nconst functions =`),
  );
});
afterEach(() => a.close());
afterAll(() => sandbox.close());

/** `by`: the server that is asked. Null: one with no App sandbox at hand. */
const stands = (
  state: "active" | "hold" | "suspended",
  by: Pick<typeof a.appSandbox, "suspend"> | null = a.appSandbox,
) =>
  setOrgStanding({ db: a.f.db, pubsub: a.f.pubsub, appSandbox: by }, a.f.org.id, {
    state,
    reason: null,
    notice: "silent",
  });
/** What it wrote, read with none of its code. */
const wrote = async (): Promise<string[]> =>
  JSON.parse(
    await a.databases.run(a.app, [{ text: "select what from notes order by id", values: [] }], { readOnly: true }),
  )[0].rows.flat();
const until = async (what: string) => {
  for (let i = 0; i < 500; i++) {
    if ((await wrote()).includes(what)) return;
    await Bun.sleep(10);
  }
  throw new Error(`it never wrote "${what}"`);
};
const processes = async () => {
  const status = await sandbox.status();
  return status.state === "on" ? status.processes : -1;
};
const within = async (ms: number, what: Promise<unknown>) => {
  const from = performance.now();
  await what;
  expect(performance.now() - from).toBeLessThan(ms);
};
/** It lifts, and everything goes on for as long as it takes. */
const lifts = async () => {
  await stands("active");
  await a.call("note", { what: "open" });
  a.later(MINUTE);
  await a.settle();
};

describe("work in flight as its workspace is suspended", () => {
  test("a Step is cut off and counts as not run, nothing is cancelled, and it is done once as it lifts", async () => {
    const [id, waits, sleeps] = [await a.start("works"), await a.start("hears"), await a.start("sleeps")];
    const working = a.settle();
    await until("step began");
    await stands("suspended");
    await within(1000, working);
    expect(await processes()).toBe(others);
    // Nothing of it moves, however long it stands.
    a.later(60 * MINUTE);
    await a.settle();
    await a.executions.sweep();
    await a.settle();
    expect(await a.states([id, waits, sleeps])).toEqual(["running", "waiting", "sleeping"]);
    expect((await a.stepRows(id)).map(({ name, state, tries }) => [name, state, tries.length])).toEqual([
      ["first", "done", 1],
      ["long", "open", 0],
    ]);
    expect(await processes()).toBe(others);
    await lifts();
    expect(await a.states([id, waits, sleeps])).toEqual(["done", "waiting", "done"]);
    // Its first write was kept with its receipt, so the Step that runs again doesn't make it again.
    expect(await wrote()).toEqual(["first", "step began", "open", "step ended", "last"]);
    // Whoever looks after the app reads that it was cut off, which counts for nothing.
    const long = (await a.stepRows(id)).find(({ name }) => name === "long")?.id as string;
    const step = await appExecutionStep(a.deps, a.asking, { execution: id, step: long });
    expect(step.calls.map(({ ended, failure, counted }) => [ended !== null, failure, counted])).toEqual([
      [true, null, false],
      [false, null, false],
    ]);
  });

  test("on another server it is cut off within a second, though nobody told it", async () => {
    const id = await a.start("works");
    const working = a.settle();
    await until("step began");
    await stands("suspended", null);
    const gone = async () => {
      await working;
      while ((await processes()) !== others) await Bun.sleep(20);
    };
    await within(2500, gone());
    await lifts();
    expect(await a.states([id])).toEqual(["done"]);
    expect(await wrote()).toEqual(["first", "step began", "open", "step ended", "last"]);
  });

  test("with the App sandbox out of reach the server lets go of it all the same, and it is told as soon as it can be", async () => {
    let isReached = false;
    const told: string[][] = [];
    const away = {
      ...sandbox,
      suspend: async (orgIds: readonly string[]) => {
        if (!isReached) return false;
        told.push([...orgIds]);
        return sandbox.suspend(orgIds);
      },
    };
    let now = 0;
    const server = standingSandbox(a.f.db, away, { clock: () => now });
    const { version } = toolCall("wait");
    const call = server.call(
      toolCall("wait", { ms: 20_000 }, { version: { ...version, orgId: a.f.org.id, appId: a.app.id } }),
    );
    await Bun.sleep(300);
    const before = await processes();
    await stands("suspended", server);
    expect(await call).toMatchObject({ ok: false, error: SUSPENDED });
    expect(await processes()).toBe(before);
    await server.tick();
    expect(told).toEqual([]);
    isReached = true;
    await server.tick();
    expect(told).toEqual([[a.f.org.id]]);
    expect(await processes()).toBe(others);
    // And now and then, for what a server that is gone may have left there.
    await server.tick();
    now += APP_SUSPENDED_TOLD_EVERY_MS;
    await server.tick();
    expect(told).toHaveLength(2);
    await stands("active");
    now += APP_SUSPENDED_TOLD_EVERY_MS;
    await server.tick();
    expect(told).toHaveLength(2);
  });

  test("a person's call and a webhook's answer end, and a kept call is handled once as it lifts", async () => {
    await a.send("kept");
    const address = await a.addressed("asks");
    const working = a.settle();
    await until("webhook began");
    const cut = [a.call("waits").catch(({ failure }) => failure), a.at(address)] as const;
    await until("call began");
    await until("answer began");
    await stands("suspended");
    await within(1000, working);
    expect(await cut[0]).toMatchObject(SUSPENDED);
    // As whoever calls a suspended workspace's address is told.
    expect((await cut[1]).status).toBe(404);
    expect((await a.at(address)).status).toBe(404);
    expect((await a.rows("kept")).map(({ state, attempts }) => [state, attempts])).toEqual([["kept", 0]]);
    await lifts();
    expect((await a.rows("kept")).map(({ state, attempts }) => [state, attempts])).toEqual([["handled", 0]]);
    const ended = (await wrote()).filter((what) => what.endsWith("ended"));
    expect(ended).toEqual(["webhook ended"]);
  });
});

describe("while it is suspended", () => {
  test("no code of its apps starts, whoever asks, and another workspace's goes on", async () => {
    const { version } = toolCall("add");
    const theirs = { ...version, orgId: a.f.org.id, appId: a.app.id };
    await stands("suspended");
    const before = await processes();
    let read = 0;
    const program = () => {
      read++;
      return toolCall("add").program();
    };
    expect(await a.appSandbox.call(toolCall("add", {}, { version: theirs, program }))).toMatchObject({
      error: SUSPENDED,
    });
    expect(await a.appSandbox.build({ orgId: a.f.org.id, appId: a.app.id, files: [] })).toMatchObject({
      ok: false,
      error: { code: "unreachable", reason: "suspended" },
    });
    expect([read, await processes()]).toEqual([0, before]);
    const another = { ...theirs, orgId: crypto.randomUUID() };
    expect(await a.appSandbox.call(toolCall("add", { a: 1, b: 2 }, { version: another }))).toMatchObject({ value: 3 });
    await stands("hold");
    expect(await a.appSandbox.call(toolCall("add", { a: 1, b: 2 }, { version: theirs }))).toMatchObject({ value: 3 });
  });

  test("a build under way is given up", async () => {
    const started = Promise.withResolvers<void>();
    const builds = {
      ...sandbox,
      build: ({ signal }: { signal?: AbortSignal }) =>
        new Promise<never>((_, fail) => {
          signal?.addEventListener("abort", () => fail(signal.reason));
          started.resolve();
        }),
    };
    const server = standingSandbox(a.f.db, builds);
    const building = server.build({ orgId: a.f.org.id, appId: a.app.id, files: [] });
    await started.promise;
    await stands("suspended", server);
    expect(await building).toMatchObject({ ok: false, error: { reason: "suspended" } });
  });
});
