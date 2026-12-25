/**
 * The Building guide's app that drives a browser (ADR 0411), whole: its own code in a Durable execution, the server's side,
 * the runner that a computer has, a real Chrome and a site over TLS. Only the socket between server and runner isn't there.
 */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import path from "node:path";
import type { RunnerAccess } from "@agenteschat/adapters/machine-protocol";
import { type MachineCaller, MachineRequestError } from "@agenteschat/engine";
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
