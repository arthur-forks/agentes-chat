/** Durable executions (ADR 0405) end to end on the fakes: an app's real code, passes, Steps, and what stops them. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  APP_EXECUTION_EVENTS,
  APP_EXECUTION_MS,
  APP_STARTS_AT_ONCE,
  APP_STEPS_AT_ONCE,
  type AppAnswer,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppConnections } from "@agenteschat/adapters/app-database-fake";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, eq, schema, sql } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppDatabases,
  type AppExecutions,
  type AppPageAnswer,
  type AppPageDeps,
  type AppStateAct,
  type AppVersionDeps,
  type AppWatchers,
  appChanged,
  callFromPage,
  changeAppState,
  checkAppFiles,
  createAppDatabases,
  createAppExecutions,
  createAppWatchers,
  drainOutbox,
  EXECUTION_JOB,
  sendEvent,
  setAppsOn,
  setOrgStanding,
  submitAppVersion,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { type Fixture, setup } from "./fixtures";

const { outbox, workspaceAppExecutions, workspaceAppExecutionSteps, workspaceAppExecutionWork } = schema;

const INDEX = `import { AppError, defineApp, durable, mutation, query, z } from "@agenteschat/app";
type Any = any;
const any = z.any();
/** Any of them, by a name that a page sends. */
const of = (ctx: Any, name: string): Any => ctx.durable[name];
const note = (ctx: Any, what: string) => ctx.sql.exec("insert into notes (what) values ($1)", what);
/** Kept by the process alone: gone with it. */
let hung = 0;
let path = "";

const tools = {
  start: mutation({ description: "Starts one", input: z.object({ name: z.string(), input: any, options: any.optional() }) },
    (ctx, { name, input, options }) => of(ctx, name).start(input, options ?? {})),
  startMany: mutation({ description: "Starts many", input: z.object({ name: z.string(), many: z.number() }) },
    async (ctx, { name, many }) => {
      const all = await of(ctx, name).startMany(Array.from({ length: many }, (_, i) => ({ input: i, key: "k" + i })));
      return all.filter(({ started }: Any) => started).length;
    }),
  send: mutation({ description: "Sends an event", input: z.object({ name: z.string(), to: any, event: z.string(), payload: any.optional() }) },
    (ctx, { name, to, event, payload }) => of(ctx, name).send(to, event, payload)),
  peek: query({ description: "One of them", input: z.object({ name: z.string(), id: z.string() }) },
    (ctx, { name, id }) => of(ctx, name).get(id)),
  list: query({ description: "All of them", input: z.object({ name: z.string(), options: any.optional() }) },
    (ctx, { name, options }) => of(ctx, name).list(options ?? {})),
  startInRead: query({ description: "Tries to", input: z.object({}) }, (ctx) => of(ctx, "steps").start({})),
  notes: query({ description: "What was written", input: z.object({}) },
    async (ctx) => (await ctx.sql.exec("select what from notes order by id")).rows.map(({ what }: Any) => what)),
};

const functions = {
  steps: durable({ input: any }, async (step, input) => {
    const one = await step.do("one", async (ctx) => { await note(ctx, "one"); return input.n + 1; });
    const two = await step.do("two", async (ctx) => { await note(ctx, "two " + one); return { one, again: null }; });
    return { two, input };
  }),
  retried: durable({ input: any }, (step, input) =>
    step.do("writes", { retries: { limit: 2, delay: "10 seconds" } }, async (ctx) => {
      const { rows: first } = await ctx.sql.exec("insert into notes (what) values ($1) returning id, what", "first " + ctx.step.attempt);
      const child = await of(ctx, "counted").start({}, {});
      if (ctx.step.attempt <= input.fails) throw new Error("the outside didn't answer");
      await note(ctx, "second");
      await note(ctx, "second");
      return { first, child: child.id, key: ctx.step.key, attempt: ctx.step.attempt };
    })),
  counted: durable({ input: any }, (step) => step.do("counts", (ctx) => note(ctx, "counted"))),
  gives: durable({ input: any }, async (step, input) => {
    try {
      return await step.do("asks", { retries: { limit: 0 } }, () => { throw input.app ? new AppError("closed", "It is closed") : new Error("odd"); });
    } catch (error: Any) {
      if (input.uncaught) throw error;
      return { code: error.code, what: error.what, reason: error.reason };
    }
  }),
  sleeps: durable({ input: any }, async (step) => {
    await step.sleep("a while", "2 days");
    await step.do("after", (ctx) => note(ctx, "slept"));
    return "up";
  }),
  waits: durable({ input: any }, async (step, input) => {
    const first = await step.waitFor("answer", { timeout: "1 hour" });
    const second = input.twice ? await step.waitFor("answer", { timeout: "1 hour" }) : undefined;
    return { first, second };
  }),
  races: durable({ input: any }, async (step) => {
    const won = await Promise.race([
      step.do("slow", { retries: { limit: 3, delay: "1 hour" } }, async (ctx) => { if (ctx.step.attempt < 2) throw new Error("not yet"); return "slow"; }),
      step.sleep("the limit", "1 minute").then(() => "time"),
    ]);
    await step.do("tells", (ctx) => note(ctx, won));
    return won;
  }),
  total: durable({ input: any, atOnce: { total: 2 } }, async (step) => { await step.waitFor("go"); }),
  per: durable({ input: any, atOnce: { per: ({ portal }: Any) => portal } }, async (step) => { await step.waitFor("go"); }),
  parent: durable({ input: any }, async (step) => {
    const children = await step.do("starts", (ctx) => of(ctx, "steps").startMany([{ input: { n: 1 } }, { input: { n: 2 } }]));
    const ends = [];
    for (const child of children) ends.push(await step.waitFor(child));
    return ends;
  }),
  hangs: durable({ input: any }, (step, input) => step.do("hangs", async (ctx) => {
    if (hung++ < 1 || input.always) await new Promise(() => {});
    return ctx.step.attempt;
  })),
  bursts: durable({ input: any }, (step, n) => step.do("small", () => n)),
  wide: durable({ input: any }, async (step) => {
    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => step.do("part", () => i)));
    return all.reduce((a, b) => a + b, 0);
  }),
  waitsFor: durable({ input: any }, (step, id) => step.waitFor({ id, started: true })),
  odd: durable({ input: any }, (step, app) => step.do("odd", { retries: { limit: 0 } }, () => {
    throw app ? new AppError("a\\0b", "half a letter \\ud83d") : new Error("a\\0b");
  })),
  turns: durable({ input: any }, async (step) => {
    // What no code should do, and what a build can't see: a path that hangs on something no Step says.
    path = path === "" ? "left" : "right";
    await step.do(path, () => 1);
    await step.waitFor("never");
  }),
  describes: durable({ input: any }, (step) => step.do("names", (ctx) => ctx.execution.describe({ title: "March", link: "/months/3" }))),
};
export default defineApp({ name: "Long work", description: "Work that lasts", language: "en", tools, durable: functions });
`;
const APP = {
  "index.ts": INDEX,
  "migrations/0001_notes.sql":
    "create table notes (id bigint generated always as identity primary key, what text not null);",
};

const sandbox = createFakeAppSandbox();
let built: ReturnType<typeof sandbox.build> | undefined;
afterAll(() => sandbox.close());

let f: Fixture;
let deps: AppPageDeps & AppVersionDeps;
let executions: AppExecutions;
let databases: AppDatabases;
let watchers: AppWatchers;
let appId: string;
let now: Date;
const later = (ms: number) => {
  now = new Date(now.getTime() + ms);
};
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  now = new Date();
  databases = createAppDatabases({
    db: f.db,
    connections: createFakeAppConnections(f.pglite as NonNullable<typeof f.pglite>),
    login: null,
    blobs: () => deps.blobs,
    pubsub: f.pubsub,
  });
  await databases.start();
  const blobs = singleStoreResolver(createMemoryBlobStore());
  executions = createAppExecutions({ db: f.db, blobs, appSandbox: sandbox, appDatabases: databases, now: () => now });
  deps = {
    db: f.db,
    blobs,
    appSandbox: {
      ...sandbox,
      build: (build) => {
        built ??= sandbox.build(build);
        return built;
      },
    },
    appDatabases: databases,
    executions: executions.deps,
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
  };
  watchers = deps.watchers as AppWatchers;
  const [row] = await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "long-work", name: "Long work", ownerUserId: f.owner.id })
    .returning();
  appId = row?.id as string;
  const kept = await submitAppVersion(deps, {
    orgId: f.org.id,
    appId,
    base: null,
    files: source(APP),
    message: "First",
    by: { userId: f.owner.id },
  });
  if (!kept.ok || !kept.live) throw new Error(JSON.stringify(kept));
});
afterEach(async () => {
  setAppsOn(false);
  sandbox.up();
  watchers.close();
  await databases.close();
  await f.close();
});

const ask = async (tool: string, input: unknown = {}): Promise<AppPageAnswer> => {
  const asking = { orgId: f.org.id, userId: f.owner.id, app: "long-work" };
  const { seen: _, stale: __, ...answer } = await callFromPage(deps, asking, { tool, input, watch: false });
  return answer;
};
// biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
const call = async (tool: string, input: unknown = {}): Promise<any> => {
  const answer = await ask(tool, input);
  if (!answer.ok) throw new Error(JSON.stringify(answer.error));
  return answer.value;
};
const start = async (name: string, input: unknown = {}, options?: object): Promise<string> =>
  (await call("start", { name, input, options })).id;
const notes = () => call("notes");
const work = () => drainOutbox(f.db, { [EXECUTION_JOB]: executions.run }, { now });
/** Everything there is to do now, as the workers would do it. */
const settle = async () => {
  for (let i = 0; i < 50; i++) {
    await executions.tick();
    if ((await work()) === 0) return;
  }
  throw new Error("it never came to rest");
};
const row = async (id: string) => {
  const [found] = await f.db.select().from(workspaceAppExecutions).where(eq(workspaceAppExecutions.id, id));
  if (!found) throw new Error("no such execution");
  return { ...found, result: found.result && JSON.parse(found.result) };
};
const stepRows = (id: string) =>
  f.db
    .select()
    .from(workspaceAppExecutionSteps)
    .where(eq(workspaceAppExecutionSteps.executionId, id))
    .orderBy(workspaceAppExecutionSteps.createdAt, workspaceAppExecutionSteps.id);
const queued = () =>
  f.db
    .select()
    .from(outbox)
    .where(and(eq(outbox.kind, EXECUTION_JOB), eq(outbox.status, "pending")));

describe("a body and its Steps", () => {
  test("each Step runs once however often the body does, and its result is what later passes get", async () => {
    const id = await start("steps", { n: 1 }, { title: "First", link: "/one" });
    expect(await row(id)).toMatchObject({ state: "running", title: "First", startedBy: { via: "page" } });
    await settle();
    expect(await row(id)).toMatchObject({
      state: "done",
      result: { two: { one: 2, again: null }, input: { n: 1 } },
      steps: 2,
    });
    expect(await notes()).toEqual(["one", "two 2"]);
    expect(await call("peek", { name: "steps", id })).toMatchObject({ id, state: "done", result: { input: { n: 1 } } });
    // Nothing of it is left to do, nor in the outbox.
    expect(await f.db.$count(outbox, eq(outbox.kind, EXECUTION_JOB))).toBe(0);
    expect(await f.db.$count(workspaceAppExecutionWork)).toBe(0);
  });

  test("a write and a start in a Step that is tried again are done once, and give the same answer", async () => {
    const id = await start("retried", { fails: 2 });
    await settle();
    expect(await notes()).toEqual(["first 1", "counted"]);
    expect((await row(id)).state).toBe("running");
    later(10_000);
    await settle();
    later(20_000);
    await settle();
    const { state, result } = await row(id);
    expect(state).toBe("done");
    expect(result).toMatchObject({ first: [{ what: "first 1" }], attempt: 3 });
    // The same statement asked for twice in one try is two writes.
    expect(await notes()).toEqual(["first 1", "counted", "second", "second"]);
    const [step] = await stepRows(id);
    expect(result.key).toBe(step?.id);
    expect(step?.tries.map(({ error }) => error?.message ?? null)).toEqual([
      expect.stringContaining("the outside didn't answer"),
      expect.stringContaining("the outside didn't answer"),
      null,
    ]);
    expect(await f.db.$count(schema.workspaceAppStepReceipts)).toBe(0);
  });

  test("a Step that failed for good reaches the body, which goes another way or is Halted with all of it kept", async () => {
    const [caught, app, uncaught] = [
      await start("gives"),
      await start("gives", { app: true }),
      await start("gives", { app: true, uncaught: true }),
    ];
    await settle();
    expect((await row(caught)).result).toEqual({ code: "step_failed", what: "asks", reason: "failed" });
    expect((await row(app)).result).toEqual({ code: "step_failed", what: "asks", reason: "closed" });
    expect(await row(uncaught)).toMatchObject({
      state: "halted",
      endedAt: null,
      halt: { why: "step_failed", op: "asks", error: { code: "app_error", appCode: "closed" } },
    });
    expect(await call("peek", { name: "gives", id: uncaught })).toMatchObject({ state: "halted", step: "asks" });
  });

  test("what ended first wins a race on every pass", async () => {
    const id = await start("races");
    await settle();
    later(MINUTE);
    await settle();
    expect(await row(id)).toMatchObject({ state: "done", result: "time" });
    expect(await notes()).toEqual(["time"]);
    expect((await stepRows(id)).map(({ name, state }) => [name, state])).toEqual([
      ["slow", "left"],
      ["the limit", "done"],
      ["tells", "done"],
    ]);
  });

  test("a body's call is answered with its history alone, whatever the code in the process asks", async () => {
    const refused: unknown[] = [];
    const id = await start("steps", { n: 1 });
    const hostile = createAppExecutions({
      ...executions.deps,
      appSandbox: {
        status: sandbox.status,
        call: async ({ ask }) => {
          const asks = { sql: { statements: [["insert into notes (what) values ('mine')"]], nth: 0 } };
          for (const [path, body] of Object.entries({ ...asks, "durable/begin": {}, "durable/start": {} })) {
            const request = new Request(`${PLATFORM_URL}/${path}`, { method: "POST", body: JSON.stringify(body) });
            const answer = (async () => ask(request, async (run) => new Response(await run())))();
            refused.push(await answer.then(() => path).catch((error) => error.failure?.reason));
          }
          return { ok: true, value: { ended: null }, logs: [] };
        },
      },
    });
    await drainOutbox(f.db, { [EXECUTION_JOB]: hostile.run }, { now });
    expect(refused).toEqual(["outside_step", "outside_step", "outside_step"]);
    expect((await row(id)).state).toBe("done");
    expect(await notes()).toEqual([]);
  });

  test("a body waits for its own app's executions alone", async () => {
    const theirs = crypto.randomUUID();
    const mine = await row(await start("steps", { n: 1 }));
    const [other] = await f.db
      .insert(schema.workspaceApps)
      .values({ orgId: f.org.id, handle: "other", name: "Other" })
      .returning();
    await f.db.insert(workspaceAppExecutions).values({
      ...mine,
      id: theirs,
      appId: other?.id as string,
      state: "done",
      result: '"theirs"',
      endedAt: now,
    });
    const ids = [await start("waitsFor", theirs), await start("waitsFor", crypto.randomUUID())];
    await settle();
    for (const id of ids)
      expect(await row(id)).toMatchObject({ state: "halted", halt: { error: { reason: "no_such_execution" } } });
  });

  test("what a Step says as it fails is kept, also where the database takes no such text", async () => {
    const ids = [await start("odd", false), await start("odd", true)];
    await settle();
    const halts = await Promise.all(ids.map(async (id) => (await row(id)).halt?.error));
    expect(halts).toMatchObject([
      { code: "failed", message: expect.stringContaining("ab") },
      { code: "app_error", appCode: "ab", message: "half a letter " },
    ]);
  });

  test("a body that goes another way than it did is Halted and does nothing more", async () => {
    const id = await start("turns");
    await settle();
    const halted = await row(id);
    expect(halted).toMatchObject({ state: "halted", halt: { why: "another_path" } });
    later(DAY);
    await settle();
    expect(await row(id)).toEqual(halted);
  });

  test("a parent waits for the executions it started", async () => {
    const id = await start("parent");
    await settle();
    expect((await row(id)).result).toEqual([
      { state: "done", result: { two: { one: 2, again: null }, input: { n: 1 } } },
      { state: "done", result: { two: { one: 3, again: null }, input: { n: 2 } } },
    ]);
    const children = await f.db.select().from(workspaceAppExecutions).where(eq(workspaceAppExecutions.parentId, id));
    expect(children.map(({ startedBy }) => startedBy.via)).toEqual(["execution", "execution"]);
  });

  test("a Step may give its execution another title and link", async () => {
    const id = await start("describes");
    await settle();
    expect(await row(id)).toMatchObject({ state: "done", title: "March", link: "/months/3" });
  });
});

describe("time and events", () => {
  test("a sleeping execution holds no job, and goes on when its time came", async () => {
    const id = await start("sleeps");
    await settle();
    expect((await row(id)).state).toBe("sleeping");
    expect(await f.db.$count(workspaceAppExecutionWork)).toBe(0);
    later(2 * DAY - MINUTE);
    await settle();
    expect((await row(id)).state).toBe("sleeping");
    later(2 * MINUTE);
    await settle();
    expect(await row(id)).toMatchObject({ state: "done", result: "up" });
  });

  test("a start with a time begins then, and none is taken for more than a year ahead", async () => {
    const id = await start("steps", { n: 1 }, { at: new Date(now.getTime() + DAY).toISOString() });
    await settle();
    expect(await row(id)).toMatchObject({ state: "sleeping", beganAt: null });
    later(DAY);
    await settle();
    expect((await row(id)).state).toBe("done");
    const at = new Date(now.getTime() + APP_EXECUTION_MS + DAY).toISOString();
    expect(await ask("start", { name: "steps", input: {}, options: { at } })).toMatchObject({
      error: { code: "limit_reached", what: "a_year_ahead" },
    });
  });

  test("an event is taken whether it comes before its wait or during it, in the order they came", async () => {
    const id = await start("waits", { twice: true }, { key: "w" });
    // Before the body has run at all.
    await call("send", { name: "waits", to: { key: "w" }, event: "answer", payload: { n: 1 } });
    await settle();
    expect((await row(id)).state).toBe("waiting");
    expect(await call("peek", { name: "waits", id })).toMatchObject({ state: "waiting", step: "answer" });
    await call("send", { name: "waits", to: { id }, event: "something else", payload: 0 });
    await call("send", { name: "waits", to: { id }, event: "answer", payload: { n: 2 } });
    await settle();
    expect(await row(id)).toMatchObject({ state: "done", result: { first: { n: 1 }, second: { n: 2 } } });
    // And after it ended there is nobody to take one.
    const sent = await ask("send", { name: "waits", to: { id }, event: "answer", payload: 3 });
    expect(sent).toMatchObject({ error: { code: "not_running" } });
  });

  test("a wait nothing came for answers nothing, and an event that comes later is kept for the next one", async () => {
    const id = await start("waits", { twice: true });
    await settle();
    later(61 * MINUTE);
    await executions.tick();
    await call("send", { name: "waits", to: { id }, event: "answer", payload: "late" });
    await settle();
    expect((await row(id)).result).toEqual({ first: null, second: "late" });
  });

  test("an event and the end of its wait at once: one of the two counts, and nothing is lost", async () => {
    const id = await start("waits", { twice: true });
    await settle();
    later(61 * MINUTE);
    await Promise.all([
      call("send", { name: "waits", to: { id }, event: "answer", payload: "at once" }),
      executions.tick(),
    ]);
    await settle();
    const [first] = await stepRows(id);
    const waited = first?.result === "null" ? 1 : 0;
    later(waited ? 0 : 61 * MINUTE);
    await settle();
    const { first: one, second } = (await row(id)).result;
    expect([one, second].filter((value) => value === "at once")).toHaveLength(1);
  });

  test("more events than an execution keeps are refused to their sender, and the execution goes on", async () => {
    const id = await start("waits");
    const event = { orgId: f.org.id, executionId: id, name: "other", payload: "1" };
    await f.db
      .insert(schema.workspaceAppExecutionEvents)
      .values(Array.from({ length: APP_EXECUTION_EVENTS }, () => event));
    const send = (name: string) => ask("send", { name: "waits", to: { id }, event: name, payload: 1 });
    expect(await send("other")).toMatchObject({ error: { code: "limit_reached", what: "events" } });
    await settle();
    expect((await send("answer")).ok).toBe(true);
    await settle();
    expect((await row(id)).state).toBe("done");
  });

  test("past a year an execution is Halted", async () => {
    const id = await start("total");
    await settle();
    later(APP_EXECUTION_MS + DAY);
    await executions.sweep();
    expect(await row(id)).toMatchObject({ state: "halted", halt: { why: "too_old" } });
  });
});

describe("starting", () => {
  test("a second start with a key does nothing and answers the first one, also once that has ended", async () => {
    const first = await call("start", { name: "steps", input: { n: 1 }, options: { key: "march" } });
    expect(first.started).toBe(true);
    const again = { id: first.id, started: false };
    expect(await call("start", { name: "steps", input: { n: 5 }, options: { key: "march" } })).toEqual(again);
    await settle();
    expect(await call("start", { name: "steps", input: { n: 5 }, options: { key: "march" } })).toEqual(again);
    // The key is the function's own.
    expect((await call("start", { name: "counted", input: {}, options: { key: "march" } })).started).toBe(true);
    await settle();
    expect(await notes()).toEqual(["one", "two 2", "counted"]);
  });

  test("one call starts a thousand, all or none, with no more than an app's share in the outbox", async () => {
    expect(await call("startMany", { name: "bursts", many: APP_STARTS_AT_ONCE })).toBe(APP_STARTS_AT_ONCE);
    expect(await f.db.$count(workspaceAppExecutions)).toBe(APP_STARTS_AT_ONCE);
    expect(await queued()).toHaveLength(APP_STEPS_AT_ONCE);
    expect(await call("startMany", { name: "bursts", many: APP_STARTS_AT_ONCE })).toBe(0);
    expect(await ask("startMany", { name: "bursts", many: APP_STARTS_AT_ONCE + 1 })).toMatchObject({
      error: { code: "limit_reached", what: "starts_at_once" },
    });
    await drainOutbox(f.db, { [EXECUTION_JOB]: executions.run }, { now, maxBatches: 3 });
    expect((await queued()).length).toBeLessThanOrEqual(APP_STEPS_AT_ONCE);
    // What began goes on before more begins.
    const begun = await f.db.$count(workspaceAppExecutions, sql`${workspaceAppExecutions.steps} > 0`);
    expect(begun).toBeLessThanOrEqual(2 * APP_STEPS_AT_ONCE);
  });

  test("past its rate an app is told how long to wait", async () => {
    const [version] = await f.db.select().from(schema.workspaceAppVersions);
    await f.db.execute(sql`insert into workspace_app_executions
      (id, org_id, app_id, version_id, name, input, started_by, state, created_at, ended_at)
      select gen_random_uuid(), ${f.org.id}, ${appId}, ${version?.id}, 'bursts', '0', '{"via":"page"}', 'done',
        ${new Date(now.getTime() - 20_000).toISOString()}::timestamptz, now() from generate_series(1, 9999)`);
    expect(await call("startMany", { name: "bursts", many: 1 })).toBe(1);
    expect(await ask("start", { name: "steps", input: {} })).toMatchObject({
      error: { code: "rate_limited", seconds: 40, retryable: true },
    });
  });

  test("only so many run at once, and only one for each of the app's keys, in the order they were started", async () => {
    const [a, b, c] = [await start("total"), await start("total"), await start("total")];
    await settle();
    expect(await Promise.all([a, b, c].map(async (id) => (await row(id)).beganAt !== null))).toEqual([
      true,
      true,
      false,
    ]);
    expect((await row(c)).state).toBe("waiting");
    await call("send", { name: "total", to: { id: a }, event: "go" });
    await settle();
    expect((await row(c)).beganAt).not.toBeNull();

    const portals = [];
    for (const portal of ["north", "north", "south"]) portals.push(await start("per", { portal }));
    await settle();
    expect(await Promise.all(portals.map(async (id) => (await row(id)).beganAt !== null))).toEqual([true, false, true]);
    await call("send", { name: "per", to: { id: portals[0] }, event: "go" });
    await settle();
    expect((await row(portals[1] as string)).beganAt).not.toBeNull();
  });

  test("a page that shows them is told when one changes state, and when a Step wrote", async () => {
    const reader = { orgId: f.org.id, userId: f.owner.id, appId };
    const asking = { orgId: f.org.id, userId: f.owner.id, app: "long-work" };
    const told = new Set<number>();
    const page = watchers.follow(reader, (ids) => ids.forEach((id) => void told.add(id)));
    const watched: [string, unknown][] = [
      ["list", { name: "steps" }],
      ["list", { name: "gives" }],
      ["notes", {}],
    ];
    const hold = async () => {
      told.clear();
      const answers = [];
      for (const [tool, input] of watched) answers.push(await callFromPage(deps, asking, { tool, input, watch: true }));
      page.hold(answers.map(({ seen }, id) => ({ id, seen: seen as string })));
    };
    /** Long enough for what would have been told to have come. */
    const heard = async () => {
      await Bun.sleep(400);
      return [...told].sort();
    };
    await hold();
    const id = await start("steps", { n: 1 });
    expect(await heard()).toEqual([0]);
    await hold();
    await settle();
    expect((await row(id)).state).toBe("done");
    expect(await heard()).toEqual([0, 2]);
    page.close();
  });

  test("a read starts nothing", async () => {
    expect(await ask("startInRead")).toMatchObject({ error: { code: "read_only" } });
    expect(await f.db.$count(workspaceAppExecutions)).toBe(0);
  });

  test("the app reads its own, a page at a time, the newest first", async () => {
    await call("startMany", { name: "bursts", many: 3 });
    const first = await call("list", { name: "bursts", options: { limit: 2 } });
    expect(first.executions.map(({ key }: { key: string }) => key)).toEqual(["k2", "k1"]);
    const rest = await call("list", { name: "bursts", options: { limit: 2, cursor: first.cursor } });
    expect(rest).toMatchObject({ executions: [{ key: "k0", state: "running" }], cursor: null });
    expect((await call("list", { name: "bursts", options: { state: "done" } })).executions).toEqual([]);
  });
});

describe("what goes wrong around it", () => {
  /** Takes the app's jobs as a server does, and leaves them running. */
  const working = () => work().catch(() => {});
  const until = async (is: () => Promise<boolean>) => {
    for (let i = 0; i < 500; i++) {
      if (await is()) return;
      await Bun.sleep(10);
    }
    throw new Error("it never came to that");
  };
  const claimed = async (id: string) =>
    (await f.db.$count(
      workspaceAppExecutionWork,
      and(
        eq(workspaceAppExecutionWork.executionId, id),
        sql`${workspaceAppExecutionWork.claim} is not null and ${workspaceAppExecutionWork.stepId} is not null`,
      ),
    )) > 0;

  test("the app's process ends under a Step: it runs again alone and is counted only if it was alone", async () => {
    const id = await start("hangs", { always: true });
    const first = working();
    await until(() => claimed(id));
    await Bun.sleep(100);
    sandbox.kill(appId, "memory");
    await until(async () => (await f.db.select().from(workspaceAppExecutionWork))[0]?.solo === true);
    const [once] = await f.db.select().from(workspaceAppExecutionWork);
    expect(once).toMatchObject({ failures: 0 });
    await until(() => claimed(id));
    // Nothing of the app's executions is taken beside it.
    await start("bursts", 1);
    expect(await queued()).toHaveLength(0);
    await Bun.sleep(100);
    sandbox.kill(appId, "memory");
    await until(async () => (await stepRows(id))[0]?.tries.length === 1);
    await first;
    const [twice] = await f.db
      .select()
      .from(workspaceAppExecutionWork)
      .where(eq(workspaceAppExecutionWork.executionId, id));
    expect(twice).toMatchObject({ failures: 1 });
    expect((await stepRows(id))[0]?.tries).toMatchObject([
      { error: { code: "unreachable", reason: "memory" }, counted: true },
    ]);
  });

  test("while the App sandbox is down its work waits, and nothing is counted", async () => {
    const id = await start("steps", { n: 1 });
    sandbox.down();
    await work();
    later(10_000);
    await work();
    const [pass] = await f.db.select().from(workspaceAppExecutionWork);
    expect(pass).toMatchObject({ failures: 0, claim: null });
    sandbox.up();
    later(10_000);
    await settle();
    expect((await row(id)).state).toBe("done");
  });

  test("while the app's other calls take all it may have in flight its work waits, and nothing is counted", async () => {
    const id = await start("steps", { n: 1 });
    const error = { code: "limit_reached", what: "bytes_in_flight", retryable: true } as const;
    const full = { status: sandbox.status, call: async (): Promise<AppAnswer> => ({ ok: false, error, logs: [] }) };
    const { run } = createAppExecutions({ ...executions.deps, appSandbox: full });
    await drainOutbox(f.db, { [EXECUTION_JOB]: run }, { now });
    expect((await row(id)).state).toBe("running");
    later(MINUTE);
    await settle();
    expect((await row(id)).state).toBe("done");
  });

  test("two servers that take one pass record it once", async () => {
    const id = await start("steps", { n: 1 });
    const [job] = await queued();
    if (!job) throw new Error("no job");
    await Promise.all([executions.run(job), executions.run(job)]);
    expect(await stepRows(id)).toHaveLength(1);
    await settle();
    expect(await notes()).toEqual(["one", "two 2"]);
  });

  test("a server that ended leaves nothing undone: a place whose job is gone is given again", async () => {
    const id = await start("steps", { n: 1 });
    await f.db.delete(outbox).where(eq(outbox.kind, EXECUTION_JOB));
    await settle();
    expect((await row(id)).state).toBe("running");
    later(2 * MINUTE);
    await executions.sweep();
    await settle();
    expect((await row(id)).state).toBe("done");
  });

  test("on hold nothing new starts or runs, events are kept, and what came due runs once it lifts", async () => {
    const [id, idle] = [await start("waits"), await start("steps", { n: 1 })];
    await settle();
    const later = await start("steps", { n: 2 });
    await setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, {
      state: "hold",
      reason: "abuse",
      notice: "silent",
    });
    expect(await ask("start", { name: "steps", input: {} })).toMatchObject({ error: { code: "paused" } });
    await settle();
    expect((await row(later)).state).toBe("running");
    expect(await queued()).toHaveLength(0);
    await setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, { state: "active", reason: null, notice: "silent" });
    await call("send", { name: "waits", to: { id }, event: "answer", payload: 1 });
    await settle();
    expect(await Promise.all([id, idle, later].map(async (one) => (await row(one)).state))).toEqual([
      "done",
      "done",
      "done",
    ]);
  });

  /** What a person, or the job that follows, does to the app's state. */
  const state = async (act: AppStateAct) => {
    const asking = { orgId: f.org.id, userId: f.owner.id, app: "long-work" };
    const now = await changeAppState({ db: f.db, pubsub: f.pubsub }, asking, act);
    await drainOutbox(f.db, {
      [APP_CHANGED_JOB]: ({ payload }) =>
        appChanged({ db: f.db, pubsub: f.pubsub, appExecutions: executions }, { id: appId, orgId: f.org.id }, payload),
    });
    return now;
  };

  test("a Paused app does no pass and no Step of what was queued, keeps events and time, and goes on from there", async () => {
    // Queued and in the middle of its Steps, waiting, asleep, and beyond the app's places in the outbox.
    const [waits, sleeps] = [await start("waits"), await start("sleeps")];
    await work();
    const halfway = await start("steps", { n: 1 });
    for (const job of await queued()) await executions.run(job);
    expect(await call("startMany", { name: "bursts", many: 15 })).toBe(15);
    expect((await queued()).length).toBeGreaterThan(0);
    const before = await stepRows(halfway);
    expect(before.map((step) => step.state)).toEqual(["open"]);
    await state("pause");
    await sendEvent(
      executions.deps,
      { orgId: f.org.id, id: appId },
      { name: "waits", to: { id: waits }, event: "answer", payload: "7" },
    );
    later(3 * DAY);
    await settle();
    await executions.sweep();
    await settle();
    expect(await queued()).toHaveLength(0);
    expect(await stepRows(halfway)).toEqual(before);
    expect(await notes()).toEqual([]);
    expect(await ask("start", { name: "steps", input: {} })).toMatchObject({
      error: { code: "paused", reason: "person" },
    });
    // Nobody has to look: the line is fed as the app goes on.
    await state("resume");
    expect((await queued()).length).toBeGreaterThan(0);
    for (let i = 0; i < 50 && (await work()) > 0; i++);
    expect(await row(waits)).toMatchObject({ state: "done", result: { first: 7 } });
    expect((await row(sleeps)).state).toBe("sleeping");
    expect(await f.db.$count(workspaceAppExecutions, eq(workspaceAppExecutions.state, "done"))).toBe(17);
    await settle();
    expect((await row(sleeps)).state).toBe("done");
  });

  test("the platform's pause holds a Step that was already due", async () => {
    const id = await start("steps", { n: 1 });
    await f.db.update(schema.workspaceApps).set({ killedAt: new Date() });
    await settle();
    expect(await stepRows(id)).toEqual([]);
    await state("resume");
    await settle();
    expect((await row(id)).state).toBe("done");
  });

  test("an Archived app takes no event, and as it is restored what was under way is Halted for a person", async () => {
    const [id, done] = [await start("waits"), await start("steps", { n: 1 })];
    await settle();
    await state("archive");
    await sendEvent(
      executions.deps,
      { orgId: f.org.id, id: appId },
      { name: "waits", to: { id }, event: "answer", payload: "1" },
    );
    later(2 * DAY);
    await settle();
    expect((await row(id)).state).toBe("waiting");
    await state("restore");
    await settle();
    expect(await row(id)).toMatchObject({ state: "halted", halt: { why: "restored" } });
    expect((await row(done)).state).toBe("done");
    // The event it was sent while Archived is not there for whoever goes on with it.
    expect(await f.db.$count(schema.workspaceAppExecutionEvents)).toBe(0);
  });

  test("many Steps at once all count", async () => {
    const id = await start("wide");
    await settle();
    expect(await row(id)).toMatchObject({ state: "done", result: 435, steps: 30 });
  });

  test("one on an older Version whose code the storage lost goes on once it is built again, and is Halted where it can't be", async () => {
    const id = await start("waits");
    await settle();
    await f.db.update(schema.workspaceApps).set({ liveVersionId: null });
    const store = await deps.blobs.forConfig(f.org.id, null);
    const lose = async (...roles: schema.WorkspaceAppFileRole[]) => {
      const files = await f.db
        .select({ key: schema.workspaceAppFiles.blobKey, role: schema.workspaceAppVersionFiles.role })
        .from(schema.workspaceAppFiles)
        .innerJoin(
          schema.workspaceAppVersionFiles,
          eq(schema.workspaceAppVersionFiles.fileId, schema.workspaceAppFiles.id),
        );
      for (const { key, role } of files) if (roles.includes(role)) await store.delete(key);
    };
    const look = () => checkAppFiles({ ...deps, haltOn: executions.haltOn }, { id: appId, orgId: f.org.id });
    await lose("program");
    await look();
    expect((await row(id)).state).toBe("waiting");
    await lose("source", "program");
    await look();
    expect(await row(id)).toMatchObject({ state: "halted", halt: { why: "files_lost" }, endedAt: null });
  });

  test("deleting the app takes its executions with it", async () => {
    await start("waits");
    await settle();
    await f.db.delete(schema.workspaceApps).where(eq(schema.workspaceApps.id, appId));
    expect(await f.db.$count(workspaceAppExecutions)).toBe(0);
    expect(await f.db.$count(workspaceAppExecutionSteps)).toBe(0);
  });
});

test("the Building guide's own example does what it says", async () => {
  const guide = await Bun.file(new URL("../../app/skills/durable.md", import.meta.url)).text();
  const [, index = ""] = /```ts index\.ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, file = "", text = ""] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
  await f.db
    .insert(schema.workspaceApps)
    .values({ orgId: f.org.id, handle: "expenses", name: "E", ownerUserId: f.owner.id });
  const [app] = await f.db.select().from(schema.workspaceApps).where(eq(schema.workspaceApps.handle, "expenses"));
  const change = { base: null, files: source({ "index.ts": index, [`migrations/${file}`]: text }), message: "First" };
  const kept = await submitAppVersion(
    { ...deps, appSandbox: sandbox },
    { orgId: f.org.id, appId: app?.id as string, by: { userId: f.owner.id }, ...change },
  );
  expect(kept).toMatchObject({ ok: true, live: true });
  const expenses = (tool: string, input: unknown = {}) =>
    callFromPage(deps, { orgId: f.org.id, userId: f.owner.id, app: "expenses" }, { tool, input, watch: false });
  await expenses("ask", { what: "A chair" });
  await expenses("ask", { what: "A desk" });
  await settle();
  expect(await expenses("waiting")).toMatchObject({ value: [{ title: "A desk" }, { title: "A chair" }] });
  expect(await expenses("decide", { expense: "1", approved: true })).toMatchObject({ ok: true });
  await settle();
  expect(await expenses("decide", { expense: "1", approved: false })).toMatchObject({
    error: { appCode: "decided_already" },
  });
  later(3 * DAY);
  await settle();
  const ended = await f.db.select().from(workspaceAppExecutions).orderBy(workspaceAppExecutions.id);
  expect(ended.map(({ state, result }) => [state, result])).toEqual([
    ["done", '"approved"'],
    ["done", '"late"'],
  ]);
});
