/** One client's documents, from the portals to the draft, and everything that gets in the way. */
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { executionsSandbox } from "./executions-app";
import { DAY, type ProcessApp, processApp } from "./regulatory-process-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let p: ProcessApp;
beforeEach(async () => {
  p = await processApp(sandbox);
});
afterEach(() => p?.close());

test("a client's documents are collected and packed, and an email with them waits as a draft", async () => {
  await p.lendMail();
  await p.client({ id: "alder" });
  const { month } = await p.call("months.start");
  await p.pass(DAY);
  expect(await p.papers("alder", month)).toEqual({ revenue: "got: itself", city: "got: itself", fund: "got: itself" });
  expect(await p.open("alder", month)).toMatchObject({ state: "done", draftedBy: p.owner, isAttached: true });
  expect(p.mail.drafts).toHaveLength(1);
});
