/** An app's activity as whoever looks after it reads it (ADR 0405 §10, §11, ADR 0406 §10). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { APP_EXECUTION_TEXT_CHARS } from "@agenteschat/adapters";
import { desc, eq, schema } from "@agenteschat/db";
import {
  type AppExecutionState,
  appActivity,
  appExecution,
  appExecutionStep,
  appExecutionSteps,
  appExecutions,
  changeAppState,
  decideExecutions,
  joinAppAudience,
} from "../src/index";
import { failureShown } from "../src/workspace-apps/activity/reader";
import { type ExecutionsApp, executionsApp, executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";

const INDEX = `${PRELUDE}
const once = { retries: { limit: 0 } };
const functions = {
  asks: durable({ input: any }, async (step, input) => {
    console.log("a line of the body's");
    const got = await step.do("gets", async (ctx) => {
      console.log("a line of the Step's");
      await note(ctx, "tried");
      return "got " + input.n;
    });
    await step.do(input.step ?? "sends", once, async (ctx) => {
      if (!(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed for " + input.n);
      return got;
    });
    return { got };
  }),
  calls: durable({ input: any }, (step) => step.do("calls", once, () => { throw new TypeError("fetch failed"); })),
  tries: durable({ input: any }, (step) => step.do("tries", { retries: { limit: 1, delay: "1 minute" } }, (ctx) => {
    if (ctx.step.attempt === 1) throw new Error("not yet");
  })),
  waits: durable({ input: any }, async (step) => {
    const [one] = await Promise.all([step.waitFor("go", { timeout: "1 day" }), step.sleep("rests", "2 days")]);
    return one;
  }),
  starts: durable({ input: any }, async (step) => {
    const child = await step.do("starts", (ctx) => ctx.durable.waits.start({}, { title: "The child" }));
    return step.waitFor(child);
  }),
  echoes: durable({ input: any }, async (step, input) => input),
};
export default app(functions);
`;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
let deps: Parameters<typeof appActivity>[0];
beforeEach(async () => {
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES });
  deps = { db: a.f.db, accounts: a.executions.deps.accounts };
});
afterEach(() => a.close());

const settled = async () => {
  await a.settle();
  await a.executions.settled();
};
const activity = (asking = a.asking) => appActivity(deps, asking);
const one = (id: string, asking = a.asking) => appExecution(deps, asking, id);
const stepsOf = async (id: string, more: { notDone?: boolean } = {}, asking = a.asking) =>
  (await appExecutionSteps(deps, asking, id, more)).steps;
/** The Step of the name, whole. */
const step = async (id: string, name: string, asking = a.asking) => {
  const found = (await stepsOf(id, {}, asking)).find((one) => one.name === name);
  return appExecutionStep(deps, asking, { execution: id, step: found?.id as string });
};
const list = (asked = {}, asking: { orgId: string; userId: string; app?: string } = a.asking) =>
  appExecutions(deps, asking, asked);
const titles = async (...asked: Parameters<typeof list>) => (await list(...asked)).executions.map(({ title }) => title);
/** Someone who manages the workspace's apps and isn't in this one's audience. */
const manager = async () => ({ ...a.asking, userId: (await addMember(a.f.db, a.f.org.id, "admin")).id });

describe("the Activity tab", () => {
  test("counts executions by state, says what needs a person first, and lists the newest", async () => {
    await a.start("waits", {}, { title: "Waits" });
    await a.start("asks", { n: 1 }, { title: "First" });
    a.later(MINUTE);
    await a.start("asks", { n: 2 });
    await a.start("asks", { n: 3, step: "tells" }, { title: "Third" });
    await a.start("echoes", 7);
    await settled();

    const { counts, needs, newest, readsAll } = await activity();
    expect(readsAll).toBeTrue();
    expect(counts).toEqual({ running: 0, sleeping: 0, waiting: 1, halted: 3, done: 1, cancelled: 0 });
    // Two on one Step are one row, which goes to both. The one on another Step goes to it.
    expect(needs).toMatchObject({
      count: 2,
      rows: [
        { kind: "executions", function: "asks", why: "step_failed", step: "sends", count: 2, only: null },
        { kind: "executions", step: "tells", count: 1, only: newest[1]?.id },
      ],
    });
    expect(newest.map(({ function: name, title, state }) => [name, title, state])).toEqual([
      ["echoes", null, "done"],
      ["asks", "Third", "halted"],
      ["asks", null, "halted"],
      ["asks", "First", "halted"],
      ["waits", "Waits", "waiting"],
    ]);
    // The row of both opens the list of them.
    const on = { name: "asks", why: "step_failed", op: "sends" } as const;
    expect(await titles({ on })).toEqual([null, "First"]);

    await decideExecutions(a.executions.deps, a.asking, { act: "cancel", which: on });
    expect((await activity()).needs).toMatchObject({ count: 1, rows: [{ step: "tells" }] });
  });

  test("of an Archived app nothing needs anybody, and nothing can be decided", async () => {
    const id = await a.start("asks", { n: 1 });
    await settled();
    await changeAppState(a.deps, a.asking, "archive");
    expect((await activity()).needs).toEqual({ rows: [], count: 0 });
    expect((await one(id)).acts).toEqual({ cancel: false, retry: { same: null, current: null, before: null } });
  });
});

describe("an execution", () => {
  test("says what started it, how it stands and what may be decided, and its Steps in order", async () => {
    const id = await a.start("asks", { n: 1 }, { title: "First", link: "/orders/1" });
    await settled();
    const page = await one(id);
    expect(page).toMatchObject({
      ...{ id, function: "asks", title: "First", link: "/orders/1", state: "halted", version: 1, detailed: true },
      startedBy: { via: "page", person: a.f.owner.name, agent: null, webhook: null, execution: null },
      input: { text: '{"n":1}', cut: false },
      result: null,
      halted: {
        ...{ why: "step_failed", step: "sends" },
        failure: { cause: "refused", error: { code: "app_error", message: "It is closed for 1" } },
      },
      log: { lines: [{ level: "info", text: "a line of the body's" }], cut: false },
      steps: { count: 2, notDone: 1 },
      acts: { cancel: true, retry: { same: 1, current: null, before: null } },
    });
    const all = await stepsOf(id);
    expect(all.map(({ name, state }) => [name, state])).toEqual([
      ["gets", "done"],
      ["sends", "failed"],
    ]);
    expect(page.halted?.stepId).toBe(all[1]?.id as string);
    expect((await stepsOf(id, { notDone: true })).map(({ name }) => name)).toEqual(["sends"]);
  });

  test("offers the live Version, and the one it was on, once there is another", async () => {
    const id = await a.start("asks", { n: 1 });
    await settled();
    await a.submit({ "index.ts": `${INDEX}\n// Mended.`, ...TABLES }, 1);
    expect((await one(id)).acts.retry).toEqual({ same: 1, current: 2, before: null });
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id }, on: "current" });
    await settled();
    expect(await one(id)).toMatchObject({ version: 2, acts: { retry: { same: 2, current: null, before: 1 } } });
  });

  test("names what started it and what it waits for", async () => {
    const id = await a.start("starts", {}, { title: "The parent" });
    await settled();
    const wait = (await stepsOf(id)).at(-1);
    expect(wait).toMatchObject({ kind: "wait", name: null, state: "waiting" });
    const { waitsFor } = await appExecutionStep(deps, a.asking, { execution: id, step: wait?.id as string });
    expect(waitsFor).toMatchObject({ function: "waits", title: "The child" });
    const child = await one(waitsFor?.id as string);
    expect(child.startedBy).toMatchObject({
      via: "execution",
      execution: { id, function: "starts", title: "The parent" },
    });
    expect((await stepsOf(child.id)).map(({ name, state, dueAt }) => [name, state, dueAt !== null])).toEqual([
      ["go", "waiting", true],
      ["rests", "sleeping", true],
    ]);
  });

  test("an input too long for a screen is cut, and says so", async () => {
    const id = await a.start("echoes", 1);
    await settled();
    const long = JSON.stringify("x".repeat(200_000));
    await a.f.db.update(schema.workspaceAppExecutions).set({ input: long, result: long });
    const { input, result } = await one(id);
    expect([input?.cut, input?.text.length]).toEqual([true, APP_EXECUTION_TEXT_CHARS]);
    expect(result).toMatchObject({ cut: true });
  });

  test("of one whose detail is gone the bare row is left, and says so", async () => {
    const id = await a.start("asks", { n: 1 }, { title: "First" });
    await settled();
    await decideExecutions(a.executions.deps, a.asking, { act: "cancel", which: { id } });
    a.later(31 * 24 * 60 * MINUTE);
    await a.executions.forget();
    expect(await one(id)).toMatchObject({
      ...{ title: "First", state: "cancelled", detailed: false, input: null, log: null, halted: null },
      ...{ steps: { count: 0, notDone: 0 }, acts: { cancel: false } },
    });
  });
});

describe("a Step", () => {
  test("has its tries, what each logged, changed and failed with, and how it stands between two", async () => {
    const id = await a.start("tries");
    await settled();
    expect(await step(id, "tries")).toMatchObject({
      ...{ state: "again", tries: 1, options: { retries: { limit: 1, delayMs: MINUTE } } },
      dueAt: expect.any(Date),
      calls: [{ counted: true, failure: { cause: "threw" }, log: { lines: [{ level: "error" }] } }],
    });
    a.later(2 * MINUTE);
    await settled();
    const over = await step(id, "tries");
    expect(over).toMatchObject({ state: "done", tries: 2, failure: null });
    expect(over.calls.map(({ failure }) => failure?.cause ?? null)).toEqual([null, "threw"]);
    // It took two, so it is not plainly done.
    expect(await stepsOf(id, { notDone: true })).toHaveLength(1);
  });

  test("has what it answered, the lines it logged, the rows it changed and its outside calls", async () => {
    const id = await a.start("asks", { n: 1 });
    await settled();
    const [gets] = await a.stepRows(id);
    await a.f.db.insert(schema.workspaceAppOutsideCalls).values({
      ...{ orgId: a.app.orgId, appId: a.app.id, stepId: gets?.id, host: "api.example.com", method: "GET" },
      ...{ status: 200, sentBytes: 0, receivedBytes: 10, ms: 12 },
    });
    expect(await step(id, "gets")).toMatchObject({
      result: { text: '"got 1"', cut: false },
      calls: [{ changes: { notes: 1 }, log: { lines: [{ text: "a line of the Step's" }] } }],
      outside: { more: false, calls: [{ host: "api.example.com", method: "GET", status: 200, ms: 12 }] },
    });
  });

  test("one that failed as an outside service didn't answer says that", async () => {
    const id = await a.start("calls");
    await settled();
    expect((await step(id, "calls")).failure?.cause).toBe("outside_call");
  });

  test("one that a page or its browser failed doesn't say that agentes.chat did", () => {
    const cause = (code: string) => failureShown({ code } as never, false).cause;
    expect(
      ["navigation_stalled", "element_not_found", "no_browser", "insecure_address", "visit_expired"].map(cause),
    ).toEqual(["outside_call", "outside_call", "outside_call", "not_allowed", "ended"]);
  });

  test("another execution's Step isn't this one's", async () => {
    const [id, other] = [await a.start("asks", { n: 1 }), await a.start("asks", { n: 2 })];
    await settled();
    const [theirs] = await stepsOf(other);
    expect(appExecutionStep(deps, a.asking, { execution: id, step: theirs?.id as string })).rejects.toMatchObject({
      code: "workspace_app.no_step",
    });
  });
});

describe("those that Halted together", () => {
  const on = { name: "asks", why: "step_failed", op: "sends" } as const;
  const together = async () => (await list({ on })).together;

  test("are all counted however many are listed, and offered what can be decided on them", async () => {
    await a.start("asks", { n: 1 });
    await settled();
    const [halted] = await a.f.db.select().from(schema.workspaceAppExecutions);
    const { id: _, ...like } = halted as NonNullable<typeof halted>;
    await a.f.db.insert(schema.workspaceAppExecutions).values(Array.from({ length: 60 }, () => like));
    expect((await list({ on })).executions).toHaveLength(50);
    expect(await together()).toEqual({ count: 61, cancel: true, retry: { same: true, current: null } });
    await a.submit({ "index.ts": `${INDEX}\n// Mended.`, ...TABLES }, 1);
    expect(await together()).toEqual({ count: 61, cancel: true, retry: { same: true, current: 2 } });
    // A Version that has no such function can't take them on.
    await a.submit({ "index.ts": INDEX.replace("  asks: durable(", "  asked: durable("), ...TABLES }, 2);
    expect((await together())?.retry).toEqual({ same: true, current: null });
    await changeAppState(a.deps, a.asking, "archive");
    expect(await together()).toMatchObject({ cancel: false, retry: { same: false, current: null } });
  });
});

describe("the list", () => {
  test("goes page by page, by state and by a part of the title", async () => {
    const [version] = await a.f.db.select().from(schema.workspaceAppVersions);
    const inputs = Array.from({ length: 60 }, (_, i) => ({ input: i, title: `Order 100%_${i}` }));
    await a.f.db.insert(schema.workspaceAppExecutions).values(
      inputs.map(({ title }, i) => ({
        ...{ orgId: a.app.orgId, appId: a.app.id, name: "echoes", title, input: "1", startedBy: { via: "page" } },
        versionId: version?.id as string,
        state: (i % 2 ? "done" : "cancelled") as AppExecutionState,
        endedAt: new Date(),
      })),
    );
    const first = await list();
    expect(first.executions).toHaveLength(50);
    const second = await list({ before: first.next ?? undefined });
    expect([second.executions.length, second.next]).toEqual([10, null]);
    expect(new Set([...first.executions, ...second.executions].map(({ id }) => id)).size).toBe(60);
    expect((await list({ state: "done" })).executions).toHaveLength(30);
    expect(await titles({ title: "order 100%_5" })).toHaveLength(11);
    // What a pattern would read as any letter is that letter.
    expect(await titles({ title: "100__5" })).toEqual([]);
  });

  test("of every app is for whoever manages the workspace's apps, with the app each is of", async () => {
    await a.start("echoes", 1, { title: "One" });
    await settled();
    const { app: _, ...workspace } = a.asking;
    expect((await list({}, workspace)).executions).toMatchObject([
      { title: "One", app: { handle: "long-work", name: "Long work" } },
    ]);
    const member = { ...workspace, userId: (await addMember(a.f.db, a.f.org.id, "member")).id };
    expect(list({}, member)).rejects.toMatchObject({ code: "workspace_app.not_manager" });
  });
});

describe("who reads what", () => {
  /** All of the app's own words in this file's executions. */
  const WORDS = /First|got 1|closed|a line of|\/orders|\\"n|It is/;

  test("whoever manages the apps and is outside the audience reads the facts, and decides all the same", async () => {
    const id = await a.start("asks", { n: 1 }, { title: "First", link: "/orders/1" });
    await settled();
    const outside = await manager();
    const { app: _, ...workspace } = outside;
    const read = {
      activity: await activity(outside),
      page: await one(id, outside),
      steps: await stepsOf(id, {}, outside),
      gets: await step(id, "gets", outside),
      sends: await step(id, "sends", outside),
      list: await list({}, outside),
      all: await list({}, workspace),
    };
    expect(JSON.stringify(read)).not.toMatch(WORDS);
    expect([read.activity, read.page, read.gets, read.list].map(({ readsAll }) => readsAll)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    // The facts are there: names, states, times, counts, and the platform's own word for why.
    expect(read.page).toMatchObject({
      ...{ function: "asks", state: "halted", detailed: true, steps: { count: 2 } },
      halted: { why: "step_failed", step: "sends", failure: { cause: "refused", error: null } },
      acts: { cancel: true, retry: { same: 1 } },
    });
    expect(read.gets.calls).toMatchObject([{ log: null, changes: { notes: 1 }, ended: expect.any(String) }]);
    // A title they may not read isn't found by its words either.
    expect(await titles({ title: "First" }, outside)).toEqual([]);
    expect(await titles({ title: "First" }, workspace)).toEqual([]);
    expect(await decideExecutions(a.executions.deps, outside, { act: "cancel", which: { id } })).toEqual({ count: 1 });
  });

  test("adding themselves to the audience, which is written down, lets them read it all", async () => {
    const id = await a.start("asks", { n: 1 }, { title: "First" });
    await settled();
    const outside = await manager();
    await joinAppAudience(a.deps, outside);
    expect(await one(id, outside)).toMatchObject({ readsAll: true, title: "First", input: { text: '{"n":1}' } });
    // Once is enough.
    await joinAppAudience(a.deps, outside);
    const audit = await a.f.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "workspace_app.reach_approved"))
      .orderBy(desc(schema.auditLog.createdAt));
    expect(audit.filter(({ actorId }) => actorId === outside.userId)).toHaveLength(1);
  });

  test("who only edits the app, or uses it, reads none of it, and can't let themselves in", async () => {
    const id = await a.start("asks", { n: 1 });
    await settled();
    const member = { ...a.asking, userId: (await addMember(a.f.db, a.f.org.id, "member")).id };
    await a.f.db.insert(schema.workspaceAppAudience).values({
      orgId: a.app.orgId,
      appId: a.app.id,
      userId: member.userId,
      level: "edit",
      approvedByUserId: a.f.owner.id,
    });
    const none = { code: "workspace_app.not_found" };
    expect(activity(member)).rejects.toMatchObject(none);
    expect(one(id, member)).rejects.toMatchObject(none);
    expect(list({}, member)).rejects.toMatchObject(none);
    expect(joinAppAudience(a.deps, member)).rejects.toMatchObject(none);
    // Its owner looks after it, and needs no letting in.
    expect(joinAppAudience(a.deps, a.asking)).resolves.toBeUndefined();
  });
});
