/**
 * Durable executions on a real PostgreSQL (ADR 0405): a server that ends between a Step's write and its recorded result,
 * several servers at once, a workspace stopped under two of them (ADR 0414), an app that goes for the receipts, and a
 * burst beside other people's work. Run by `scripts/app-database-test.sh`; skipped without its server.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  APP_STEPS_AT_ONCE,
  type AppAnswer,
  type AppDatabaseError,
  type AppSandbox,
  createAppConnections,
  createMemoryRateLimiter,
} from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, createDatabase, type DatabaseHandle, eq, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { source } from "../../../adapters/test/app-build-contract";
import {
  createAppExecutions,
  createOutboxPump,
  DEFAULT_LEASE_MS,
  decideExecutions,
  EXECUTION_JOB,
  enqueue,
  type JobHandlers,
  processOutbox,
  setAppsOn,
  setOrgStanding,
  startExecutions,
  submitAppVersion,
} from "../../src/index";
import { appsLogin } from "../../src/workspace-apps/database/open";
import { namesOf } from "../../src/workspace-apps/database/shape";
import { decideOwn } from "../../src/workspace-apps/executions/decide";
import { lockExecution, lockStarts } from "../../src/workspace-apps/executions/state";
import { carry, LASTING, SECRET } from "./lasting";

const SERVER = process.env.APP_DATABASE_TEST_URL;
const NAME = "lasting_apps";
const { outbox, workspaceAppExecutions: executions, workspaceAppExecutionSteps: steps } = schema;
const { workspaceAppExecutionWork: work, workspaceAppStepReceipts: receipts } = schema;

type Carried = Awaited<ReturnType<typeof carry>>;
let handle: DatabaseHandle;
let admin: DatabaseHandle;
let url: string;
let one: Carried;
let orgId: string;
let userId: string;

/** An app of the workspace's with its Version live, built once for all of them. */
let built: ReturnType<Carried["sandbox"]["build"]> | undefined;
let made = 0;
async function appOf(org = orgId) {
  const at = `lasting-${++made}`;
  const [row] = await handle.db
    .insert(schema.workspaceApps)
    .values({ orgId: org, handle: at, name: at })
    .returning({ id: schema.workspaceApps.id, orgId: schema.workspaceApps.orgId });
  if (!row) throw new Error("no app");
  await publish(row, null);
  return row;
}
/** Another Version of it, of the same code. Answers which one is live from now on. */
async function publish(app: { id: string; orgId: string }, base: number | null): Promise<string> {
  const deps = {
    db: handle.db,
    blobs: one.blobs,
    appDatabases: one.databases,
    rateLimiter: createMemoryRateLimiter(),
    appSandbox: {
      build: (build: Parameters<typeof one.sandbox.build>[0]) => {
        built ??= one.sandbox.build(build);
        return built;
      },
      retire: async () => {},
    },
  };
  const change = {
    orgId: app.orgId,
    appId: app.id,
    base,
    files: source(LASTING),
    message: "Mine",
    by: { userId: null },
  };
  const kept = await submitAppVersion(deps, change);
  if (!kept.ok || !kept.live) throw new Error(JSON.stringify(kept));
  return kept.version.id;
}
/** Of the workspace's member who may decide on every app. */
const asking = (app: App) => ({ orgId, userId, app: app.id });
type App = Awaited<ReturnType<typeof appOf>>;
const start = async (app: App, name: string, many = 1) =>
  startExecutions(one.executions.deps, app, {
    name,
    starts: Array.from({ length: many }, (_, i) => ({ input: String(i) })),
    by: { via: "page" },
  });
const notesOf = async (app: App) =>
  JSON.parse(
    await one.databases.run(
      app,
      [{ text: "select execution, what, count(*) from notes group by 1, 2 order by 1, 2", values: [] }],
      { readOnly: true },
    ),
  )[0].rows as [string, string, string][];
const openOf = (app: App) => handle.db.$count(executions, and(eq(executions.appId, app.id), sql`ended_at is null`));

beforeAll(async () => {
  if (!SERVER) return;
  admin = createDatabase({ url: SERVER, poolMax: 1 });
  await admin.db.execute(sql.raw(`create database ${NAME}`));
  const at = new URL(SERVER);
  at.pathname = `/${NAME}`;
  url = at.href;
  handle = createDatabase({ url, poolMax: 12 });
  await handle.migrate();
  const [org] = await handle.db.insert(schema.organizations).values({ name: "Acme" }).returning();
  orgId = org?.id as string;
  userId = crypto.randomUUID();
  await handle.db.insert(schema.users).values({ id: userId, name: "Ana", email: "ana@example.com" });
  await handle.db.insert(schema.organizationMembers).values({ orgId, userId, role: "owner" });
  one = await carry(handle, url);
  setAppsOn(true);
}, 300_000);
afterAll(async () => {
  setAppsOn(false);
  await one?.close();
  await handle?.close();
  await admin?.close();
});

describe.if(SERVER !== undefined)("a server that ends in the middle", () => {
  for (const at of ["sql", "batch", "start", "answered"])
    test(`of a Step (${at}): what it had written stays written once, and the Step goes on from there`, async () => {
      const app = await appOf();
      const [begun] = await start(app, "writes");
      const child = Bun.spawn(["bun", new URL("./lasting-server.ts", import.meta.url).pathname], {
        env: { ...process.env, LASTING_URL: url, KILL_AT: at },
        stdio: ["ignore", "ignore", "inherit"],
      });
      await child.exited;
      expect(child.signalCode).toBe("SIGKILL");
      // It left its write, its receipt, and the Step as one still to be done.
      const written = { sql: 1, batch: 3, start: 3, answered: 3 }[at];
      expect(await notesOf(app)).toHaveLength(written as number);
      const left = { sql: 1, batch: 2, start: 3, answered: 3 }[at];
      expect(await handle.db.$count(receipts)).toBe(left as number);
      expect(await openOf(app)).toBe(at === "start" || at === "answered" ? 2 : 1);

      // Another server finds the jobs once their lease has run out.
      const now = () => new Date(Date.now() + DEFAULT_LEASE_MS + 1000);
      while ((await openOf(app)) > 0) {
        await one.executions.tick();
        await processOutbox(handle.db, { [EXECUTION_JOB]: one.executions.run }, { workerId: "next", now: now() });
      }
      const notes = await notesOf(app);
      expect(notes.map(([, what]) => what).sort()).toEqual(["child", "first", "last", "second", "third"]);
      expect(notes.every(([, , times]) => times === "1")).toBe(true);
      const [row] = await handle.db
        .select()
        .from(executions)
        .where(eq(executions.id, begun?.id as string));
      const ids = JSON.parse(row?.result as string);
      expect(ids.slice(0, 3)).toEqual([{ id: "1" }, { id: "2" }, { id: "3" }]);
      const children = await handle.db
        .select()
        .from(executions)
        .where(eq(executions.parentId, begun?.id as string));
      expect(children.map(({ id }) => id)).toEqual([ids[3]]);
      expect(await handle.db.$count(receipts)).toBe(0);
    }, 60_000);
});

describe.if(SERVER !== undefined)("a workspace stopped while two servers carry its apps' work (ADR 0414)", () => {
  for (const state of ["hold", "suspended"] as const)
    test(`${state}: nothing goes on until it lifts, and then each Step is done once`, async () => {
      const [org] = await handle.db.insert(schema.organizations).values({ name: "Stopped" }).returning();
      const app = await appOf(org?.id);
      const servers = await Promise.all([1, 2].map(() => carry(handle, url)));
      const ids = (await start(app, "slow", 20)).map(({ id }) => id);
      const wrote = async () => (await notesOf(app)).map(([id, what, times]) => `${id} ${what} ${times}`).sort();
      const has = async (what: string) => (await notesOf(app)).filter((note) => note[1] === what).length;
      let isOver = false;
      const serve = async (mine: Carried, workerId: string) => {
        const handlers: JobHandlers = { [EXECUTION_JOB]: (job) => mine.executions.run(job) };
        while (!isOver) {
          await mine.appSandbox.tick();
          await mine.executions.tick();
          if ((await processOutbox(handle.db, handlers, { workerId, batchSize: 5 })) === 0) await Bun.sleep(5);
        }
      };
      const serving = servers.map((server, i) => serve(server, String(i)));
      // The first server is the one that is asked. The other one has to see it by itself.
      const stands = (to: "active" | typeof state) =>
        setOrgStanding({ db: handle.db, appSandbox: servers[0]?.appSandbox }, app.orgId, {
          ...{ state: to, reason: null, notice: "silent" },
        });
      // Every place of the app's is taken, on both servers, by a Step of two seconds.
      while ((await has("a began")) < APP_STEPS_AT_ONCE) await Bun.sleep(5);
      expect(await has("a ended")).toBe(0);
      await stands(state);
      await Bun.sleep(2500);
      const still = await wrote();
      expect(await has("a began")).toBe(APP_STEPS_AT_ONCE);
      expect(await has("a ended")).toBe(state === "hold" ? APP_STEPS_AT_ONCE : 0);
      await Bun.sleep(1000);
      expect(await wrote()).toEqual(still);
      expect(await openOf(app)).toBe(ids.length);
      await stands("active");
      while ((await openOf(app)) > 0) await Bun.sleep(20);
      isOver = true;
      await Promise.all(serving);
      expect(await wrote()).toEqual(
        ids.flatMap((id) => ["a began", "a ended", "b"].map((what) => `${id} ${what} 1`)).sort(),
      );
      const ended = await handle.db.select().from(executions).where(eq(executions.appId, app.id));
      expect(new Set(ended.map(({ state }) => state))).toEqual(new Set(["done"]));
      await Promise.all(servers.map((server) => server.close()));
    }, 60_000);
});

describe.if(SERVER !== undefined)("several servers at once", () => {
  test("do every Step of 200 executions once, though each job is given to two of them", async () => {
    const app = await appOf();
    const others = await Promise.all([1, 2].map(() => carry(handle, url)));
    await start(app, "flaky", 200);
    // Whoever takes a job hands it to another server too, as after a lease that ran out under it.
    const handlers = (mine: Carried, other: Carried): JobHandlers => ({
      [EXECUTION_JOB]: async (job) => {
        await Promise.all([mine.executions.run(job), other.executions.run(job)]);
      },
    });
    const [a, b] = others as [Carried, Carried];
    const serve = async (mine: Carried, other: Carried, workerId: string) => {
      while ((await openOf(app)) > 0) {
        await mine.executions.tick();
        if ((await processOutbox(handle.db, handlers(mine, other), { workerId, batchSize: 5 })) === 0)
          await Bun.sleep(5);
      }
    };
    await Promise.all([serve(a, b, "a"), serve(b, a, "b")]);
    const notes = await notesOf(app);
    expect(notes).toHaveLength(400);
    expect(notes.filter(([, , times]) => times !== "1")).toEqual([]);
    const states = await handle.db
      .select({ state: executions.state, n: sql<number>`count(*)::int` })
      .from(executions)
      .where(eq(executions.appId, app.id))
      .groupBy(executions.state);
    expect(states).toEqual([{ state: "done", n: 200 }]);
    expect(await handle.db.$count(work, eq(work.appId, app.id))).toBe(0);
    await Promise.all(others.map((other) => other.close()));
  }, 120_000);

  test("cancelled by two people while its Steps run and start others, each is decided once and nothing is left", async () => {
    const app = await appOf();
    const others = await Promise.all([1, 2].map(() => carry(handle, url)));
    const ids = (await start(app, "family", 40)).map(({ id }) => id);
    const serve = async (mine: Carried, workerId: string) => {
      const handlers: JobHandlers = { [EXECUTION_JOB]: (job) => mine.executions.run(job) };
      while ((await openOf(app)) > 0) {
        await mine.executions.tick();
        if ((await processOutbox(handle.db, handlers, { workerId, batchSize: 5 })) === 0) await Bun.sleep(5);
      }
    };
    const cancel = async () => {
      const counts: number[] = [];
      for (const id of ids) {
        const twice = [1, 2].map(() =>
          decideExecutions(one.executions.deps, asking(app), { act: "cancel", which: { id } }),
        );
        counts.push(...(await Promise.all(twice)).map(({ count }) => Math.min(count, 1)));
      }
      return counts.reduce((sum, count) => sum + count, 0);
    };
    const [decided] = await Promise.all([cancel(), ...others.map((mine, i) => serve(mine, `server-${i}`))]);
    const all = await handle.db.select().from(executions).where(eq(executions.appId, app.id));
    const parents = all.filter(({ name }) => name === "family");
    const cancelled = new Set(parents.filter(({ state }) => state === "cancelled").map(({ id }) => id));
    expect(cancelled.size).toBe(decided);
    expect(cancelled.size).toBeGreaterThan(0);
    // Each cleaned up once, and none that it started went on without it.
    const tidied = (await notesOf(app)).filter(([, what]) => what === "tidied");
    expect(tidied.map(([id, , times]) => [id, times]).sort()).toEqual([...cancelled].sort().map((id) => [id, "1"]));
    const children = all.filter(({ parentId, state }) => cancelled.has(parentId ?? "") && state !== "cancelled");
    expect(children.filter(({ state }) => state !== "done")).toEqual([]);
    expect(await handle.db.$count(work, eq(work.appId, app.id))).toBe(0);
    expect(await handle.db.$count(receipts)).toBe(0);
    await Promise.all(others.map((other) => other.close()));
  }, 120_000);

  test("retried and cancelled at the same moment, what is Halted has one answer", async () => {
    const app = await appOf();
    await start(app, "stuck", 30);
    const settle = async () => {
      for (;;) {
        await one.executions.tick();
        const done = await processOutbox(handle.db, { [EXECUTION_JOB]: one.executions.run }, { workerId: "one" });
        if (done === 0 && (await handle.db.$count(work, eq(work.appId, app.id))) === 0) return;
      }
    };
    await settle();
    const which = { name: "stuck", why: "step_failed" as const, op: "asks" };
    const decide = (act: "retry" | "cancel") => decideExecutions(one.executions.deps, asking(app), { act, which });
    for (let i = 0; i < 5; i++) {
      const counts = (await Promise.all([decide("retry"), decide("retry")])).map(({ count }) => count);
      expect(counts.sort((a, b) => a - b)).toEqual([0, 30]);
      await settle();
    }
    const [retried, cancelled] = await Promise.all([decide("retry"), decide("cancel")]);
    expect([retried.count, cancelled.count].sort((a, b) => a - b)).toEqual([0, 30]);
    await settle();
    const states = await handle.db
      .select({ state: executions.state })
      .from(executions)
      .where(eq(executions.appId, app.id));
    expect(new Set(states.map(({ state }) => state))).toEqual(new Set([cancelled.count > 0 ? "cancelled" : "halted"]));
  }, 120_000);

  /** Waits until somebody waits for a lock that `holder` has. */
  const isWaitedFor = async (holder: Transaction) => {
    const [{ pid } = { pid: 0 }] = rowsOf<{ pid: number }>(await holder.execute(sql`select pg_backend_pid() as pid`));
    const waits = sql`select 1 from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`;
    while (rowsOf(await admin.db.execute(waits)).length === 0) await Bun.sleep(5);
  };

  test("tried again on the live Version as another goes live, one goes on with the one that is live by then", async () => {
    const app = await appOf();
    const live = eq(schema.workspaceApps.id, app.id);
    const [{ first } = { first: null }] = await handle.db
      .select({ first: schema.workspaceApps.liveVersionId })
      .from(schema.workspaceApps)
      .where(live);
    const second = await publish(app, 1);
    await handle.db.update(schema.workspaceApps).set({ liveVersionId: first }).where(live);
    const [{ id } = { id: "" }] = await start(app, "stuck");
    const its = async () =>
      (await handle.db.select().from(executions).where(eq(executions.id, id)))[0] ?? { state: "", versionId: "" };
    while ((await its()).state !== "halted")
      await processOutbox(handle.db, { [EXECUTION_JOB]: one.executions.run }, { workerId: "one" });

    const { promise: decided, resolve } = Promise.withResolvers<unknown>();
    await handle.db.transaction(async (tx) => {
      // As a go-live does: the starts are held first.
      await lockStarts(tx, app.id);
      resolve(decideExecutions(one.executions.deps, asking(app), { act: "retry", which: { id }, on: "current" }));
      await isWaitedFor(tx);
      await tx.update(schema.workspaceApps).set({ liveVersionId: second }).where(live);
    });
    expect(await decided).toEqual({ count: 1 });
    expect((await its()).versionId).toBe(second);
  }, 60_000);

  test("cancelled just as it ends, one is done, and what it had started goes on", async () => {
    const app = await appOf();
    const [{ id: parent } = { id: "" }] = await start(app, "family");
    const [{ id: child } = { id: "" }] = await start(app, "writes");
    const [{ id: grandchild } = { id: "" }] = await start(app, "writes");
    const started = (id: string, parentId: string) =>
      handle.db.update(executions).set({ parentId }).where(eq(executions.id, id));
    await started(child, parent);
    await started(grandchild, child);
    let cancel: ReturnType<typeof decideExecutions> | undefined;
    await handle.db.transaction(async (tx) => {
      await lockExecution(tx, parent);
      cancel = decideExecutions(one.executions.deps, asking(app), { act: "cancel", which: { id: parent } });
      await isWaitedFor(tx);
      await tx.update(executions).set({ state: "done", endedAt: new Date() }).where(eq(executions.id, parent));
    });
    expect(await cancel).toEqual({ count: 0 });
    const left = await handle.db.select().from(executions).where(eq(executions.appId, app.id));
    expect(new Map(left.map(({ id, state }) => [id, state]))).toEqual(
      new Map([
        [parent, "done"],
        [child, "running"],
        [grandchild, "running"],
      ]),
    );
  });

  test("a Step that cancels its own execution as somebody else ends that Step waits for them, and they never for it", async () => {
    const app = await appOf();
    const [{ id } = { id: "" }] = await start(app, "small");
    await processOutbox(handle.db, { [EXECUTION_JOB]: one.executions.run }, { workerId: "pass" });
    const claim = crypto.randomUUID();
    const [step] = await handle.db.update(work).set({ claim }).where(eq(work.executionId, id)).returning();
    if (!step?.stepId) throw new Error("no Step");
    const once = { step: step.id, claim, what: crypto.randomUUID() };
    const { promise: decided, resolve } = Promise.withResolvers<unknown>();
    await handle.db.transaction(async (tx) => {
      // As whatever ends a Step does: its execution is held first, and then its work.
      await lockExecution(tx, id);
      resolve(decideOwn(one.executions.deps, app, { act: "cancel", name: "small", id, once }));
      await isWaitedFor(tx);
      const mine = tx.select({ id: work.id }).from(work).where(eq(work.id, step.id));
      expect(await mine.for("update", { noWait: true })).toHaveLength(1);
    });
    await decided;
    const [ex] = await handle.db.select().from(executions).where(eq(executions.id, id));
    expect(ex?.state).toBe("cancelled");
  }, 60_000);

  test("a try that another took the place of keeps nothing it writes from then on", async () => {
    const app = await appOf();
    await start(app, "small");
    await processOutbox(handle.db, { [EXECUTION_JOB]: one.executions.run }, { workerId: "pass" });
    const [step] = await handle.db.select().from(work).where(eq(work.appId, app.id));
    if (!step?.stepId) throw new Error("no Step");
    const claims = [crypto.randomUUID(), crypto.randomUUID()] as const;
    const write = (claim: string, what: string) =>
      one.databases.run(
        app,
        [{ text: "insert into notes (execution, what) values ($1, 'mine')", values: [step.executionId] }],
        { readOnly: false, once: { step: step.id, claim, what } },
      );
    const what = [crypto.randomUUID(), crypto.randomUUID()] as const;
    await handle.db.update(work).set({ claim: claims[0] }).where(eq(work.id, step.id));
    await write(claims[0], what[0]);
    await handle.db.update(work).set({ claim: claims[1] }).where(eq(work.id, step.id));
    await expect(write(claims[0], what[1])).rejects.toMatchObject({ failure: { reason: "superseded" } });
    // The one that took over gets the first one's answer, and its next write is its own.
    await write(claims[1], what[0]);
    await write(claims[1], what[1]);
    expect(await notesOf(app)).toEqual([[step.executionId, "mine", "2"]]);
  });
});

describe.if(SERVER !== undefined)("the receipts", () => {
  test("can't be read, forged or taken away by an app, whatever statement got past the lists", async () => {
    const app = await appOf();
    await start(app, "small");
    const [row] = await handle.db
      .select({ id: schema.workspaceAppDatabases.id })
      .from(schema.workspaceAppDatabases)
      .where(eq(schema.workspaceAppDatabases.appId, app.id));
    const names = namesOf(row?.id as string);
    const [made] = await handle.db.select({ id: steps.id }).from(steps).limit(1);
    const id = made?.id ?? crypto.randomUUID();
    const statements = [
      "select * from public.workspace_app_step_receipts",
      "delete from public.workspace_app_step_receipts",
      `insert into public.workspace_app_step_receipts values ('${id}', '${id}', '${orgId}', '[]')`,
      "select claim from public.workspace_app_execution_work",
      `select agentes_apps_run.receipt('${id}', '${id}', '${id}', null)`,
      `select agentes_apps_run.receipt('${id}', '${id}', '${id}', '[]')`,
    ];
    // Through the lists, as an app's code would.
    for (const text of statements)
      await expect(one.databases.run(app, [{ text, values: [] }], { readOnly: false })).rejects.toMatchObject({
        failure: { code: "sql_refused" },
      });
    // And with no list in front: as the app's own role, and as the login role the apps' connections use.
    const { name: username, password } = appsLogin(SECRET, NAME);
    const connections = createAppConnections({ url, username, password, size: 2, applicationName: "forger" });
    const limits = { statementMs: 5000, lockMs: 1000, tripMs: 10_000 };
    const trip = (query: string, params: string[] = []) =>
      connections
        .trip({ app: app.id, readOnly: false, limits }, (ask) => ask(query, params))
        .then(
          () => null,
          (error: AppDatabaseError) => error.state,
        );
    for (const text of statements) {
      expect([text, await trip(`select agentes_apps_run."${names.run}"($1)`, [text])]).toEqual([text, "42501"]);
      const asLogin = await trip(text);
      expect([text, asLogin]).toEqual([text, text.includes("receipt(") ? "APOLD" : "42501"]);
    }
    await connections.close();
  });
});

describe.if(SERVER !== undefined)("a burst of 10,000 starts by one app", () => {
  /** Takes 20 ms for a call and none of this computer's own power, so that what is measured is the server's doing. */
  const steady: Pick<AppSandbox, "call" | "status"> = {
    status: () => one.sandbox.status(),
    call: async ({ kind, ask }) => {
      const asked = async (path: string, body: unknown) => {
        const request = new Request(`${PLATFORM_URL}${path}`, { method: "POST", body: JSON.stringify(body) });
        return (await ask(request, (load) => load().then((text) => new Response(text)))).json();
      };
      const told = (await asked("/durable/history", { after: 0 })) as { records: unknown[]; execution: string };
      await Bun.sleep(20);
      const answered = (value: unknown) => ({ ok: true, value, logs: [] }) as unknown as AppAnswer;
      if (kind === "body")
        return answered(told.records.length > 0 ? { ended: null } : { reached: [{ op: ["do", "small", 0] }] });
      await asked("/durable/begin", {});
      const text = "insert into notes (execution, what) values ($1, 'small') returning id";
      await asked("/sql", { statements: [[text, told.execution]], nth: 0 });
      return answered({ result: null });
    },
  };
  const percentile = (all: number[], p: number) => all.sort((a, b) => a - b)[Math.floor(all.length * p)] ?? 0;

  test("delays neither a person's message, nor an agent's reply, nor another app's Step", async () => {
    const others = await handle.db
      .insert(schema.organizations)
      .values([{ name: "Quiet" }])
      .returning();
    const [loud, beside, elsewhere] = [await appOf(), await appOf(), await appOf(others[0]?.id)];
    const { run, tick } = createAppExecutions({ ...one.executions.deps, appSandbox: steady });
    const answered = new Map<string, () => void>();
    const handled = async (id: unknown) => answered.get(String(id))?.();
    let isOver = false;
    const pump = createOutboxPump(
      handle.db,
      {
        [EXECUTION_JOB]: run,
        // Stand-ins for a message's routing and a run of an agent somebody waits for.
        "message.posted": (job) => handled(job.payload.id),
        "agent.follow_up": (job) => handled(job.payload.id),
      },
      { workerId: "burst", maxInFlight: 48, quickSlots: 12, onSlotFree: () => void (isOver || pump.pump()) },
    );
    const every = (ms: number, run: () => Promise<unknown>) =>
      (async () => {
        while (!isOver) {
          await run();
          await Bun.sleep(ms);
        }
      })();
    const working = Promise.all([every(1000, tick), every(50, () => pump.pump())]);
    /** From when it is asked for to when it is done. */
    const job = async (kind: string) => {
      const id = crypto.randomUUID();
      const { promise, resolve } = Promise.withResolvers<void>();
      answered.set(id, resolve);
      const from = performance.now();
      await enqueue(handle.db, { orgId, kind, payload: { id } });
      await promise;
      return performance.now() - from;
    };
    const execution = async (app: App) => {
      const from = performance.now();
      const [{ id } = { id: "" }] = await start(app, "small");
      for (;;) {
        const [row] = await handle.db.select({ state: executions.state }).from(executions).where(eq(executions.id, id));
        if (row?.state === "done") return performance.now() - from;
        await Bun.sleep(10);
      }
    };
    const measure = async (rounds: number) => {
      const times = {
        message: [] as number[],
        reply: [] as number[],
        beside: [] as number[],
        elsewhere: [] as number[],
      };
      let inOutbox = 0;
      for (let i = 0; i < rounds; i++) {
        const [message, reply, near, far, queued] = await Promise.all([
          job("message.posted"),
          job("agent.follow_up"),
          execution(beside),
          execution(elsewhere),
          handle.db.$count(
            outbox,
            and(
              eq(outbox.kind, EXECUTION_JOB),
              sql`payload->>'appId' = ${loud.id}`,
              sql`status in ('pending', 'processing')`,
            ),
          ),
        ]);
        times.message.push(message);
        times.reply.push(reply);
        times.beside.push(near);
        times.elsewhere.push(far);
        inOutbox = Math.max(inOutbox, queued);
      }
      const p = Object.fromEntries(
        Object.entries(times).map(([name, all]) => [name, { p50: percentile(all, 0.5), p95: percentile(all, 0.95) }]),
      ) as Record<keyof typeof times, { p50: number; p95: number }>;
      return { ...p, inOutbox };
    };
    await measure(5);
    const quiet = await measure(25);
    const from = performance.now();
    for (let i = 0; i < 10; i++) await start(loud, "small", 1000);
    const startedMs = performance.now() - from;
    const atFirst = await openOf(loud);
    const busy = await measure(25);
    const left = await openOf(loud);
    const seconds = (performance.now() - from) / 1000;
    const { waits } = await pump.tune();
    isOver = true;
    await working;
    await pump.idle();
    const round = (value: unknown) =>
      JSON.stringify(value, (_, one) => (typeof one === "number" ? Math.round(one) : one));
    console.log(`10,000 starts took ${Math.round(startedMs)} ms; ${atFirst - left} done in ${Math.round(seconds)} s
  quiet ${round(quiet)}\n  busy  ${round(busy)}\n  waits ${round(waits)}`);
    expect(left).toBeGreaterThan(5000);
    expect(busy.inOutbox).toBeLessThanOrEqual(APP_STEPS_AT_ONCE);
    for (const who of ["message", "reply"] as const) expect(busy[who].p95).toBeLessThan(1000);
    // Behind the app's few places at most, never behind its line, which takes minutes.
    for (const who of ["beside", "elsewhere"] as const) expect(busy[who].p95).toBeLessThan(5000);
    // What waits in the app's own line is nobody's to count: no lane grows or warns for it.
    expect(waits.background).toBeLessThan(2000);
    // Taking the rest away is quick too, as deleting the app or its workspace does it.
    await handle.db.delete(schema.workspaceApps).where(eq(schema.workspaceApps.id, loud.id));
    const [gone] = rowsOf<{ n: number }>(
      await handle.db.execute(
        sql`select count(*)::int as n from workspace_app_execution_work where app_id = ${loud.id}`,
      ),
    );
    expect(gone?.n).toBe(0);
  }, 180_000);
});
