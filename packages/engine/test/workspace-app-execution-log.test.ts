/** What is kept of an app's executions: what they logged and changed, and for how long (ADR 0405 §10). */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { asc, eq, schema } from "@agenteschat/db";
import { connectAppAccount } from "../src/index";
import { DAY, type ExecutionsApp, executionsApp, executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";

const SECRET = "sign-with-this";
const ADDRESS = `https://chat.example.com/api/app-hooks/${"a".repeat(43)}/orders`;
const INDEX = `${PRELUDE.replace("{ AppError,", "{ account, secret, secrets, AppError,").replace(
  'language: "en",',
  'language: "en", accounts: { shop },',
)}
const once = { retries: { limit: 0 } };
const key = async (ctx: Any) => (await ctx.accounts.shop.get()).fields?.signing ?? (await ctx.accounts.shop.get()).signing;
const functions = {
  writes: durable({ input: any }, async (step) => {
    console.log("a body's line");
    await step.do("adds", { retries: { limit: 1, delay: "1 second" } }, async (ctx) => {
      await note(ctx, "one");
      await ctx.sql.exec("insert into notes (what) select 'more' from generate_series(1, 3)");
      await ctx.sql.exec("update notes set what = 'none' where what = 'no such note'");
      console.warn("written, try", ctx.step.attempt);
      if (ctx.step.attempt === 1) throw new Error("again");
      await ctx.sql.exec("with gone as (delete from notes where what = 'more' returning what) insert into tags (what) select what from gone");
    });
    console.log("another of the body's");
    await step.do("reads", async (ctx) => (await ctx.sql.exec("select 1 from notes")).rows.length);
  }),
  tells: durable({ input: any }, (step) => step.do("tells", once, async (ctx) => {
    const said = await key(ctx);
    console.log("signed with", said, "at", "${ADDRESS}", "\\u0000");
    ctx.execution.describe({ title: "Signed with " + said, link: "/orders?key=" + said });
  })),
  begins: durable({ input: any }, (step) => step.do("begins", async (ctx) => {
    const said = await key(ctx);
    return ctx.durable.waits.startMany([{ input: 1, title: "First, " + said }, { input: 2 }, { input: 3, title: "Third\\nand last" }]);
  })),
  waits: durable({ input: any }, async (step) => { await step.waitFor("go"); return "went"; }),
  parent: durable({ input: any }, async (step) => {
    const child = await step.do("begins", (ctx) => of(ctx, "quick").start({}));
    await step.sleep("long", "60 days");
    return step.waitFor(child);
  }),
  quick: durable({ input: any }, (step) => step.do("quick", () => "the child's result")),
};
export default app(functions);
`.replace(
  "const app = (functions",
  `const shop = account({ scope: "app", hosts: ["api.example.com"], auth: secrets({ signing: secret({ label: "Key", readable: true }) }) });
const app = (functions`,
);

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
beforeEach(async () => {
  a = await executionsApp(sandbox, {
    "index.ts": INDEX,
    ...TABLES,
    "migrations/0002_tags.sql": "create table tags (what text not null);",
  });
  await connectAppAccount(a.deps, a.asking, "shop", {
    over: null,
    unchecked: true,
    fields: { signing: { value: SECRET } },
  });
});
afterEach(() => a.close());

const logs = schema.workspaceAppExecutionLogs;
async function logged(id: string) {
  await a.executions.settled();
  const rows = await a.f.db.select().from(logs).where(eq(logs.executionId, id)).orderBy(asc(logs.at), asc(logs.id));
  return rows.map(({ stepId, lines, changes, at }) => ({ stepId, at, changes, said: lines.map(({ text }) => text) }));
}

test("a try of a Step leaves what it logged and how many rows it changed in each table, the body what its newest pass logged", async () => {
  const id = await a.start("writes");
  await a.settle();
  a.later(MINUTE);
  await a.settle();
  const [step] = await a.stepRows(id);
  const rows = await logged(id);
  const [body, ...ofBody] = rows.filter(({ stepId }) => stepId === null);
  expect(ofBody).toEqual([]);
  expect(body?.said).toEqual(["a body's line", "another of the body's"]);
  const tries = rows.filter(({ stepId }) => stepId === step?.id);
  expect(tries.map(({ at }) => at.toISOString())).toEqual(step?.tries.map(({ at }) => at) ?? []);
  expect(tries).toMatchObject([
    // The second statement's rows with the first's, and nothing for the one that found none.
    { changes: { notes: 4 }, said: ["written, try 1", expect.stringContaining("again")] },
    // What the try before wrote isn't written again. Of a statement that writes two tables, nothing counts either.
    { changes: { notes: null, tags: null }, said: ["written, try 2"] },
  ]);
  // Nothing is kept of a try that neither logged nor wrote.
  expect(rows).toHaveLength(3);
});

test("what is kept of an execution's words holds no secret and no webhook's address", async () => {
  const [tells, begins] = [await a.start("tells"), await a.start("begins")];
  await a.settle();
  expect((await logged(tells))[0]?.said[0]).toStartWith(
    "signed with ••• at https://chat.example.com/api/app-hooks/•••",
  );
  expect(await a.row(tells)).toMatchObject({ title: "Signed with •••", link: "/orders?key=•••" });
  const { result } = await a.row(begins);
  const started = await Promise.all(result.map(({ id }: { id: string }) => a.row(id)));
  expect(started.map(({ title }) => title)).toEqual(["First, •••", null, "Third\nand last"]);
});

test("30 days after its end an execution's detail goes, and after a year the row, and its start key with it", async () => {
  const id = await a.start("writes", { n: 1 }, { key: "one", title: "The first" });
  const open = await a.start("waits", {}, { key: "open" });
  await a.settle();
  a.later(MINUTE);
  await a.settle();
  await a.executions.settled();
  const left = async () => ({ steps: (await a.stepRows(id)).length, logs: (await logged(id)).length });

  a.later(29 * DAY);
  await a.executions.forget();
  expect(await left()).toEqual({ steps: 2, logs: 3 });
  a.later(DAY + MINUTE);
  await a.executions.forget();
  expect(await left()).toEqual({ steps: 0, logs: 0 });
  expect(await a.row(id)).toMatchObject({
    state: "done",
    title: "The first",
    name: "writes",
    input: null,
    result: null,
  });
  // The app's own code reads it as one that ended with nothing.
  expect(await a.call("peek", { name: "writes", id })).toMatchObject({ state: "done", result: null });
  expect(await a.call("start", { name: "writes", input: { n: 1 }, options: { key: "one" } })).toEqual({
    id,
    started: false,
  });
  expect(await a.row(open)).toMatchObject({ state: "waiting", input: "{}" });

  a.later(340 * DAY);
  await a.executions.forget();
  expect(await a.call("peek", { name: "writes", id })).toBeNull();
  expect(await a.call("start", { name: "writes", input: { n: 1 }, options: { key: "one" } })).toMatchObject({
    started: true,
  });
});

test("what an execution in flight started is kept whole for it", async () => {
  const id = await a.start("parent");
  await a.settle();
  a.later(59 * DAY);
  await a.executions.forget();
  a.later(2 * DAY);
  await a.settle();
  expect(await a.row(id)).toMatchObject({ state: "done", result: { state: "done", result: "the child's result" } });
  await a.executions.forget();
  const quick = (await a.f.db.select().from(schema.workspaceAppExecutions)).find(({ name }) => name === "quick");
  expect(quick?.input).toBeNull();
});
