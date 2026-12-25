/** What an app's code may do with the sign-ins it holds by keys of its own (ADR 0408 §8), and what it is kept to. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { appAccess, changeAppAccess, connectAppAccount } from "../src/index";
import { executionsSandbox } from "./executions-app";
import { type HeldApp, heldApp, type PhoneService, phoneService } from "./held-app";

const appWith = (
  phone: string,
) => `import { account, AppError, defineApp, held, mutation, query, secret, secrets, z } from "@agenteschat/app";
type Any = any;
export default defineApp({ name: "Phones", description: "The phones of a team", language: "en",
  accounts: {
    mail: account({ scope: "app", hosts: ["mail.example.com"], auth: secrets({ key: secret({ label: "Key" }) }) }),
    phone: account({ scope: "app", hosts: ["phones.example.com"], ${phone} }),
  },
  tools: {
    heard: query({ description: "What it heard", input: z.object({}) }, async (ctx: Any) =>
      (await ctx.sql.exec("select what from heard order by id")).rows.map(({ what }: Any) => what)),
    list: query({ description: "Its phones", input: z.object({}) }, (ctx: Any) => ctx.accounts.phone.list()),
    pair: mutation({ description: "Pairs one", input: z.object({ key: z.string(), as: z.string() }) },
      (ctx: Any, { key, as }) => ctx.accounts.phone.connected(key, { as })),
    drop: mutation({ description: "Drops one", input: z.object({ key: z.string() }) }, (ctx: Any, { key }) => ctx.accounts.phone.remove(key)),
    dead: mutation({ description: "Says one is over", input: z.object({ key: z.string() }) },
      (ctx: Any, { key }) => ctx.accounts.phone.needsReconnect(key, "The phone is gone")),
  },
});
`;
const HOLDS = `many: true, auth: held(), reconnectAt: "/phones", onChange: async (ctx: Any, { key, state }: Any) => {
  if (key === "stuck" && state === "removed") throw new AppError("stuck", "It never answers");
  await ctx.sql.exec("insert into heard (what) values ($1)", key + " " + state);
}`;
const TABLE = {
  "migrations/0001_heard.sql":
    "create table heard (id bigint generated always as identity primary key, what text not null);",
};
const { workspaceAppAccounts: accounts, notifications } = schema;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let service: PhoneService;
let h: HeldApp;
const opens = async (phone: string) => {
  h = await heldApp(sandbox, { index: appWith(phone), ...TABLE }, service);
};
beforeEach(() => {
  service = phoneService();
});
afterEach(async () => {
  await h.close();
  service.stop();
});
const heard = async () => {
  await h.settle();
  return h.call("heard");
};
const refused = (call: Promise<unknown>) =>
  call.then(
    () => null,
    ({ failure }) => ({ code: failure?.code, what: failure?.what }),
  );

describe("the sign-ins an app holds by keys of its own", () => {
  beforeEach(() => opens(HOLDS));

  test("are listed to its code as they stand, and one it has no more use for is gone, once", async () => {
    await h.call("pair", { key: "sales", as: "+1 555 0100" });
    await h.call("pair", { key: "support", as: "+1 555 0101" });
    await h.call("dead", { key: "support" });
    expect(await h.call("list")).toEqual([
      { key: "sales", state: "connected" },
      { key: "support", state: "needs_reconnect" },
    ]);
    await h.call("drop", { key: "sales" });
    await h.call("drop", { key: "sales" });
    expect(await h.call("list")).toEqual([{ key: "support", state: "needs_reconnect" }]);
    expect((await heard()).filter((what: string) => what.startsWith("sales"))).toEqual([
      "sales connected",
      "sales removed",
    ]);
  });

  test("need a key that people can read, and room among the ones there are", async () => {
    // A mistake of its own code, and one that a person's typing may bring about.
    for (const key of ["", "  "])
      expect(await refused(h.call("pair", { key, as: "A phone" }))).toMatchObject({ code: "failed" });
    const long = refused(h.call("pair", { key: "k".repeat(201), as: "A phone" }));
    expect(await long).toEqual({ code: "limit_reached", what: "account_key" });
    expect(await h.call("list")).toEqual([]);
    await h.call("pair", { key: "sales", as: "+1 555 0100" });
    const row = { orgId: h.app.orgId, appId: h.app.id, revision: "00000000-0000-4000-8000-000000000000" };
    const rows = (account: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...row, account, key: `${i}`, connectedAt: new Date() }));
    await h.f.db.insert(accounts).values(rows("phone", 1999));
    const full = { code: "limit_reached", what: "accounts" };
    expect(await refused(h.call("pair", { key: "one more", as: "A phone" }))).toEqual(full);
    // The ones there are go on.
    await h.call("pair", { key: "sales", as: "+1 555 0109" });
    expect(await h.account("sales")).toMatchObject({ connectedAs: "+1 555 0109" });
    // As many as an app may keep, whichever collections they are of.
    await h.f.db.delete(accounts).where(eq(accounts.account, "phone"));
    await h.f.db.insert(accounts).values(rows("another", 2500));
    await h.f.db.insert(accounts).values(rows("a third", 2500));
    expect(await refused(h.call("pair", { key: "one more", as: "A phone" }))).toEqual(full);
  });

  test("are none of the app's once nobody lets it hold them", async () => {
    await h.call("pair", { key: "sales", as: "+1 555 0100" });
    await changeAppAccess(h.deps, h.asking, { changes: [], accountsOut: ["phone"] });
    expect(await refused(h.call("pair", { key: "sales", as: "+1 555 0100" }))).toEqual({
      code: "not_bound",
      what: "phone",
    });
    expect(await h.account("sales")).toBeUndefined();
  });

  test("say whom they are connected as with no secret of another account", async () => {
    const value = "a-long-key-of-the-mail";
    await connectAppAccount(h.deps, h.asking, "mail", { over: null, fields: { key: { value } } });
    // The code of an account that is filled in never reads the key; one that knows it all the same can't show it.
    await h.call("pair", { key: "sales", as: `Ana ${value}\u0000\n ok` });
    const { connectedAs } = (await h.account("sales")) ?? {};
    expect(connectedAs).toContain("Ana ");
    expect(connectedAs).not.toContain(value);
    expect(connectedAs).not.toMatch(/\n|\0/);
  });

  test("a log-out its code never took is let go of after 30 days, and somebody is told", async () => {
    await h.call("pair", { key: "stuck", as: "+1 555 0100" });
    await h.settle();
    await h.call("drop", { key: "stuck" });
    for (const wait of [0, 10, 60, 5 * 60, 15 * 60]) {
      h.later(wait * 1000);
      await h.settle();
    }
    expect(await h.changesLeft()).toMatchObject([{ state: "removed", key: "stuck" }]);
    const day = 86_400_000;
    // Its owner is reminded first, and has a day.
    await h.f.db.update(schema.workspaceAppAccountChanges).set({ remindedAt: h.now() });
    h.later(29 * day);
    await h.changes.sweep();
    expect(await h.changesLeft()).toHaveLength(1);
    h.later(2 * day);
    await h.changes.sweep();
    await h.settle();
    expect(await h.changesLeft()).toEqual([]);
    const over = await h.f.db.select().from(notifications).where(eq(notifications.kind, "workspace_app_halted_over"));
    expect(over).toMatchObject([{ userId: h.f.owner.id, latest: { account: "phone" } }]);
  });
});

test("an account that a later Version signs in to by itself is asked for anew", async () => {
  await opens('auth: secrets({ key: secret({ label: "Key" }) })');
  await connectAppAccount(h.deps, h.asking, "phone", { over: null, fields: { key: { value: "a-key-of-the-phone" } } });
  const single = appWith('auth: held(), reconnectAt: "/phone"');
  const kept = await h.submit(
    { "index.ts": single.replace("connected(key, { as })", "connected({ as })"), ...TABLE },
    1,
  );
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  expect(kept.live).toBe(false);
  const { request } = await appAccess(h.f.db, h.asking);
  expect(request?.pieces).toMatchObject([{ kind: "account", account: "phone", held: true }]);
});
