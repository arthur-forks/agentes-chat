/** Work of an app that waits for a computer that is off (ADR 0411 §12). */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  APP_HALTED_JOB,
  appActivity,
  appChanged,
  appExecutionSteps,
  changeAppAccess,
  changeAppState,
  decideExecutions,
  drainOutbox,
  EXECUTION_JOB,
  MachineDroppedError,
  markNotificationDone,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { guideOf, SHOP, type StandIn, standInComputer, visiting, visitsApp } from "./visits-app";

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
    computer.does = () => Promise.reject(new MachineDroppedError("studio"));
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

describe("what the app's code reads of it", () => {
  const reads = (id: string) => app.call("peek", { name: "work", id });

  test("that its Step waits for a computer that is off, and since when, until it is done there", async () => {
    await open();
    const since = app.now().toISOString();
    await turn(false);
    const id = await app.start("work", opens());
    expect(await reads(id)).toMatchObject({ browser: null });
    await app.settle();
    const waits = { state: "running", step: "part 0", browser: { state: "offline", since } };
    expect(await reads(id)).toMatchObject(waits);
    app.later(MINUTE);
    expect(await reads(id)).toMatchObject(waits);
    // Back, and its turn hasn't come yet.
    await turn(true);
    expect(await reads(id)).toMatchObject({ browser: { state: "busy", since } });
    await app.settle();
    expect(await reads(id)).toMatchObject({ state: "done", browser: null });
  });

  test("that it waits for a free one, there", async () => {
    await open();
    computer.atOnce = 0;
    const id = await app.start("work", opens());
    const done = app.settle();
    while (computer.asked < 2) await Bun.sleep(5);
    expect(await reads(id)).toMatchObject({ browser: { state: "busy", since: expect.any(String) } });
    computer.atOnce = 1;
    await done;
    expect(await reads(id)).toMatchObject({ state: "done", browser: null });
  });
});

test("the Building guide's own example says whose statement waits, and since when", async () => {
  const [late] = await guideOf("const late");
  const index = `import { defineApp, durable, mutation, need, query, z } from "@agenteschat/app";
const read = durable({ input: z.object({ client: z.string() }) }, (step) =>
  step.do("read the statement", async (ctx) => { await (await ctx.needs.shop.open()).goto("https://${SHOP}/"); }));
${late}
export default defineApp({
  name: "Statements", description: "Reads each client's statement.", language: "en",
  needs: { shop: need.browser({ label: "Reads each client's statement", sites: ["${SHOP}"] }) },
  durable: { read },
  tools: {
    late,
    reads: mutation({ description: "Reads one", input: z.object({ client: z.string() }) }, async (ctx, { client }) =>
      (await ctx.durable.read.start({ client }, { title: client })).id),
  },
});
`;
  await open({ files: { "index.ts": index } });
  await turn(false);
  await app.call("reads", { client: "Ana" });
  const since = app.now().toISOString();
  await app.settle();
  expect(await app.call("late", {})).toEqual([{ client: "Ana", since }]);
  await turn(true);
  await app.settle();
  expect(await app.call("late", {})).toEqual([]);
});

describe("whoever looks after the app", () => {
  const HOUR = 60 * MINUTE;
  const inbox = () => ({ db: app.f.db, pubsub: app.f.pubsub, now: app.now });
  /** The minute of the workers, and the inboxes brought to what it found. */
  async function minute(ms = MINUTE) {
    app.later(ms);
    await app.executions.sweep();
    app.later(3000);
    await drainOutbox(
      app.f.db,
      {
        [APP_HALTED_JOB]: ({ payload }) => tellOfHaltedNow(inbox(), app.app, payload),
        [APP_CHANGED_JOB]: ({ payload }) => appChanged(inbox(), app.app, { state: payload.state === true }),
      },
      { now: app.now() },
    );
  }
  const { notifications } = schema;
  const told = () => app.f.db.select().from(notifications).where(isNull(notifications.doneAt));
  async function waiting(count = 3) {
    await open();
    await turn(false);
    const ids = await many(count);
    await app.settle();
    return ids;
  }

  test("is told once of all of it after an hour, again each day, and no more once the computer is back", async () => {
    await waiting(12);
    await minute(50 * MINUTE);
    expect(await told()).toEqual([]);
    await minute(10 * MINUTE);
    const [first, ...rest] = await told();
    expect(rest).toEqual([]);
    expect(first).toMatchObject({
      ...{ userId: app.f.owner.id, kind: "workspace_app_halted", waiting: true },
      source: { workspaceAppId: app.app.id, label: "Long work" },
      latest: { computer: "Studio", halted: 12 },
    });
    // Put away, it stays so for the day, whatever else comes to wait meanwhile.
    await markNotificationDone(inbox(), app.f.owner.id, app.app.orgId, first?.id as string, true);
    await many(1);
    await app.settle();
    await minute(20 * HOUR);
    expect(await told()).toEqual([]);
    await minute(4 * HOUR);
    expect(await told()).toMatchObject([{ readAt: null, latest: { halted: 13, reminder: true } }]);
    // Left where it is, it comes back on top the day after.
    await app.f.db.update(notifications).set({ readAt: app.now() });
    await minute(23 * HOUR);
    expect(await told()).toMatchObject([{ readAt: expect.any(Date) }]);
    await minute(2 * HOUR);
    expect(await told()).toMatchObject([{ readAt: null }]);
    await turn(true);
    await minute();
    expect(await told()).toEqual([]);
  });

  test("is told apart where several do: a count that changes brings nobody's back, and the day comes for all", async () => {
    const ids = await waiting();
    await app.f.db.update(schema.workspaceApps).set({ ownerUserId: null });
    await minute(HOUR + MINUTE);
    expect(await told()).toHaveLength(1);
    await addMember(app.f.db, app.f.org.id, "admin");
    const less = async () => {
      const which = { id: ids.pop() as string };
      await decideExecutions(app.executions.deps, app.asking, { act: "cancel", which });
      await minute(HOUR);
    };
    await less();
    expect(await told()).toHaveLength(2);
    await app.f.db.update(notifications).set({ readAt: app.now() });
    await less();
    const read = { readAt: expect.any(Date), latest: { halted: 1 } };
    expect(await told()).toMatchObject([read, read]);
    await minute(23 * HOUR);
    const again = { readAt: null, latest: { reminder: true } };
    expect(await told()).toMatchObject([again, again]);
  });

  test("reads it on the app, and on the Step, until the computer is back", async () => {
    const [id = ""] = await waiting(2);
    const { deps } = app.executions;
    const reads = async () => ({
      away: (await appActivity(deps, app.asking)).away,
      steps: (await appExecutionSteps(deps, app.asking, id, {})).steps.map(({ state, tries }) => [state, tries]),
    });
    const since = app.now();
    app.later(MINUTE);
    expect(await reads()).toEqual({ away: { computer: "Studio", count: 2, since }, steps: [["browser", 0]] });
    await turn(true);
    await app.settle();
    expect(await reads()).toEqual({ away: null, steps: [["done", 1]] });
  });

  test("hears no more of it once the app is paused, and again as it goes on", async () => {
    await waiting();
    await minute(HOUR + MINUTE);
    expect(await told()).toHaveLength(1);
    await changeAppState(app.deps, app.asking, "pause");
    await minute();
    expect(await told()).toEqual([]);
    await changeAppState(app.deps, app.asking, "resume");
    await minute();
    expect(await told()).toMatchObject([{ latest: { computer: "Studio", halted: 3 } }]);
  });

  test("hears no more of it once nothing waits any more", async () => {
    const ids = await waiting();
    await minute(HOUR + MINUTE);
    expect(await told()).toHaveLength(1);
    for (const id of ids) await decideExecutions(app.executions.deps, app.asking, { act: "cancel", which: { id } });
    await minute();
    expect(await told()).toEqual([]);
  });

  test("the workspace's own computer is woken for it", async () => {
    const asleep = { kind: "managed", online: false, standbyAt: new Date() } as const;
    await open({ on: asleep });
    computer.offline = true;
    await app.start("work", opens());
    await app.settle();
    await app.executions.sweep();
    const [row] = await app.f.db.select().from(schema.machines).where(eq(schema.machines.id, app.machine.id));
    expect(row?.wakeWantedAt).toBeInstanceOf(Date);
  });
});
