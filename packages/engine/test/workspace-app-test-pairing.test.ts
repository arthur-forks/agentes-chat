/**
 * An account an app holds itself, in a test of a Version (ADR 0412 §6, §9): a person pairs on the page opened as a test, and
 * that pairing is the test's alone, for as long as the Listener that keeps it was given.
 */
import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppPageAsking,
  appPageNow,
  callFromPage,
  connectAppAccount,
  openTestPage,
  removeMember,
  runTestPairing,
  submitAppVersion,
  takeBackOwnAccount,
} from "../src/index";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { type HeldApp, heldApp, type PhoneService, phoneService } from "./held-app";
import { PHONES, PHONES_PAGE } from "./phones-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let service: PhoneService;
let h: HeldApp;
beforeEach(async () => {
  service = phoneService();
  h = await heldApp(sandbox, PHONES, service);
});
afterEach(async () => {
  await h.close();
  service.stop();
});

const { index, ...tables } = PHONES;
const NEXT: Record<string, string> = { "index.ts": `${index}\n// Another`, "page.tsx": PHONES_PAGE, ...tables };
/** The app's next Version, opened as a test. */
async function opened(userId = h.f.owner.id, its = NEXT): Promise<{ page: AppPageAsking; pairing: unknown }> {
  const files = source(its);
  const kept = await submitAppVersion(h.deps, {
    ...{ orgId: h.f.org.id, appId: h.app.id, base: 1, message: "Another", held: true, files },
    by: { userId },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const { app, test } = await openTestPage(h.deps, { ...h.asking, userId }, { version: kept.version.number });
  const page = { orgId: h.f.org.id, userId, app: app.id, played: { run: test?.run ?? undefined } };
  return { page, pairing: test?.pairing };
}
const call = async (page: AppPageAsking, tool: string, input: unknown = {}) => {
  const answer = await callFromPage(h.deps, page, { tool, input, watch: false });
  if (!answer.ok) throw new Error(JSON.stringify(answer.error));
  return answer.value as { id: string; code: string; phone: string | null }[];
};
const lines = (page: AppPageAsking) => {
  const { workspaceAppListeners: listeners } = schema;
  return h.f.db
    .select()
    .from(listeners)
    .where(and(eq(listeners.appId, page.app), eq(listeners.key, "sales")));
};
const pairing = async (page: AppPageAsking) => (await appPageNow(h.deps, page)).test?.pairing;

test("a phone is paired on the test's own page, for the test alone, and its Listener has 15 minutes", async () => {
  const { page, pairing: before } = await opened();
  expect(before).toEqual({ at: ["/phones"], until: null, startable: false });
  await call(page, "pair", { id: "sales" });
  await h.tick();
  await h.until(async () => Boolean((await call(page, "numbers"))[0]?.code), "a code");
  service.scan((await call(page, "numbers"))[0]?.code ?? "", "+1 555 0100");
  await h.until(async () => Boolean((await call(page, "numbers"))[0]?.phone), "the sign-in");
  expect(service.signedIn.size).toBe(1);
  expect(await h.call("numbers")).toEqual([]);

  const until = (await pairing(page))?.until?.getTime() ?? 0;
  expect(Math.round((until - h.now().getTime()) / MINUTE)).toBe(15);

  expect(await runTestPairing(h.deps, page, "stop")).toMatchObject({ until: null, startable: true });
  await h.until(async () => {
    await h.tick();
    return (await lines(page))[0]?.holder === null;
  }, "its end");
  h.later(MINUTE);
  const again = await runTestPairing(h.deps, page, "start");
  expect(again.startable).toBe(false);
  expect(again.until?.getTime()).toBeGreaterThan(until);
  // The phone is still paired there: nobody scans anything again.
  await h.tick();
  await h.until(async () => Boolean((await lines(page))[0]?.upAt), "it to run");
  expect((await call(page, "numbers"))[0]?.phone).toBe("+1 555 0100");
});

const PLAIN = "export default function Page() {\n  return <p>Mine</p>;\n}\n";
const OWN = `import { account, defineApp, held, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Phones", description: "Everyone's own phone", language: "en",
  accounts: { mine: account({ scope: "person", hosts: ["phones.example.com"], auth: held(), reconnectAt: "/me" }) },
  tools: {
    pair: mutation({ description: "Pairs mine", input: z.object({ id: z.string() }) }, (ctx, { id }) => ctx.accounts.mine.connected({ as: id })),
    numbers: query({ description: "Whether mine is", input: z.object({}) }, async (ctx) => { await ctx.accounts.mine.get(); return "paired"; }),
  },
});
`;
test("a person's own is paired in a test once they lent it to the app, which has its own of theirs still", async () => {
  await h.close();
  h = await heldApp(sandbox, { index: OWN }, service);
  const { page } = await opened(h.f.owner.id, { "index.ts": `${OWN}\n// Another`, "page.tsx": PLAIN });
  const refused = (what: Promise<unknown>) =>
    what.then(
      () => null,
      (error: Error) => JSON.parse(error.message),
    );
  expect(await refused(call(page, "numbers"))).toMatchObject({ code: "not_lent" });
  expect(await refused(call(page, "pair", { id: "Ana's" }))).toMatchObject({ code: "not_lent" });
  const lends = { away: false, hosts: ["phones.example.com"] };
  await connectAppAccount(h.deps, h.asking, "mine", { over: null, fields: {}, lends });
  expect(await refused(call(page, "numbers"))).toMatchObject({ code: "needs_reconnect", reason: "unpaired" });
  await call(page, "pair", { id: "Ana's" });
  expect(await call(page, "numbers")).toBe("paired" as never);
  expect(await refused(h.call("numbers"))).toMatchObject({ code: "needs_reconnect", reason: "unpaired" });
  // Taken back from the app, it is taken back from its test.
  await takeBackOwnAccount(h.deps, h.asking, "mine");
  expect(await refused(call(page, "numbers"))).toMatchObject({ code: "not_lent" });
});

test("as its person leaves, the audit says once that the app lost it, and nothing of the test", async () => {
  await h.close();
  h = await heldApp(sandbox, { index: OWN }, service);
  const bia = (await addMember(h.f.db, h.f.org.id, "member", "bia")).id;
  const { workspaceAppAudience: audience, auditLog } = schema;
  await h.f.db.insert(audience).values({ orgId: h.f.org.id, appId: h.app.id, userId: bia, level: "edit" });
  const { page } = await opened(bia, { "index.ts": `${OWN}\n// Another`, "page.tsx": PLAIN });
  const lends = { away: false, hosts: ["phones.example.com"] };
  await connectAppAccount(h.deps, { ...h.asking, userId: bia }, "mine", { over: null, fields: {}, lends });
  await call(page, "pair", { id: "Bia's" });
  await removeMember(h.f.db, bia, h.f.org.id, bia);
  const said = await h.f.db.select().from(auditLog).where(eq(auditLog.action, "workspace_app.own_account_taken_back"));
  expect(said.map(({ appId }) => appId)).toEqual([h.app.id]);
});
