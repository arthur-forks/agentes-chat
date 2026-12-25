/**
 * The Building guide's app that drives a browser (ADR 0411), whole: its own code in a Durable execution, the server's side,
 * the runner that a computer has, a real Chrome and a site over TLS. Only the socket between server and runner isn't there.
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import path from "node:path";
import type { RunnerAccess } from "@agenteschat/adapters/machine-protocol";
import { schema } from "@agenteschat/db";
import { connectAppAccount, type MachineCaller, MachineRequestError } from "@agenteschat/engine";
import { executionsSandbox } from "../../../../packages/engine/test/executions-app";
import { visitsApp } from "../../../../packages/engine/test/visits-app";
import { BrowserManager } from "../../runner/browser";
import type { RunnerError } from "../../runner/errors";
import { handleRequest } from "../../runner/handlers";
import { Visits } from "../../runner/visits";
import { removeDirs, tempDir } from "./helpers";
import { CHROME, canVisit, html, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const PAID = [
  { id: "41", what: "Forty lamps", total: "R$ 1.912,00" },
  { id: "42", what: "Two chairs", total: "R$ 310,00" },
];
const asked: string[] = [];
/** The password of each sign-in. */
const signIns: string[] = [];
const sites = canVisit
  ? serveSites({
      "/": () =>
        html(`<form action="/orders"><input type="date" name="day">
          <select name="state"><option value="">Any<option value="paid">Paid</select><button>Search</button></form>`),
      "/orders": (request) => {
        asked.push(new URL(request.url).search);
        const rows = PAID.map(({ id, what, total }) => `<tr data-id="${id}"><td>${what}</td><td>${total}</td></tr>`);
        return html(`<table class="found"><tbody>${rows.join("")}</tbody></table>`);
      },
      "/statement": (request) =>
        request.headers.get("cookie")?.includes("in=ana")
          ? html(`<p id="statement">Nothing to pay</p>`)
          : html(`<form method="post" action="/sign-in"><input name="user"><input type="password" name="password">
              <button>Sign in</button></form>`),
      "/sign-in": async (request) => {
        const form = await request.formData();
        signIns.push(String(form.get("password")));
        const said = `Hello ${form.get("user")}, your password is ${form.get("password")}`;
        return html(`<p id="statement">${said}</p>`, { "set-cookie": "in=ana; Path=/; Secure; Max-Age=86400" });
      },
    })
  : null;
const sandbox = executionsSandbox();
const over: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of over.splice(0).reverse()) await end();
});
afterAll(() => Promise.all([sites?.stop(), sandbox.close()]));

/** A computer's runner, called as the server's hub does it. */
function computer(): Pick<MachineCaller, "call"> {
  const [home, ws] = [tempDir("runner-home-"), tempDir()];
  const browsers = new BrowserManager({
    ...{ home, log: () => {}, send: () => true, secret: async () => null, chrome: () => CHROME, maxSessions: 4 },
    startChrome: sites?.startChrome(),
  });
  const visits = new Visits({ home, log: () => {}, browsers, lookup: async () => [], isPublic: () => true });
  browsers.visits = visits;
  over.push(async () => {
    await Promise.all([visits.shutDown(), browsers.close()]);
    removeDirs([home, ws]);
  });
  const tools = { claude: false, codex: false, commands: false, apps: true };
  const context = {
    ...{ workspaceReal: ws, exec: true, token: "agm_x", secretsDir: path.join(home, "secrets") },
    ...{ browser: browsers, visits, access: () => ({ tools, folders: [] }) as RunnerAccess, paused: () => false },
  };
  return {
    call: async (_machine, request) =>
      handleRequest(context, request, { signal: new AbortController().signal, output: () => {} }).catch((error) => {
        throw new MachineRequestError((error as RunnerError).code, String(error));
      }) as never,
  };
}

test.skipIf(!canVisit)("the guide's own app fills the shop's form and keeps the table it reads", async () => {
  const guide = await Bun.file(new URL("../../../../packages/app/skills/visits.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  // As its schedule starts it, by a tool.
  const files = {
    "index.ts": index
      .replace(
        "  tools: {",
        `  tools: { read: mutation({ description: "Reads a day", input: z.object({ day: z.string() }) }, (ctx, { day }) => ctx.durable.read.start({ day })),`,
      )
      .replace("import { ", "import { mutation, "),
    "migrations/0001_orders.sql": tables,
  };
  const app = await visitsApp(sandbox, { files, computer: computer() });
  over.push(app.close);
  await app.call("read", { day: "2026-12-24" });
  await app.settle();
  expect(asked).toEqual(["?day=2026-12-24&state=paid"]);
  expect(await app.call("orders", { day: "2026-12-24" })).toEqual(PAID);
  await app.visits.settled();
  expect(await app.audited()).toHaveLength(1);
});

const PASSWORD = "Tr0ub4dor and three";

test.skipIf(!canVisit)(
  "the guide's sign-in signs each client in once, and its code never reads the password",
  async () => {
    const guide = await Bun.file(new URL("../../../../packages/app/skills/visits.md", import.meta.url)).text();
    const [, read = ""] = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)][1] ?? [];
    const index = `import { account, defineApp, durable, mutation, need, plain, secret, secrets, z } from "@agenteschat/app";
${read}
export default defineApp({
  name: "Statements", description: "Reads each client's statement.", language: "en",
  needs: { shop: need.browser({ label: "Reads each client's statement", sites: ["shop.example.com"] }) },
  accounts: { shop: account({ scope: "app", hosts: ["shop.example.com"],
    auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }) }) },
  durable: { read },
  tools: {
    read: mutation({ description: "Reads one", input: z.object({ client: z.string() }) }, async (ctx, { client }) => (await ctx.durable.read.start({ client })).id),
    left: mutation({ description: "A client left", input: z.object({ client: z.string() }) }, (ctx, { client }) => ctx.needs.shop.deleteProfile(client)),
  },
});
`;
    const app = await visitsApp(sandbox, { files: { "index.ts": index }, computer: computer() });
    over.push(app.close);
    await connectAppAccount(app.deps, app.asking, "shop", {
      ...{ over: null, unchecked: true, fields: { user: { value: "ana.prado" }, password: { value: PASSWORD } } },
    });
    const of = async (client: string) => {
      const id = (await app.call("read", { client })) as string;
      await app.settle();
      await app.visits.settled();
      const { state, result, halt } = await app.row(id);
      return state === "done" ? result : { state, halt };
    };
    const [first, later] = ["Hello •••, your password is •••", "Nothing to pay"];
    expect(await of("ana")).toBe(first);
    expect(await of("ana")).toBe(later);
    expect(signIns).toEqual([PASSWORD]);
    expect(await of("rui")).toBe(first);
    // Only that client's sign-in goes.
    await app.call("left", { client: "ana" });
    expect(await of("rui")).toBe(later);
    expect(await of("ana")).toBe(first);
    expect(signIns).toHaveLength(3);
    const everything = await Promise.all([
      app.f.db.select().from(schema.workspaceAppExecutionLogs),
      app.f.db.select().from(schema.workspaceAppExecutions),
      app.f.db.select().from(schema.auditLog),
    ]);
    expect(JSON.stringify(everything)).not.toContain(PASSWORD);
  },
);
