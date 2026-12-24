/** App webhooks over HTTP (ADR 0406): the public address as a service calls it, and what a person does about one. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { decideReachRequest, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { loggedPath } from "../src/logger";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, listen, seedOrg, signUp, type TestServer } from "./harness";

const FILES = {
  "index.ts": `import { defineApp, generated, hmac, mutation, query, webhook, z } from "@agenteschat/app";
export default defineApp({ name: "Shop", description: "Hears of orders", language: "en", tools: {}, webhooks: {
  orders: webhook({
    methods: ["GET", "POST"],
    signature: hmac({ header: "X-Hub-Signature-256", prefix: "sha256=", secret: generated() }),
    respond: { GET: async (ctx, { query, path }) =>
      query["hub.verify_token"] === "expected" ? { status: 200, body: query["hub.challenge"] + path } : { status: 403, headers: { "content-type": "application/json" }, body: "{}" } },
    handle: async (ctx, call) => {
      if (call.path === "fail") throw new Error("no such order");
      await ctx.sql.exec("insert into heard values ($1, $2)", call.path, new TextDecoder().decode(call.body));
    },
  }),
} });
`,
};

let t: TestServer;
let server: ReturnType<typeof listen>;
let owner: Browser;
let of: { id: string; orgId: string };
let at: string;
let close: () => Promise<unknown>;
beforeEach(async () => {
  const sandbox = createFakeAppSandbox();
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  server = listen(t);
  const databases = await start(t);
  owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const [user] = await t.db.select().from(schema.users);
  const ownerUserId = user?.id as string;
  const [app] = await t.db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "shop", name: "Shop", ownerUserId })
    .returning();
  of = { id: app?.id as string, orgId };
  await databases.changeTables(of, ["create table heard (path text, body text)"]);
  const { platformBlobs, rateLimiter } = t.adapters;
  const deps = { db: t.db, blobs: singleStoreResolver(platformBlobs), appSandbox: sandbox, rateLimiter };
  const by = { userId: ownerUserId };
  const asked = { orgId, appId: of.id, base: null, files: source(FILES), message: "First", by };
  expect(await submitAppVersion(deps, asked)).toMatchObject({ ok: true, live: false });
  at = `/api/app/organizations/${orgId}/workspace-apps/shop`;
  const { request } = await read<{ request: { id: string; pieces: { id: string }[] } }>("/access");
  expect(request.pieces).toMatchObject([
    {
      kind: "webhook",
      webhook: "orders",
      methods: ["GET", "POST"],
      respond: ["GET"],
      check: { kind: "hmac", header: "x-hub-signature-256", made: { at: null } },
    },
  ]);
  const asking = { orgId, userId: ownerUserId, app: "shop", request: request.id };
  await decideReachRequest({ ...deps, pubsub: t.adapters.pubsub }, asking, request.pieces);
  close = () => sandbox.close();
});
afterEach(async () => {
  await server.stop(true);
  await t.close();
  await close();
});

const read = async <T>(path: string) => (await (await owner(`${at}${path}`)).json()) as T;
const post = async (path: string, json: object = {}) => owner(`${at}${path}`, { json });
const HOOK = "/webhooks/orders";
/** Its path, called at the test's own port. */
const address = async () => {
  const given = await read<{ address: string }>(`${HOOK}/address`);
  return new URL(new URL(given.address).pathname, server.url).href;
};

test("a service's check and its signed call go through the public address, and the app has it once the workers ran", async () => {
  const url = await address();
  const check = await fetch(`${url}/a%20b?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=expected`);
  expect([check.status, await check.text()]).toEqual([200, "1158201444a b"]);
  expect(Object.fromEntries(check.headers)).toMatchObject({
    "content-type": "text/plain; charset=utf-8",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "cache-control": "no-store",
  });
  expect(check.headers.get("set-cookie")).toBeNull();
  // A person who opens it reads what the app says, and no page of ours.
  const asPerson = await fetch(url, { headers: { accept: "text/html", "sec-fetch-mode": "navigate" } });
  expect([asPerson.status, await asPerson.text()]).toEqual([403, "{}"]);

  const { secret } = (await (await post(`${HOOK}/secret`)).json()) as { secret: string };
  const body = Buffer.from([0xff, 0x7b]);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const call = (headers: Record<string, string>) => fetch(`${url}/new`, { method: "POST", body, headers });
  expect((await call({})).status).toBe(401);
  // Whoever calls is signed in nowhere, and what a page of another site sends is a call like any other.
  const taken = await call({ "x-hub-signature-256": signature, origin: "https://elsewhere.example.com" });
  expect([taken.status, await taken.text()]).toEqual([200, ""]);
  expect(taken.headers.get("access-control-allow-origin")).toBeNull();
  await t.drain();
  const page = await read<{ calls: object[] }>(`${HOOK}/calls`);
  expect(page.calls).toContainEqual(expect.objectContaining({ state: "handled", method: "POST", bytes: 2 }));
});

test("an address nobody has is 404, over the size its app declares 413, and neither is read to its end", async () => {
  const unknown = await fetch(new URL("/api/app-hooks/nobody-at-all/x", server.url), { method: "POST", body: "x" });
  expect([unknown.status, await unknown.text()]).toEqual([404, ""]);
  const large = await fetch(await address(), { method: "POST", body: new Uint8Array(1024 * 1024 + 1) });
  expect(large.status).toBe(413);
  expect((await fetch(await address(), { method: "DELETE" })).status).toBe(405);
  // What the log and the operator's slowest routes are given.
  expect(loggedPath(new URL(`${await address()}/client-7`).pathname)).toBe("/api/app-hooks/…");
});

test("its owner reads it, decides on what Halted and lets it go on. A member isn't told it is there", async () => {
  const { secret } = (await (await post(`${HOOK}/secret`)).json()) as { secret: string };
  const url = await address();
  const headers = { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update("1").digest("hex")}` };
  await fetch(`${url}/fail`, { method: "POST", body: "1", headers });
  await t.drain();
  const waits = await read<{ calls: object[] }>(`${HOOK}/calls`);
  expect(waits).toMatchObject({
    calls: [
      {
        state: "kept",
        attempts: 1,
        dueAt: expect.any(String),
        failure: { cause: "threw", error: { message: expect.stringContaining("no such order") } },
      },
    ],
    next: null,
  });
  const { workspaceAppWebhookCalls: calls, workspaceAppWebhooks: webhooks } = schema;
  await t.db.update(calls).set({ state: "halted", why: "failed", what: "alike", haltedAt: new Date() });
  await t.db.update(webhooks).set({ pausedAt: new Date() });
  const page = await read<object>(HOOK);
  expect(page).toMatchObject({
    ...{ app: { handle: "shop" }, webhook: "orders", manages: true, pausedAt: expect.any(String) },
    declared: { methods: ["GET", "POST"], respond: ["GET"], check: { kind: "hmac", made: { at: expect.any(String) } } },
    halted: { count: 1, groups: [{ what: "alike", why: "failed", count: 1 }] },
  });
  // Neither is there until somebody asks for it.
  expect(JSON.stringify(page)).not.toContain(secret);
  expect(JSON.stringify(page)).not.toContain("app-hooks");
  expect(await read<object>("/access")).toMatchObject({
    webhooks: [{ webhook: "orders", used: true, halted: 1, pausedAt: expect.any(String) }],
    webhooksMissing: [],
  });

  const member = browser(t);
  const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
  const { orgId } = of;
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: joined.user.id, role: "member" });
  await t.db.insert(schema.workspaceAppAudience).values({ orgId, appId: of.id, level: "use" });
  for (const path of ["", "/calls", "/address"]) expect((await member(`${at}${HOOK}${path}`)).status).toBe(404);
  for (const path of ["/address", "/secret", "/resume", "/decide"])
    expect((await member(`${at}${HOOK}${path}`, { json: { act: "discard" } })).status).toBe(404);

  expect(await (await post(`${HOOK}/decide`, { act: "discard", what: "alike" })).json()).toEqual({ count: 1 });
  expect(await (await post(`${HOOK}/resume`)).json()).toEqual({ ok: true });
  expect(await read<object>(HOOK)).toMatchObject({ pausedAt: null, halted: { count: 0 } });
  expect((await post(`${HOOK}/address`)).status).toBe(200);
  expect((await fetch(url)).status).toBe(404);

  await post("/access", { webhooksOut: ["orders"] });
  expect((await fetch(await address().catch(() => url))).status).toBe(404);
  expect(await read<object>("/access")).toMatchObject({
    webhooks: [],
    webhooksMissing: [{ webhook: "orders", methods: ["GET", "POST"], unsigned: false, asked: false }],
  });
});
