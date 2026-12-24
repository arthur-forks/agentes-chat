/** What a person or the app decides on a Durable execution (ADR 0405 §6, §7): trying a Halted one again, and cancelling. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_EXECUTION_MS, APP_STEP_STOP_MS } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { appChanged, changeAppState, decideExecutions, drainOutbox, EXECUTION_JOB } from "../src/index";
import { DAY, type ExecutionsApp, executionsApp, executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";

const INDEX = `${PRELUDE}
const once = { retries: { limit: 0 } };
const functions = {
  asks: durable({ input: any }, async (step) => {
    const answer = await step.do("asks", once, async (ctx) => {
      await note(ctx, "asked");
      if (!(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed");
      return ctx.step.key;
    });
    await step.do("after", (ctx) => note(ctx, "after"));
    return answer;
  }),
  both: durable({ input: any }, async (step) => {
    const ask = (name: string) => step.do(name, once, async (ctx) => {
      if (!(await isNoted(ctx, "open"))) throw new Error("closed");
      return name;
    });
    return Promise.all([ask("left"), ask("right")]);
  }),
  tells: durable({ input: any }, async (step) => {
    const other = step.do("beside", async (ctx) => note(ctx, "beside")).then(() => step.do("later", (ctx) => note(ctx, "later")));
    try {
      await step.do("asks", once, async (ctx) => { if (!(await isNoted(ctx, "open"))) throw new Error("closed"); });
    } catch (error) {
      await other;
      await step.do("tell", (ctx) => note(ctx, "told"));
      throw error;
    }
    await other;
    await step.do("after", (ctx) => note(ctx, "after"));
  }),
  mutters: durable({ input: any }, async (step) => {
    try {
      await step.do("asks", once, async (ctx) => { if (!(await isNoted(ctx, "open"))) throw new Error("closed"); });
    } catch (error) {
      step.do("mutter", async (ctx) => { while (!(await isNoted(ctx, "hush"))) await new Promise((resolve) => setTimeout(resolve, 20)); await note(ctx, "muttered"); });
      await step.do("tell", (ctx) => note(ctx, "told"));
      throw error;
    }
    await step.waitFor("go");
  }),
  tidy: durable({ input: any, cleanup: async (ctx: Any, input: Any) => { await note(ctx, "tidied " + input.n); await note(ctx, "tidied " + input.n); if (input.odd) throw new AppError("odd", "It can't be"); } },
    async (step) => { await step.waitFor("go"); }),
  hears: durable({ input: any, cleanup: (ctx: Any) => note(ctx, "tidied") }, async (step, input) => {
    await step.do("hears", async (ctx) => {
      await new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => resolve()));
      await note(ctx, "heard " + ctx.signal.reason);
      if (input.starts) await of(ctx, "tidy").start({ n: 2 }, { alone: input.alone });
    });
    await step.do("after", (ctx) => note(ctx, "after"));
  }),
  deaf: durable({ input: any, cleanup: (ctx: Any) => note(ctx, "tidied") }, (step) => step.do("deaf", () => new Promise(() => {}))),
  parent: durable({ input: any }, async (step) => {
    const children = await step.do("starts", async (ctx) => [
      await of(ctx, "tidy").start({ n: 1 }),
      await of(ctx, "tidy").start({ n: 2 }, { alone: true }),
      await of(ctx, "asks").start({}),
    ]);
    for (const child of children) await step.waitFor(child);
  }),
  waitsFor: durable({ input: any }, (step, id) => step.waitFor({ id, started: true })),
  turn: durable({ input: any, atOnce: { total: 1 } }, async (step, input) => {
    if (input.asks) await step.do("asks", once, async (ctx) => { if (!(await isNoted(ctx, "open"))) throw new Error("closed"); });
    await step.waitFor("go");
  }),
  slow: durable({ input: any }, async (step) => {
    await step.do("slow", async (ctx) => { await new Promise((resolve) => setTimeout(resolve, 800)); await note(ctx, "slow " + ctx.signal.aborted); });
    await step.do("after", (ctx) => note(ctx, "after"));
  }),
  mends: durable({ input: any }, (step, id) => step.do("mends", { retries: { limit: 1, delay: "10 seconds" } }, async (ctx) => {
    await of(ctx, "asks").retry(id);
    if (ctx.step.attempt < 2) throw new Error("the outside didn't answer");
  })),
};
export default app(functions);
`;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
beforeEach(async () => {
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES });
});
afterEach(() => a.close());

const children = async (id: string) => {
  const { workspaceAppExecutions: all } = schema;
  const rows = await a.f.db.select().from(all).where(eq(all.parentId, id)).orderBy(all.id);
  return rows.map((row) => row.id);
};
const refused = (tool: string, input: object) =>
  a.call(tool, input).then(
    () => null,
    ({ failure }) => failure,
  );
const decide = (act: "retry" | "cancel", which: object, on?: "current" | "before") =>
  decideExecutions(a.executions.deps, a.asking, { act, which: which as { id: string }, on });

describe("trying again", () => {
  test("a failed Step runs again with what it had written, and the execution goes on from there", async () => {
    const id = await a.start("asks");
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed", op: "asks" } });
    await a.call("note", { what: "open" });
    expect(await decide("retry", { id })).toEqual({ count: 1 });
    await a.settle();
    const [step] = await a.stepRows(id);
    expect(await a.row(id)).toMatchObject({ state: "done", halt: null, result: step?.id });
    // What it wrote as it failed is written once.
    expect(await a.notes()).toEqual(["asked", "open", "after"]);
  });

  test("Steps that failed side by side run again together", async () => {
    const id = await a.start("both");
    await a.settle();
    expect((await a.row(id)).state).toBe("halted");
    await a.call("note", { what: "open" });
    await decide("retry", { id });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "done", result: ["left", "right"] });
  });
});

describe("trying again, where the body did more before it gave up", () => {
  test("the failed Step runs again, and nothing that had ended does", async () => {
    const id = await a.start("tells");
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed", op: "asks" } });
    expect((await a.notes()).sort()).toEqual(["beside", "later", "told"]);
    // As closed as before: it fails and is Halted on the same, and what was told is told.
    await decide("retry", { id });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed", op: "asks" } });
    await a.call("note", { what: "open" });
    await decide("retry", { id });
    await a.settle();
    expect((await a.row(id)).state).toBe("done");
    expect((await a.notes()).sort()).toEqual(["after", "beside", "later", "open", "told"]);
  });
});

test("a Step of the way that was given up may still run as the failed one runs again", async () => {
  const id = await a.start("mutters");
  const workers: Promise<unknown>[] = [];
  // One of them is held by that Step, and others do the rest beside it.
  const until = async (isSo: () => Promise<boolean>) => {
    for (let i = 0; i < 200; i++) {
      if (await isSo()) return;
      workers.push(a.work());
      await Bun.sleep(20);
    }
    throw new Error("it never came to that");
  };
  await until(async () => (await a.row(id)).state === "halted");
  await a.call("note", { what: "open" });
  await decide("retry", { id });
  await until(async () => (await a.row(id)).state === "waiting");
  await a.call("note", { what: "hush" });
  await Promise.all(workers);
  await a.settle();
  expect(await a.row(id)).toMatchObject({ state: "waiting", halt: null });
  await a.call("send", { name: "mutters", id, event: "go" });
  await a.settle();
  expect((await a.row(id)).state).toBe("done");
  expect(await a.notes()).toEqual(["told", "open", "hush", "muttered"]);
});

describe("trying again, where something else is about to happen", () => {
  test("one that shares its function's turns stands in line for one, ahead of what was started after it", async () => {
    const [first, second, third] = [
      await a.start("turn", { asks: true }),
      await a.start("turn"),
      await a.start("turn"),
    ];
    await a.settle();
    // The turn it gave back is the second one's.
    expect(await a.states([first, second, third])).toEqual(["halted", "waiting", "waiting"]);
    await a.call("note", { what: "open" });
    await decide("retry", { id: first });
    await a.settle();
    expect(await a.row(first)).toMatchObject({ state: "waiting", beganAt: null });
    expect((await a.stepRows(first))[0]?.state).toBe("open");
    await a.call("send", { name: "turn", id: second, event: "go" });
    await a.settle();
    expect((await a.stepRows(first)).map(({ state }) => state)).toEqual(["done", "open"]);
    expect((await a.row(third)).beganAt).toBeNull();
  });

  test("two people at once, or one who retries as another cancels: it is decided once", async () => {
    const [id, other] = [await a.start("asks"), await a.start("asks")];
    await a.settle();
    await a.call("note", { what: "open" });
    const both = await Promise.all([decide("retry", { id }), decide("retry", { id })]);
    expect(both.map(({ count }) => count).sort()).toEqual([0, 1]);
    await Promise.all([decide("retry", { id: other }), decide("cancel", { id: other })]);
    await a.settle();
    expect((await a.row(id)).state).toBe("done");
    expect((await a.row(other)).state).toBe("cancelled");
  });

  test("a Step that tries another one again does so once, however often it runs itself", async () => {
    const id = await a.start("asks");
    await a.settle();
    const mends = await a.start("mends", id);
    await a.settle();
    expect(await a.notes()).toEqual(["asked"]);
    expect((await a.row(id)).state).toBe("halted");
    a.later(MINUTE);
    await a.settle();
    expect(await a.states([mends, id])).toEqual(["done", "halted"]);
    // Asked once as it started and once as it was tried again.
    expect((await a.stepRows(id))[0]?.tries).toHaveLength(2);
  });

  test("what was under way as its app was archived goes on from where it was, once somebody says so", async () => {
    const id = await a.start("tidy", { n: 1 });
    await a.settle();
    for (const act of ["archive", "restore"] as const) {
      const inbox = { db: a.f.db, pubsub: a.f.pubsub };
      await changeAppState(inbox, a.asking, act);
      await appChanged({ ...inbox, appExecutions: a.executions }, a.app, { state: true });
    }
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "restored" } });
    expect(await decide("retry", { name: "tidy", why: "restored" })).toEqual({ count: 1 });
    await a.settle();
    expect((await a.row(id)).state).toBe("waiting");
    await a.call("send", { name: "tidy", id, event: "go" });
    await a.settle();
    expect((await a.row(id)).state).toBe("done");
  });

  test("what would be Halted again at once is only cancelled", async () => {
    const id = await a.start("tidy", { n: 1 });
    await a.settle();
    a.later(APP_EXECUTION_MS + DAY);
    await a.executions.sweep();
    expect(await a.row(id)).toMatchObject({ halt: { why: "too_old" } });
    await expect(decide("retry", { id })).rejects.toMatchObject({ code: "workspace_app.only_cancel" });
    expect(await refused("retry", { name: "tidy", id })).toMatchObject({ code: "not_running", reason: "too_old" });
    await decide("cancel", { id });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect(await a.notes()).toEqual(["tidied 1", "tidied 1"]);
  });
});

describe("cancelling", () => {
  test("one that waits is over with its clean-up, which runs once as a Step, and takes nothing more", async () => {
    const id = await a.start("tidy", { n: 1 });
    await a.settle();
    expect(await decide("cancel", { id })).toEqual({ count: 1 });
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: null });
    expect(await refused("send", { name: "tidy", id, event: "go" })).toMatchObject({ code: "not_running" });
    expect(await decide("cancel", { id })).toEqual({ count: 0 });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect((await a.stepRows(id)).map(({ kind, state }) => [kind, state])).toEqual([
      ["wait", "left"],
      ["cleanup", "done"],
    ]);
    // The same write twice in one clean-up is two, as in any Step.
    expect(await a.notes()).toEqual(["tidied 1", "tidied 1"]);
  });

  test("a clean-up that fails for good is written down, and the execution is over all the same", async () => {
    const id = await a.start("tidy", { n: 1, odd: true });
    await a.settle();
    await a.call("cancel", { name: "tidy", id });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect((await a.stepRows(id)).at(-1)).toMatchObject({
      kind: "cleanup",
      state: "failed",
      error: { appCode: "odd" },
    });
  });

  test("a Step that runs is told, what it does then still counts, and no other Step starts", async () => {
    const id = await a.start("hears", { starts: true });
    const working = a.settle();
    await a.running(id);
    await a.call("cancel", { name: "hears", id });
    await working;
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect(await a.notes()).toEqual(["heard cancelled", "tidied"]);
    // What it would have started is refused, for it would be cancelled at once.
    expect(await children(id)).toEqual([]);
    expect((await a.stepRows(id))[0]).toMatchObject({
      state: "left",
      tries: [{ error: { code: expect.any(String) } }],
    });
  });

  test("a Step that doesn't listen is cut off after its grace, and then the clean-up runs", async () => {
    const id = await a.start("deaf");
    const working = a.settle();
    await a.running(id);
    const from = performance.now();
    await decide("cancel", { id });
    await working;
    expect(performance.now() - from).toBeGreaterThan(APP_STEP_STOP_MS);
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect(await a.notes()).toEqual(["tidied"]);
  }, 30_000);

  test("a server that ends with the Step it was stopping leaves the clean-up to the next one", async () => {
    const id = await a.start("asks");
    await a.executions.tick();
    const { workspaceAppExecutionWork: line } = schema;
    // The pass, and then a Step whose worker is gone.
    await drainOutbox(a.f.db, { [EXECUTION_JOB]: a.executions.run }, { now: a.now(), maxBatches: 1 });
    await a.f.db.update(line).set({ claim: crypto.randomUUID(), claimedAt: a.now() });
    await decide("cancel", { id });
    expect((await a.row(id)).endedAt).toBeNull();
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect(await a.notes()).toEqual([]);
  });

  test("it takes along what it started, but for what stands alone, and tells who waits for it", async () => {
    const id = await a.start("parent");
    await a.settle();
    const [tidy, alone, asks] = (await children(id)) as [string, string, string];
    const waiting = await a.start("waitsFor", tidy);
    await a.settle();
    expect(await a.states([tidy, alone, asks])).toEqual(["waiting", "waiting", "halted"]);
    expect(await decide("cancel", { id })).toEqual({ count: 3 });
    await a.settle();
    expect(await a.states([id, tidy, alone, asks])).toEqual(["cancelled", "cancelled", "waiting", "cancelled"]);
    expect((await a.row(waiting)).result).toEqual({ state: "cancelled" });
  });

  test("a parent that is cancelled as its children are being started leaves none that goes on", async () => {
    const id = await a.start("parent");
    const working = a.settle();
    await a.running(id).catch(() => {});
    await decide("cancel", { id });
    await working;
    await a.settle();
    const states = await a.states(await children(id));
    // Only the one that stands alone may be there and go on.
    expect(states.filter((state) => state !== "cancelled").length).toBeLessThanOrEqual(1);
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
  });

  test("its turn goes to the next in line once it is over", async () => {
    const [first, second] = [await a.start("turn"), await a.start("turn")];
    await a.settle();
    await decide("cancel", { id: first });
    await a.settle();
    expect((await a.row(second)).beganAt).not.toBeNull();
    // One that waits for its turn or its time never began.
    const later = await a.start("turn", {}, { at: new Date(a.now().getTime() + DAY).toISOString() });
    await decide("cancel", { id: later });
    a.later(2 * DAY);
    await a.settle();
    expect(await a.row(later)).toMatchObject({ state: "cancelled", beganAt: null });
  });

  test("a cancel as the last Step ends: it is done or cancelled, and nothing of it is left", async () => {
    const id = await a.start("asks");
    await a.call("note", { what: "open" });
    const working = a.settle();
    await a.running(id).catch(() => {});
    await Promise.all([decide("cancel", { id }), working]);
    await a.settle();
    const { state, endedAt } = await a.row(id);
    expect(["done", "cancelled"]).toContain(state);
    expect(endedAt).not.toBeNull();
    expect(await a.f.db.$count(schema.workspaceAppExecutionWork)).toBe(0);
    expect(await a.f.db.$count(schema.workspaceAppStepReceipts)).toBe(0);
  });

  test("while its app is Paused it is cancelled at once and cleaned up as the app goes on", async () => {
    const id = await a.start("tidy", { n: 1 });
    await a.settle();
    await a.f.db.update(schema.workspaceApps).set({ pausedAt: new Date() });
    await decide("cancel", { id });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "cancelled", endedAt: null });
    await a.f.db.update(schema.workspaceApps).set({ pausedAt: null });
    await a.settle();
    expect(await a.notes()).toEqual(["tidied 1", "tidied 1"]);
  });
});

test("a pause lets the Step that runs end, and nothing after it starts until the app goes on", async () => {
  const id = await a.start("slow");
  const working = a.settle();
  await a.running(id);
  await changeAppState({ db: a.f.db, pubsub: a.f.pubsub }, a.asking, "pause");
  await working;
  await a.settle();
  expect(await a.notes()).toEqual(["slow false"]);
  expect((await a.stepRows(id)).map(({ state }) => state)).toEqual(["done"]);
  await changeAppState({ db: a.f.db, pubsub: a.f.pubsub }, a.asking, "resume");
  await a.settle();
  expect((await a.row(id)).state).toBe("done");
  expect(await a.notes()).toEqual(["slow false", "after"]);
});

describe("who decides", () => {
  test("its owner and whoever manages the workspace's apps, each written down, and nobody else", async () => {
    const id = await a.start("tidy", { n: 1 });
    await a.settle();
    const stranger = { ...a.asking, userId: (await addMember(a.f.db, a.f.org.id, "member")).id };
    await expect(decideExecutions(a.executions.deps, stranger, { act: "cancel", which: { id } })).rejects.toMatchObject(
      {
        code: "workspace_app.not_found",
      },
    );
    await decide("cancel", { id });
    const [entry] = await a.f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "workspace_app.executions_cancelled"));
    expect(entry).toMatchObject({ actorId: a.f.owner.id, details: { function: "tidy", count: 1, execution: id } });
  });
});
