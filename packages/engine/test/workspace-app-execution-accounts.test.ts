/** What an app is given of its accounts, in an execution of it that stops (ADR 0405 §6, ADR 0408 §3, §7). */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  appExecution,
  appExecutionStep,
  appExecutionSteps,
  connectAppAccount,
  decideExecutions,
  listAppAccounts,
  tellOfHaltedNow,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";

const SECRET = "sign-with-this";
const INDEX = `${PRELUDE.replace("{ AppError,", "{ account, secret, secrets, AppError,").replace(
  'language: "en",',
  'language: "en", accounts: { shop },',
)}
const once = { retries: { limit: 0 } };
const key = async (ctx: Any) => (await ctx.accounts.shop.get()).fields?.signing ?? (await ctx.accounts.shop.get()).signing;
const functions = {
  throws: durable({ input: any }, (step) => step.do("asks", once, async (ctx) => { throw new Error("no luck with " + (await key(ctx))); })),
  refuses: durable({ input: any }, (step) => step.do("asks", once, async (ctx) => { const said = await key(ctx); throw new AppError(said, "no luck with " + said); })),
  names: durable({ input: any }, async (step) => {
    const said = await step.do("reads", key);
    await step.do("ask with " + said, once, () => { throw new AppError("closed", "It is closed"); });
  }),
  strays: durable({ input: any }, async (step) => {
    const said = await step.do("reads", key);
    throw new Error("no luck with " + said);
  }),
  tidies: durable({ input: any, cleanup: async (ctx: Any) => { throw new AppError("odd", "no luck with " + (await key(ctx))); } },
    (step) => step.waitFor("go")),
  uses: durable({ input: any }, (step) => step.do("asks", once, async (ctx) => { await key(ctx); return "used"; })),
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
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES });
  await connect(null);
});
afterEach(() => a.close());

const connect = (over: string | null) =>
  connectAppAccount(a.deps, a.asking, "shop", { over, unchecked: true, fields: { signing: { value: SECRET } } });
const told = async () => {
  await tellOfHaltedNow({ db: a.f.db, pubsub: a.f.pubsub, now: a.now }, a.app);
  return a.f.db.select().from(schema.notifications).where(eq(schema.notifications.kind, "workspace_app_halted"));
};

test("whatever a Step or a body fails with, what is kept and told of it holds no secret", async () => {
  const ids = [await a.start("throws"), await a.start("refuses"), await a.start("names"), await a.start("strays")];
  await a.settle();
  const halts = await Promise.all(ids.map(async (id) => (await a.row(id)).halt));
  expect(halts).toMatchObject([
    { why: "step_failed", error: { message: expect.stringContaining("no luck with •••") } },
    { why: "step_failed", error: { appCode: "•••", message: "no luck with •••" } },
    { why: "step_failed", op: "ask with •••" },
    { why: "body_failed", error: { message: expect.stringContaining("no luck with •••") } },
  ]);
  const errors = (await Promise.all(ids.map(a.stepRows))).flat().map(({ error, tries }) => ({ error, tries }));
  const rows = await told();
  expect(rows).toHaveLength(4);
  expect(JSON.stringify([halts, errors, rows])).not.toContain(SECRET);
  // All that Halted on that Step are still found by the name the notice gives.
  const which = { name: "names", why: "step_failed" as const, op: "ask with •••" };
  expect(await decideExecutions(a.executions.deps, a.asking, { act: "retry", which })).toEqual({ count: 1 });
  await a.settle();
  expect((await a.row(ids[2] as string)).halt).toMatchObject({ why: "step_failed", op: "ask with •••" });
});

test("nor does what a clean-up fails with", async () => {
  const id = await a.start("tidies");
  await a.settle();
  await decideExecutions(a.executions.deps, a.asking, { act: "cancel", which: { id } });
  await a.settle();
  const cleanup = (await a.stepRows(id)).at(-1);
  expect(cleanup).toMatchObject({ kind: "cleanup", state: "failed", error: { message: "no luck with •••" } });
  expect(JSON.stringify(cleanup)).not.toContain(SECRET);
});

test("one that Halted on an account to reconnect goes on once that is done and it is tried again", async () => {
  await a.f.db.update(schema.workspaceAppAccounts).set({ broken: "app" });
  const id = await a.start("uses");
  await a.settle();
  expect((await a.row(id)).halt).toMatchObject({ why: "step_failed", error: { code: "needs_reconnect" } });
  const [shop] = await listAppAccounts(a.f.db, a.asking);
  await connect(shop?.form?.over ?? null);
  await decideExecutions(a.executions.deps, a.asking, { act: "retry", which: { id } });
  await a.settle();
  expect(await a.row(id)).toMatchObject({ state: "done", result: "used" });
});

test("nor does what a person reads of what its Steps were given and answered", async () => {
  const id = await a.start("names", { with: SECRET });
  await a.settle();
  const deps = { db: a.f.db, accounts: a.executions.deps.accounts };
  const { steps } = await appExecutionSteps(deps, a.asking, id, {});
  const read = [
    await appExecution(deps, a.asking, id),
    steps,
    ...(await Promise.all(steps.map((step) => appExecutionStep(deps, a.asking, { execution: id, step: step.id })))),
  ];
  // The code itself goes on with what it was given.
  expect((await a.stepRows(id))[0]?.result).toContain(SECRET);
  expect(JSON.stringify(read)).not.toContain(SECRET);
  expect(read).toMatchObject([
    { input: { text: '{"with":"•••"}' } },
    [{ name: "reads" }, { name: "ask with •••" }],
    { result: { text: '"•••"' } },
    { name: "ask with •••" },
  ]);
});
