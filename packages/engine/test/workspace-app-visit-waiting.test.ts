/** Work of an app that waits for a computer that is off (ADR 0411 §12). */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { changeAppAccess, changeAppState, decideExecutions, EXECUTION_JOB, MachineDroppedError } from "../src/index";
import { executionsSandbox, MINUTE } from "./executions-app";
import { SHOP, type StandIn, standInComputer, visiting, visitsApp } from "./visits-app";

setDefaultTimeout(60_000);

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof visitsApp>>;
let computer: StandIn;
/** `plain` catches nothing: opens one, goes to its page, reads a line there. */
const files = visiting();
files["index.ts"] = files["index.ts"].replace(
  "export default app({",
  `export default app({
  plain: durable({ input: any }, (step, { name }: Any) => step.do("reads", { retries: { limit: 1, delay: 1 } }, async (ctx: Any) => {
    const visit = await ctx.needs.shop.open();
    await visit.goto("https://${SHOP}/orders/" + name);
    return visit.text("#total");
  })),`,
);
const open = async (options: Omit<Parameters<typeof visitsApp>[1] & object, "computer"> = {}) => {
  computer = standInComputer();
  app = await visitsApp(sandbox, { files, computer, ...options });
  return app;
};
afterEach(() => app?.close());
afterAll(() => sandbox.close());

/** The computer is switched off, or on again. */
async function turn(on: boolean) {
  computer.offline = !on;
  const its = { online: on, ...(on ? { lastSeenAt: new Date() } : {}) };
  await app.f.db.update(schema.machines).set(its).where(eq(schema.machines.id, app.machine.id));
}
const page = (name: string | number) => `https://${SHOP}/orders/${name}`;
const opens = (name: string | number = 1) => ({ steps: [{ do: [["open"], ["goto", page(name)]] }] });
/** Its Durable function `work` for each of so many clients, one after another. */
async function many(count: number) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(await app.start("work", opens(i)));
  return ids;
}
const visited = () => computer.commands.flatMap((one) => (one.verb === "goto" ? [one.url] : []));
const states = async (ids: string[]) => {
  const count: Record<string, number> = {};
  for (const state of await app.states(ids)) count[state] = (count[state] ?? 0) + 1;
  return count;
};

describe("a Step whose computer is off", () => {
  test("waits with no try counted, its code told of nothing, and is done once the computer is back", async () => {
    await open();
    await turn(false);
    const id = await app.start("work", opens());
    await app.settle();
    app.later(3 * 24 * 60 * MINUTE);
    await app.settle();
    expect(await app.stepRows(id)).toMatchObject([{ state: "open", tries: [] }]);
    await turn(true);
    await app.settle();
    const { state, result } = await app.row(id);
    expect({ state, result }).toEqual({ state: "done", result: [[null, null]] });
    expect((await app.stepRows(id))[0]?.tries).toHaveLength(1);
  });

  test("holds no place of the app's, and all are called back in order, a few at a time", async () => {
    await open();
    await turn(false);
    const waiting = await many(12);
    await app.settle();
    // More than the app's ten places are taken by none of them.
    expect(await app.visit()).toEqual([]);
    expect(await states(waiting)).toEqual({ running: 12 });
    await turn(true);
    app.later(MINUTE);
    const inLine = () =>
      app.f.db.$count(schema.outbox, and(eq(schema.outbox.kind, EXECUTION_JOB), eq(schema.outbox.status, "pending")));
    await app.executions.tick();
    await app.executions.tick();
    expect(await inLine()).toBe(4);
    await app.settle();
    expect(await states(waiting)).toEqual({ done: 12 });
    expect(visited().sort()).toEqual(waiting.map((_, i) => page(i)).sort());
    // Four run side by side, so nothing is there before all but the three beside it that were started earlier.
    const place = visited().map((url) => Number(url.split("/").at(-1)));
    expect(place.filter((started, at) => started > at + 3)).toEqual([]);
  });

  test("is tried again from its start where the computer goes away in the middle of it", async () => {
    await open();
    computer.does = async ({ verb }) => {
      if (verb === "goto" && visited().length === 0) await turn(false);
      return { value: "12" };
    };
    const id = await app.start("plain", { name: 1 });
    await app.settle();
    await app.tick();
    // Its first command was done there, and the second never got to it.
    expect(visited()).toEqual([page(1)]);
    expect(await app.stepRows(id)).toMatchObject([{ state: "open", tries: [] }]);
    await turn(true);
    app.later(MINUTE);
    await app.settle();
    expect(visited()).toEqual([page(1), page(1)]);
    expect(await app.row(id)).toMatchObject({ state: "done", result: "12" });
    await app.tick();
    expect(computer.open.size).toBe(0);
  });

  test("what may have been done there is a try that failed, and no wait", async () => {
    await open();
    computer.does = () => Promise.reject(new MachineDroppedError("studio", null));
    const id = await app.start("plain", { name: 1 });
    await app.settle();
    app.later(MINUTE);
    await app.settle();
    expect(await app.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed" } });
    expect((await app.stepRows(id))[0]?.tries).toHaveLength(2);
  });

  test("waits no more where its owner turned the switch off: that is named, tried again and Halts it", async () => {
    await open();
    await turn(false);
    const id = await app.start("plain", { name: 1 });
    await app.settle();
    const access = { folders: [], tools: { claude: false, codex: false, commands: false, apps: false } };
    await app.f.db.update(schema.machines).set({ access }).where(eq(schema.machines.id, app.machine.id));
    await turn(true);
    for (let i = 0; i < 3; i++) {
      app.later(MINUTE);
      await app.settle();
    }
    const error = { code: "no_browser", reason: "switched_off" };
    expect(await app.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed", error } });
    expect((await app.stepRows(id))[0]?.tries).toHaveLength(2);
  });

  test("goes on by itself where its browser is taken from the app", async () => {
    await open();
    await turn(false);
    const id = await app.start("work", opens());
    await app.settle();
    await changeAppAccess(app.deps, app.asking, { changes: [], browsersOut: ["shop"] });
    app.later(MINUTE);
    await app.settle();
    expect((await app.row(id)).result).toEqual([
      [{ code: "not_bound", what: "shop", retryable: false }, expect.anything()],
    ]);
  });

  test("of a paused app is called by nothing until that acts again", async () => {
    await open();
    await turn(false);
    const id = await app.start("work", opens());
    await app.settle();
    await changeAppState(app.deps, app.asking, "pause");
    await turn(true);
    app.later(MINUTE);
    await app.settle();
    expect(computer.asked).toBe(0);
    expect(await app.states([id])).toEqual(["running"]);
    await changeAppState(app.deps, app.asking, "resume");
    await app.settle();
    expect(await app.states([id])).toEqual(["done"]);
  });

  test("ends with its execution where that is cancelled", async () => {
    await open();
    await turn(false);
    const id = await app.start("work", opens());
    await app.settle();
    await decideExecutions(app.executions.deps, app.asking, { act: "cancel", which: { id } });
    await app.settle();
    expect(await app.row(id)).toMatchObject({ state: "cancelled", endedAt: expect.any(Date) });
    expect(await app.f.db.$count(schema.workspaceAppExecutionWork)).toBe(0);
  });
});
