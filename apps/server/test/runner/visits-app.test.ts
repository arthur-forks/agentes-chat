/**
 * The Building guide's app that drives a browser (ADR 0411), whole: its own code in a Durable execution, the server's side,
 * the runner that a computer has, a real Chrome and a site over TLS. Only the socket between server and runner isn't there.
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { connectAppAccount } from "@agenteschat/engine";
import { makeCertificate, packCertificate } from "../../../../packages/engine/test/certificate-files";
import { executionsSandbox } from "../../../../packages/engine/test/executions-app";
import { handOffsApp } from "../../../../packages/engine/test/hand-offs-app";
import { guideOf, type StandIn, SYSTEM, visitsApp } from "../../../../packages/engine/test/visits-app";
import { type App, runnerOf } from "./visit-runner";
import { canShowCertificates, canVisit, html, serveCertificateSites, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const PAID = [
  { id: "41", what: "Forty lamps", total: "R$ 1.912,00" },
  { id: "42", what: "Two chairs", total: "R$ 310,00" },
];
const asked: string[] = [];
const INVOICE = "%PDF-1.7\nForty lamps, R$ 1.912,00\n%%EOF";
/** Each that a client sent. */
const receipts: string[] = [];
/** Whether the shop wants to see a person before it shows a statement. */
let asksForPerson = false;
/** The password of each sign-in. */
const signIns: string[] = [];
/** The city's, which ask whoever comes for a certificate. */
const city = canShowCertificates ? serveCertificateSites() : undefined;
const sites = canVisit
  ? serveSites(
      {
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
            : asksForPerson
              ? html(
                  `<form action="/person"><button id="captcha" style="position:fixed;inset:0">I am a person</button></form>`,
                )
              : html(`<form method="post" action="/sign-in"><input name="user"><input type="password" name="password">
              <button>Sign in</button></form>`),
        "/person": () => html(`<p id="statement">For you alone: 31</p>`),
        "/sign-in": async (request) => {
          const form = await request.formData();
          signIns.push(String(form.get("password")));
          const said = `Hello ${form.get("user")}, your password is ${form.get("password")}`;
          return html(`<p id="statement">${said}</p>`, { "set-cookie": "in=ana; Path=/; Secure; Max-Age=86400" });
        },
        "/months/2026-11": () =>
          html(`<h1>November</h1><a href="/invoice?of=2026-11">Invoice</a><form method="post" action="/receipts"
          enctype="multipart/form-data"><input type="file" name="receipt"><button>Send</button></form>`),
        // The site shows it, as a PDF is.
        "/invoice": () => new Response(INVOICE, { headers: { "content-type": "application/pdf" } }),
        "/receipts": async (request) => {
          const receipt = (await request.formData()).get("receipt") as unknown as File;
          receipts.push(`${receipt.name}: ${await receipt.text()}`);
          return html(`<p id="received">Thank you</p>`);
        },
      },
      undefined,
      city,
    )
  : null;
const sandbox = executionsSandbox();
const over: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of over.splice(0).reverse()) await end();
});
afterAll(() => Promise.all([sites?.stop(), city?.stop(), sandbox.close()]));

const computer = (appOf?: () => App, more?: { shows?: boolean }) => runnerOf(sites, over, appOf, more);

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

test.skipIf(!canVisit)(
  "the guide's papers of a month go from the site to the app's files, and one of the app's to the site",
  async () => {
    const [month] = await guideOf("const month");
    const index = `import { defineApp, durable, mutation, need, z } from "@agenteschat/app";
${month}
const asked = z.object({ client: z.string(), month: z.string() });
export default defineApp({
  name: "Papers", description: "Sends each month's papers.", language: "en",
  needs: { shop: need.browser({ label: "Sends each month's papers", sites: ["shop.example.com"] }) },
  durable: { month },
  tools: {
    begin: mutation({ description: "Sends a month's", input: asked }, async (ctx, { client, month }) => {
      await ctx.files.write(client + "/" + month + "/receipt.pdf", "paid");
      return (await ctx.durable.month.start({ client, month })).id;
    }),
    kept: mutation({ description: "What there is", input: z.object({}) }, async (ctx) =>
      Promise.all((await ctx.files.list("")).files.map(async ({ path, type }) =>
        [path, type, type === "application/pdf" ? await (await ctx.files.read(path)).text() : ""]))),
  },
});
`;
    const its = computer(() => app);
    const app: App = await visitsApp(sandbox, { files: { "index.ts": index }, computer: its });
    over.push(app.close);
    const id = (await app.call("begin", { client: "ana", month: "2026-11" })) as string;
    await app.settle();
    await app.visits.settled();
    const { state, result, halt } = await app.row(id);
    expect([state, halt]).toEqual(["done", null]);
    expect(result).toEqual([
      { path: "ana/2026-11/invoice.pdf", size: INVOICE.length },
      { path: "ana/2026-11/proof.png", size: expect.any(Number) },
    ]);
    expect(receipts).toEqual(["receipt.pdf: paid"]);
    expect(await app.call("kept")).toEqual([
      ["ana/2026-11/invoice.pdf", "application/pdf", INVOICE],
      ["ana/2026-11/proof.png", "image/png", ""],
      ["ana/2026-11/receipt.pdf", expect.any(String), expect.any(String)],
    ]);
    expect(its.filesLeft()).toEqual([]);
  },
);

test.skipIf(!canVisit)(
  "the guide's captcha is pressed by a person, and the code reads on in that very page",
  async () => {
    const [statement] = await guideOf("const statement");
    const index = `import { defineApp, durable, mutation, need, z } from "@agenteschat/app";
${statement}
export default defineApp({
  name: "Statements", description: "Reads each client's statement.", language: "en",
  needs: {
    shop: need.browser({ label: "Reads each client's statement", sites: ["shop.example.com"] }),
    desk: need.channel({ label: "Solves captchas", post: true }),
  },
  durable: { statement },
  tools: { read: mutation({ description: "Reads one", input: z.object({ client: z.string() }) }, async (ctx, { client }) =>
    (await ctx.durable.statement.start({ client })).id) },
});
`;
    asksForPerson = true;
    over.push(async () => {
      asksForPerson = false;
    });
    const { a, ana, people, by, settle } = await handOffsApp(sandbox, computer() as unknown as StandIn, {
      files: { "index.ts": index },
    });
    over.push(a.close);
    const id = (await a.call("read", { client: "rui" })) as string;
    await settle();
    const their = await by(id, ana);
    await people.take(their);
    const seen = await people.look(their);
    expect(seen).toMatchObject({ look: { host: "shop.example.com" } });
    const press = { kind: "mouse", x: 40, y: 40, button: "left", clickCount: 1 } as const;
    await people.use(their, {
      events: [
        { ...press, type: "mousePressed" },
        { ...press, type: "mouseReleased" },
      ],
    });
    await people.end(their, "done");
    await settle();
    const { state, result, halt } = await a.row(id);
    expect([state, halt]).toEqual(["done", null]);
    expect(result).toEqual({ read: "For you alone: 31", status: "done" });
  },
);

test.skipIf(!canShowCertificates)(
  "the guide's notices are read as each client, by a certificate or a password that its code never has",
  async () => {
    const [notices] = await guideOf("const notices");
    const input = "z.object({ client: z.string() })";
    const index = `import { account, certificate, defineApp, durable, mutation, need, plain, secret, secrets, z } from "@agenteschat/app";
${notices}
const signs = durable({ input: ${input} }, (step, { client }) =>
  step.do("sign in", async (ctx) => {
    const visit = await ctx.needs.city.open({ account: "city", key: client });
    await visit.goto("https://shop.example.com/statement");
    await visit.fillSecret('input[name="user"]', "user");
    await visit.fillSecret('input[name="password"]', "password");
    await visit.click({ role: "button", name: "Sign in" });
    return visit.text("#statement");
  }));
export default defineApp({
  name: "Notices", description: "Reads each client's notices.", language: "en",
  needs: { city: need.browser({ label: "Reads each client's notices", sites: ["tax.example.org", "shop.example.com"] }) },
  accounts: { city: account({ scope: "app", many: true, hosts: ["*.example.org", "shop.example.com"], auth: secrets({
    user: plain({ label: "User" }), password: secret({ label: "Password" }), company: certificate({ label: "Certificate" }) }) }) },
  durable: { notices, signs },
  tools: {
    read: mutation({ description: "Reads one's", input: ${input} }, async (ctx, { client }) => (await ctx.durable.notices.start({ client })).id),
    signs: mutation({ description: "Signs one in", input: ${input} }, async (ctx, { client }) => (await ctx.durable.signs.start({ client })).id),
  },
});
`;
    const its = computer(undefined, { shows: true });
    const app = await visitsApp(sandbox, { files: { "index.ts": index }, computer: its, on: SYSTEM });
    over.push(app.close);
    const clients = { ana: "Ana Prado Ltda:11222333000181", rui: "Rui Example" };
    for (const [key, name] of Object.entries(clients)) {
      const file = packCertificate(makeCertificate({ name: `/C=BR/CN=${name}` }), { password: "x" });
      const fields = {
        ...{ user: { value: `${key}.prado` }, password: { value: `the password of ${key}` } },
        company: { file, password: "x" },
      };
      await connectAppAccount(app.deps, app.asking, "city", { over: null, unchecked: true, key, fields });
    }
    const of = async (tool: string, client: string) => {
      const id = (await app.call(tool, { client })) as string;
      await app.settle();
      await app.visits.settled();
      const { state, result, halt } = await app.row(id);
      return state === "done" ? result : { state, halt };
    };
    for (const [key, name] of Object.entries(clients)) expect(await of("read", key)).toBe(name);
    signIns.splice(0);
    expect(await of("signs", "rui")).toBe("Hello •••, your password is •••");
    expect(await of("signs", "ana")).toBe("Hello •••, your password is •••");
    expect(signIns).toEqual(["the password of rui", "the password of ana"]);
    expect([its.storesLeft(), its.filesLeft()]).toEqual([[], []]);
  },
);
