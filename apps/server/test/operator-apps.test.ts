import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { createLogger } from "../src/logger";
import { createOperatorApp, type OperatorDeps } from "../src/operator/app";
import { createTestServer, type TestServer } from "./harness";
import { revealedApp } from "./revealed-app";

/** A workspace's Workspace apps for the operator (ADR 0414 §9, §10): facts alone, and the hold of one. */

const TOKEN = "operator-test-token-".padEnd(48, "x");
const READ = "operator-read-token-".padEnd(48, "x");
const UNKNOWN = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

let t: TestServer;
let as: (token: string, deps?: Partial<OperatorDeps>) => (path: string, json?: object) => Promise<Response>;
let get: (path: string) => Promise<Response>;
let org: string;
const people: string[] = [];
const ended: string[] = [];
const NONE = { database: 0, files: 0, source: 0 };

const makes = async (handle: string, minute: number, its: Partial<typeof schema.workspaceApps.$inferInsert> = {}) => {
  const [row] = await t.db
    .insert(schema.workspaceApps)
    .values({
      ...{ orgId: org, handle, name: `The ${handle}`, ownerUserId: people[0], ...its },
      createdAt: new Date(Date.UTC(2026, 9, 5, 9, minute)),
    })
    .returning();
  return row?.id as string;
};
const read = async <T = Record<string, unknown>>(path: string) => (await (await get(path)).json()) as T;

beforeAll(async () => {
  t = await createTestServer({ env: { OPERATOR_API_TOKEN: TOKEN } });
  as = (token, more = {}) => {
    const app = createOperatorApp(
      {
        ...{ db: t.db, config: t.config, version: "test", log: createLogger("error"), pubsub: t.adapters.pubsub },
        standingSandbox: { suspend: async () => true, endApp: async (id) => !!ended.push(id) },
        ...more,
      },
      TOKEN,
      READ,
    );
    return async (path, json) =>
      app.request(`/api/operator/v1${path}`, {
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(json && { method: "PUT", body: JSON.stringify(json) }),
      });
  };
  get = as(READ);
  const [made] = await t.db.insert(schema.organizations).values({ name: "Ada Labs" }).returning();
  org = made?.id ?? "";
  for (const name of ["ana", "bia", "caio"]) {
    const id = `user-${name}`;
    await t.db.insert(schema.users).values({ id, name, email: `${name}@example.com` });
    await t.db.insert(schema.organizationMembers).values({ orgId: org, userId: id, role: "member", handle: name });
    people.push(id);
  }
});
afterAll(() => t.close());

test("a workspace's apps, newest first: how each stands and what it keeps, in pages and by state", async () => {
  const first = await makes("orders", 1);
  const paused = await makes("desk", 2, { pausedAt: new Date(), killedAt: new Date() });
  const archived = await makes("old", 3, { archivedAt: new Date(), ownerUserId: null });
  await t.db.insert(schema.workspaceAppAudience).values({ orgId: org, appId: first, level: "use" });
  await t.db.insert(schema.workspaceAppDatabases).values({ orgId: org, appId: first, bytes: 34 });
  await t.db
    .insert(schema.workspaceAppStoredTotals)
    .values({ appId: first, orgId: org, files: 2, platformBytes: 12, ownBytes: 5 });

  type Page = { apps: { id: string }[]; next: string | null };
  const all = await read<Page>(`/orgs/${org}/workspace-apps`);
  expect(all.next).toBeNull();
  expect(all.apps).toEqual([
    {
      ...{ id: archived, createdAt: "2026-10-05T09:03:00.000Z", state: "archived", reasons: [], hold: null },
      ...{ draft: true, ownerUserId: null, liveVersion: null, versions: 0, bytes: NONE },
    },
    {
      ...{ id: paused, createdAt: "2026-10-05T09:02:00.000Z", state: "paused", reasons: ["killed", "person"] },
      ...{ hold: null, draft: true, ownerUserId: "user-ana", liveVersion: null, versions: 0, bytes: NONE },
    },
    {
      ...{ id: first, createdAt: "2026-10-05T09:01:00.000Z", state: "live", reasons: [], hold: null, draft: false },
      ...{ ownerUserId: "user-ana", liveVersion: null, versions: 0, bytes: { database: 34, files: 17, source: 0 } },
    },
  ] as never);
  for (const [state, id] of Object.entries({ live: first, paused, archived }))
    expect((await read<Page>(`/orgs/${org}/workspace-apps?state=${state}`)).apps.map((one) => one.id)).toEqual([id]);

  const seen: string[] = [];
  for (let next: string | null = ""; next !== null; ) {
    const page: Page = await read(`/orgs/${org}/workspace-apps?limit=2${next && `&cursor=${next}`}`);
    seen.push(...page.apps.map(({ id }) => id));
    next = page.next;
  }
  expect(seen).toEqual([archived, paused, first]);
  expect((await get(`/orgs/${UNKNOWN}/workspace-apps`)).status).toBe(404);
  expect((await get(`/orgs/${org}/workspace-apps?state=nice`)).status).toBe(400);
});

test("one app: whom it is open to, what it may reach, what its work came to and what it used", async () => {
  const appId = await makes("shop", 10);
  const { db } = t;
  const its = { orgId: org, appId };
  await db.insert(schema.workspaceAppAudience).values({ ...its, level: "use", userId: "user-bia" });
  await db.insert(schema.workspaceAppHosts).values([
    { ...its, host: "a.example.com" },
    { ...its, host: "b.example.com" },
    { ...its, host: "*" },
  ]);
  await db.insert(schema.workspaceAppListenerReach).values({ ...its, name: "line" });
  const versionId = crypto.randomUUID();
  await db.insert(schema.workspaceAppVersions).values({
    ...{ id: versionId, ...its, number: 4, declaration: { name: "Shop" }, pieces: [], protocol: 1, message: "One" },
    ...{ appPackage: "1", compatibilityDate: "2026-12-01", compatibilityFlags: [] },
  } as never);
  await db.update(schema.workspaceApps).set({ liveVersionId: versionId }).where(eq(schema.workspaceApps.id, appId));

  const execution = (state: string, halt: object | null = null) => ({
    ...{ ...its, versionId, name: "pack", input: "{}", startedBy: { via: "page" }, state, halt },
  });
  const failed = (error: object) => execution("halted", { why: "step_failed", op: "charge", error });
  await db
    .insert(schema.workspaceAppExecutions)
    .values([
      execution("done"),
      execution("done"),
      execution("waiting"),
      failed({ code: "failed", message: "TypeError: fetch failed" }),
      failed({ code: "failed", message: "Ana's card was refused" }),
      failed({ code: "sql_error", message: "no such table: cards" }),
      execution("halted", { why: "restored" }),
    ] as never);
  const [webhook] = await db
    .insert(schema.workspaceAppWebhooks)
    .values({ ...its, name: "orders", keyId: crypto.randomUUID(), methods: ["POST"], approvedAt: new Date() })
    .returning();
  await db.insert(schema.workspaceAppWebhookCalls).values(
    [
      { state: "handled" },
      { state: "refused", why: "signature", times: 7 },
      { state: "refused", why: "what the app wrote", times: 2 },
      { state: "halted", why: "failed" },
    ].map((one) => ({
      ...its,
      webhookId: webhook?.id,
      method: "POST",
      status: 200,
      receivedAt: new Date(),
      bytes: 0,
      bodyBytes: 0,
      ...one,
    })) as never,
  );
  const [key] = await db
    .insert(schema.workspaceAppListeners)
    .values({ ...its, name: "line", key: "the shop's key", stoppedAt: new Date(), stoppedBy: "app" })
    .returning();
  const ending = { ...its, listenerId: key?.id as string, startedAt: new Date(), endedAt: new Date() };
  await db.insert(schema.workspaceAppListenerEndings).values([
    { ...ending, reason: "threw" },
    { ...ending, reason: "threw" },
    { ...ending, reason: "memory" },
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await db.insert(schema.workspaceAppUsageDays).values([
    { ...its, day: today, measure: "cpu_ms", amount: 1_540 },
    { ...its, day: yesterday, measure: "cpu_ms", amount: 60_000 },
    { ...its, day: today, measure: "memory", amount: 80_000_000 },
    { ...its, day: yesterday, measure: "memory", amount: 90_000_000 },
    { ...its, day: today, measure: "calls", word: "page", amount: 9 },
    { ...its, day: today, measure: "calls", word: "webhook", amount: 1 },
    { ...its, day: today, measure: "kills", word: "memory", amount: 1 },
    { ...its, day: today, measure: "refusals", word: "limit_reached.uploads_a_day", amount: 3 },
    { ...its, day: today, measure: "refusals", word: "host_not_approved", amount: 2 },
    { ...its, day: today, measure: "refusals", word: "what the app wrote", amount: 2 },
    { ...its, day: today, measure: "starts", amount: 5 },
    { ...its, day: today, measure: "outside", amount: 6 },
  ]);

  const app = await read(`/orgs/${org}/workspace-apps/${appId}`);
  expect(app).toMatchObject({ id: appId, state: "live", liveVersion: 4, versions: 4, tools: 0, skills: 0 });
  expect(app.draft).toBe(false);
  expect({ audience: app.audience, reach: app.reach }).toEqual({
    audience: 2,
    reach: [
      { word: "host", count: 2 },
      { word: "audience", count: 1 },
      { word: "listener", count: 1 },
      { word: "web", count: 1 },
      { word: "webhook", count: 1 },
    ],
  });
  expect(app.executions).toEqual({
    states: [
      { word: "halted", count: 4 },
      { word: "done", count: 2 },
      { word: "waiting", count: 1 },
    ],
    halts: expect.any(Array),
  });
  const { halts } = app.executions as { halts: { why: string; error: string | null; count: number }[] };
  expect(halts.map(({ why, error, count }) => `${why} ${error} ${count}`).sort()).toEqual([
    "restored null 1",
    "step_failed database 1",
    "step_failed outside_call 1",
    "step_failed threw 1",
  ]);
  expect(app.webhookCalls).toEqual({
    states: [
      { word: "refused", count: 9 },
      { word: "halted", count: 1 },
      { word: "handled", count: 1 },
    ],
    reasons: [
      { word: "signature", count: 7 },
      { word: "other", count: 2 },
      { word: "failed", count: 1 },
    ],
  });
  expect(app.listeners).toEqual({
    states: [{ word: "stopped", count: 1 }],
    endings: [
      { word: "threw", count: 2 },
      { word: "memory", count: 1 },
    ],
  });
  expect(app.used).toEqual({
    ...{ days: 30, computingSeconds: 61.5, memoryBytes: 90_000_000, starts: 5, builds: 0 },
    ...{ executions: 0, assignments: 0, visits: 0, browserSeconds: 0, outsideCalls: 6 },
    calls: [
      { word: "page", count: 9 },
      { word: "webhook", count: 1 },
    ],
    kills: [{ word: "memory", count: 1 }],
    refusals: [
      { word: "limit_reached", limit: "uploads_a_day", count: 3 },
      { word: "host_not_approved", limit: null, count: 2 },
    ],
  });
  expect((await read(`/orgs/${org}/workspace-apps/${appId}?days=1`)).used).toMatchObject({
    ...{ days: 1, computingSeconds: 1.5, memoryBytes: 80_000_000 },
  });
  expect(JSON.stringify(app)).not.toMatch(/shop|example|wrote|pack|charge|cards|line|orders/i);
  expect((await get(`/orgs/${org}/workspace-apps/${UNKNOWN}`)).status).toBe(404);
  expect((await get(`/orgs/${UNKNOWN}/workspace-apps/${appId}`)).status).toBe(404);
});

test("an app's executions and its webhooks' calls say by which number the reveal door reads what failed", async () => {
  const { ids } = await revealedApp(t.db, { orgId: org, ownerId: "user-ana" });
  const path = `/orgs/${org}/workspace-apps/${ids.app}`;
  expect(await read(path)).toMatchObject({ tools: 2, skills: 1, versions: 2, liveVersion: 1 });

  const all = await read<{ executions: ({ id: string } & Record<string, unknown>)[]; next: string | null }>(
    `${path}/executions`,
  );
  const of = (id: string) => all.executions.find((one) => one.id === id);
  expect(all.next).toBeNull();
  expect(of(ids.halted)).toEqual({
    ...{ id: ids.halted, createdAt: expect.any(String), haltedAt: expect.any(String), endedAt: null },
    ...{ state: "halted", version: 1, webhookCallId: ids.call, logLines: 3 },
    halt: { why: "body_failed", error: "threw" },
    failedSteps: [{ seq: 1, error: "refused" }],
  });
  expect(of(ids.wentOn)).toMatchObject({ halt: null, failedSteps: [{ seq: 0, error: "refused" }], logLines: 1 });
  expect(of(ids.clean)).toMatchObject({ state: "done", failedSteps: [], logLines: 0 });
  const halted = await read<{ executions: { id: string }[] }>(`${path}/executions?state=halted`);
  expect(halted.executions.map(({ id }) => id)).toEqual([ids.halted]);

  const page = await read<{ calls: ({ id: string } & Record<string, unknown>)[]; next: string }>(
    `${path}/webhook-calls?limit=1`,
  );
  const rest = await read<typeof page>(`${path}/webhook-calls?limit=1&cursor=${page.next}`);
  expect([...page.calls, ...rest.calls].map(({ id }) => id).sort()).toEqual([ids.call, ids.other].sort());
  expect(page.calls[0]).toEqual({
    ...{ id: expect.any(String), receivedAt: "2026-12-01T10:00:00.000Z", endedAt: null, state: "halted" },
    ...{ why: "failed", error: "threw", status: 200, times: 1, bodyBytes: 12 },
  });
  expect((await read<typeof page>(`${path}/webhook-calls?state=refused`)).calls).toEqual([]);
  expect(JSON.stringify([all, page])).not.toContain("canary");
  for (const list of ["executions", "webhook-calls"])
    expect((await get(`/orgs/${UNKNOWN}/workspace-apps/${ids.app}/${list}`)).status).toBe(404);
});

test("one app held: its code is ended at once, the reads say it, and it is let go the same way", async () => {
  const appId = await makes("harm", 20);
  const path = `/orgs/${org}/workspace-apps/${appId}`;
  const put = as(TOKEN);
  const held = await put(`${path}/hold`, { held: true, reason: "phishing", notice: "silent" });
  expect([held.status, await held.json()]).toEqual([
    200,
    { held: true, heldAt: expect.any(String), reason: "phishing", notice: "silent" },
  ]);
  expect(ended).toEqual([appId]);
  expect(await read(path)).toMatchObject({
    ...{ state: "paused", reasons: ["app_hold"], hold: { reason: "phishing", notice: "silent" } },
  });
  const paused = await read<{ apps: { id: string }[] }>(`/orgs/${org}/workspace-apps?state=paused`);
  expect(paused.apps[0]?.id).toBe(appId);
  expect(await (await put(`${path}/hold`, { held: false })).json()).toEqual({
    ...{ held: false, heldAt: null, reason: null, notice: null },
  });
  expect(await read(path)).toMatchObject({ state: "live", reasons: [], hold: null });
  // One a person deleted is no app any more, though its row stays until all of it is gone.
  const gone = await makes("gone", 21);
  await t.db
    .update(schema.workspaceApps)
    .set({ archivedAt: new Date(), deletedAt: new Date(), eraseFrom: new Date() })
    .where(eq(schema.workspaceApps.id, gone));
  expect(JSON.stringify(await read(`/orgs/${org}/workspace-apps?limit=200`))).not.toContain(gone);
  expect((await get(`/orgs/${org}/workspace-apps/${gone}`)).status).toBe(404);
  expect((await put(`/orgs/${org}/workspace-apps/${gone}/hold`, { held: true })).status).toBe(404);
  // What reads never holds, and an app is its own workspace's.
  expect((await as(READ)(`${path}/hold`, { held: true })).status).toBe(403);
  expect((await put(`/orgs/${UNKNOWN}/workspace-apps/${appId}/hold`, { held: true })).status).toBe(404);
});

test("the sockets apps hold open through this process, of all and of one workspace", async () => {
  const none = { open: 0, ending: 0, heldBytes: 0, closed: [] };
  expect(await read("/workspace-app-sockets")).toEqual({ ...none, orgs: [] });
  const here = { open: 2, ending: 1, held: 4_096, closed: { by_app: 1, restarting: 3, elsewhere: 2 } };
  const counts = as(READ, {
    appSockets: { orgs: () => [org], numbers: (id) => ({ ...here, open: id ? 2 : 5 }) as never },
  });
  const said = {
    ...{ open: 2, ending: 1, heldBytes: 4_096 },
    closed: [
      { word: "restarting", count: 3 },
      { word: "other", count: 2 },
      { word: "by_app", count: 1 },
    ],
  };
  expect(await (await counts("/workspace-app-sockets")).json()).toEqual({
    ...{ ...said, open: 5, orgs: [{ orgId: org, ...said }] },
  });
  expect(await (await counts(`/orgs/${org}/workspace-app-sockets`)).json()).toEqual(said);
  expect((await counts(`/orgs/${UNKNOWN}/workspace-app-sockets`)).status).toBe(404);
});
