/** Durable executions as another Version of their app goes live (ADR 0405 §8). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, rowsOf, schema, sql } from "@agenteschat/db";
import {
  type AppMoving,
  appVersionPage,
  checkAppFiles,
  decideExecutions,
  makeVersionLive,
  pruneBuilds,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";

/** The same app in its first Version and in a later one, whose every note says which it was. */
const index = (v: string, last = "") => `${PRELUDE}
const V: string = "${v}";
const body = async (step: Any, input: Any) => {
  await step.do("one", (ctx: Any) => note(ctx, "one on " + V));
  if (input.fails) await step.do("asks", { retries: { limit: 0 } }, (ctx: Any) => {
    if (V === "v1") throw new Error("not yet mended");
    return note(ctx, "asked on " + V);
  });
  await step.waitFor("go");
  await step.do("two", (ctx: Any) => note(ctx, "two on " + V));
  return V;
};
const functions = {
  stays: durable({ input: any }, body),
  goes: durable({ input: any, moves: true }, body),
  turns: durable({ input: any, moves: true }, async (step, input) => {
    await step.do(V === "v1" ? "left" : "right", () => 1);
    await step.waitFor("go");
    return V;
  }),
  breaks: durable({ input: any }, async (step) => {
    await step.do("one", (ctx) => note(ctx, "one on " + V));
    if (V === "v1") throw new Error("a mistake in the code between the Steps");
    return V;
  }),
  short: durable({ input: any }, (step) => step.do("asks", { retries: { limit: V === "v1" ? 0 : 1, delay: 1 } }, (ctx) => {
    if (V === "v1" || ctx.step.attempt < 2) throw new Error("only a second try gets there");
    return V;
  })),
  slow: durable({ input: any, moves: true }, async (step) => {
    await step.do("slow", async (ctx) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await note(ctx, "slow on " + V); });
    await step.do("next", (ctx) => note(ctx, "next on " + V));
  }),
  ${v === "v1" ? 'gone: durable({ input: any }, (step) => step.waitFor("go")),' : ""}
};
export default app(functions);
${last}`;
const V1 = { "index.ts": index("v1"), ...TABLES };
const V2 = { "index.ts": index("v2"), ...TABLES };

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
beforeEach(async () => {
  a = await executionsApp(sandbox, V1);
  // Others use it, so a Version waits for its owner's word.
  await a.f.db.insert(schema.workspaceAppAudience).values({ orgId: a.app.orgId, appId: a.app.id, level: "use" });
});
afterEach(() => a.close());

const submit = async (files: Record<string, string>, number = 2) => {
  const kept = await a.submit(files, number - 1);
  expect(kept).toMatchObject({ ok: true, live: false });
};
const goLive = async (version = 2, moving?: AppMoving, live = 1) =>
  expect(await makeVersionLive(a.deps, a.asking, { version, live, moving })).toBeNull();
const go = async (name: string, id: string) => {
  await a.call("send", { name, id, event: "go" });
  await a.settle();
};
const versionOf = async (id: string) => {
  const { versionId } = await a.row(id);
  const [row] = await a.f.db
    .select({ number: schema.workspaceAppVersions.number })
    .from(schema.workspaceAppVersions)
    .where(eq(schema.workspaceAppVersions.id, versionId));
  return row?.number;
};

describe("a new Version goes live", () => {
  test("what is in flight stays on its own, or moves with its next Step, as its function says", async () => {
    const [stays, goes] = [await a.start("stays"), await a.start("goes")];
    await a.settle();
    await submit(V2);
    expect(await appVersionPage(a.deps, a.asking, 2)).toMatchObject({
      executions: [
        { name: "goes", count: 1, halted: 0, moves: true },
        { name: "stays", count: 1, halted: 0, moves: false },
      ],
    });
    await goLive();
    await go("stays", stays);
    await go("goes", goes);
    expect((await a.row(stays)).result).toBe("v1");
    expect((await a.row(goes)).result).toBe("v2");
    expect(await a.notes()).toEqual(["one on v1", "one on v1", "two on v1", "two on v2"]);
    expect((await appVersionPage(a.deps, a.asking, 2)).executions).toEqual([]);
  });

  test("its owner chooses otherwise for this once, and a function that is gone can't move", async () => {
    const [stays, goes, gone] = [await a.start("stays"), await a.start("goes"), await a.start("gone")];
    await a.settle();
    await submit(V2);
    expect((await appVersionPage(a.deps, a.asking, 2)).executions[1]).toEqual({
      ...{ name: "gone", count: 1, halted: 0, moves: null },
    });
    await goLive(2, { stays: true, goes: false, gone: true });
    for (const [name, id] of Object.entries({ stays, goes })) await go(name, id);
    expect(await Promise.all([stays, goes, gone].map(versionOf))).toEqual([2, 1, 1]);
    expect(await a.states([stays, goes, gone])).toEqual(["done", "done", "waiting"]);
  });

  test("the choice holds where App migrations run first", async () => {
    const stays = await a.start("stays");
    await a.settle();
    await submit({ ...V2, "migrations/0002_more.sql": "alter table notes add column more text;" });
    await goLive(2, { stays: true });
    await go("stays", stays);
    expect(await versionOf(stays)).toBe(2);
  });

  test("going back before the next Step takes the move back", async () => {
    const [goes, stays] = [await a.start("goes"), await a.start("stays")];
    await a.settle();
    await submit(V2);
    await goLive(2, { stays: true });
    // The first Version again, and then one that has them stay where they are.
    await goLive(1, undefined, 2);
    await go("goes", goes);
    expect(await a.row(goes)).toMatchObject({ state: "done", result: "v1" });
    await goLive(2, { stays: true }, 1);
    await submit({ ...V1, "index.ts": index("v3") }, 3);
    await goLive(3, undefined, 2);
    await go("stays", stays);
    expect(await a.row(stays)).toMatchObject({ state: "done", result: "v1" });
  });

  test("a Step that runs meanwhile ends where it is, and the next one is the new Version's", async () => {
    const id = await a.start("slow");
    const working = a.settle();
    await a.running(id);
    await submit(V2);
    await goLive();
    await working;
    await a.settle();
    expect(await a.notes()).toEqual(["slow on v1", "next on v2"]);
  });

  test("one whose Steps no longer fit is Halted, and put back on its old Version it goes on", async () => {
    const id = await a.start("turns");
    await a.settle();
    await submit(V2);
    await goLive();
    await go("turns", id);
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "another_path", op: "left" } });
    // Tried again as it is, it is Halted again.
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id } });
    await a.settle();
    expect((await a.row(id)).state).toBe("halted");
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id }, on: "before" });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "done", result: "v1", movedFromId: null });
  });

  test("an old Version stays built for as long as something is on it, or may be put back on it", async () => {
    const [stays, turns] = [await a.start("stays"), await a.start("turns")];
    await a.settle();
    // So many newer ones that nothing but its executions keeps the first.
    for (let number = 2; number < 8; number++) {
      await submit({ ...V1, "index.ts": index("v2", `// ${number}`) }, number);
      if (number === 2) await goLive();
    }
    await go("turns", turns);
    expect((await a.row(turns)).halt).toMatchObject({ why: "another_path" });
    await decideExecutions(a.executions.deps, a.asking, { act: "cancel", which: { id: stays } });
    const built = async () => {
      await a.f.db.update(schema.workspaceAppVersions).set({ neededUntil: null });
      await pruneBuilds(a.deps, (_, error) => {
        throw error;
      });
      return (await appVersionPage(a.deps, a.asking, 1)).built;
    };
    expect(await built()).toBe(true);
    await decideExecutions(a.executions.deps, a.asking, { act: "cancel", which: { id: turns } });
    expect(await built()).toBe(false);
  }, 60_000);
});

describe("retried on the current Version", () => {
  const haltTwo = async () => {
    const ids = [await a.start("stays", { fails: true }), await a.start("stays", { fails: true })];
    await a.settle();
    expect(await a.states(ids)).toEqual(["halted", "halted"]);
    await submit(V2);
    await goLive();
    return ids;
  };

  test("all that Halted on one Step go on with the code that mends it", async () => {
    const ids = await haltTwo();
    const on = { name: "stays", why: "step_failed" as const, op: "asks" };
    expect(await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: on, on: "current" })).toEqual({
      count: 2,
    });
    await a.settle();
    expect(await a.states(ids)).toEqual(["waiting", "waiting"]);
    expect(await a.notes()).toEqual(["one on v1", "one on v1", "asked on v2", "asked on v2"]);
  });

  test("one whose code failed between its Steps goes on past them", async () => {
    const id = await a.start("breaks");
    await a.settle();
    expect((await a.row(id)).halt).toMatchObject({ why: "body_failed" });
    await submit(V2);
    await goLive();
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id }, on: "current" });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "done", result: "v2" });
    expect(await a.notes()).toEqual(["one on v1"]);
  });

  test("how often a Step is tried is what the code that mends it says", async () => {
    const id = await a.start("short");
    await a.settle();
    expect((await a.row(id)).halt).toMatchObject({ why: "step_failed" });
    await submit(V2);
    await goLive();
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id }, on: "current" });
    await a.settle();
    a.later(1000);
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "done", result: "v2" });
  });

  test("on their own Version they are Halted again", async () => {
    const [id = ""] = await haltTwo();
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id } });
    await a.settle();
    expect(await a.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed", op: "asks" } });
  });

  test("one whose own code is lost goes on with the current one alone", async () => {
    const id = await a.start("stays");
    await a.settle();
    await submit(V2);
    await goLive();
    // What it shares with the live one stays.
    const files = rowsOf<{ key: string }>(
      await a.f.db.execute(sql`select f.blob_key as key from workspace_app_files f where not exists (
        select 1 from workspace_app_version_files h join workspace_apps a on a.live_version_id = h.version_id
        where h.file_id = f.id)`),
    );
    const store = await a.deps.blobs.forConfig(a.app.orgId, null);
    for (const { key } of files) await store.delete(key);
    await checkAppFiles({ ...a.deps, haltOn: a.executions.haltOn }, a.app);
    expect((await a.row(id)).halt).toMatchObject({ why: "files_lost" });
    await expect(decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id } })).rejects.toMatchObject({
      code: "workspace_app.version_unfit",
    });
    await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id }, on: "current" });
    await go("stays", id);
    expect(await a.row(id)).toMatchObject({ state: "done", result: "v2" });
  });
});
