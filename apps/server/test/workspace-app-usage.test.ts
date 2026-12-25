/**
 * What is said of Workspace apps to whoever looks after them, over HTTP: what they use, and an operator's limit that holds
 * as it is set (ADR 0413); an app's own entries of the audit log (ADR 0414 §12).
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { addUse, recordAudit, setAppsOn } from "@agenteschat/engine";
import { createLogger } from "../src/logger";
import { createOperatorApp, type OperatorDeps } from "../src/operator/app";
import { type Browser, browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

const TOKEN = "operator-test-token-".padEnd(48, "x");
let t: TestServer;
let owner: Browser;
let member: Browser;
let orgId: string;
let operator: ReturnType<typeof createOperatorApp>;

beforeAll(async () => {
  t = await createTestServer({ env: { OPERATOR_API_TOKEN: TOKEN, ALLOW_SIGNUP: "true" } });
  setAppsOn(true);
  owner = browser(t);
  await signUp(owner, "owner@example.com");
  ({ orgId } = await seedOrg(owner));
  member = browser(t);
  await signUp(member, "ana@example.com");
  const { db, config, adapters, engine } = t;
  const deps = { db, config, version: "test", log: createLogger("error"), pubsub: adapters.pubsub };
  operator = createOperatorApp(
    { ...deps, blobs: adapters.platformBlobs, hub: engine.machineHub } as OperatorDeps,
    TOKEN,
  );
  const people = await db.select().from(schema.users);
  const [theOwner, ana] = ["owner@example.com", "ana@example.com"].map((email) =>
    people.find((one) => one.email === email),
  );
  await db.insert(schema.organizationMembers).values({ orgId, userId: ana?.id as string, role: "member" });
  const app = { orgId, name: "Orders" };
  const [orders] = await db
    .insert(schema.workspaceApps)
    .values([
      { ...app, handle: "orders", ownerUserId: ana?.id },
      { ...app, handle: "stock", ownerUserId: theOwner?.id },
    ])
    .returning();
  const day = new Date().toISOString().slice(0, 10);
  const its = { orgId, appId: orders?.id as string, day };
  await addUse(db, [
    { ...its, measure: "cpu_ms", amount: 90_000 },
    { ...its, measure: "calls", word: "agent", amount: 3 },
    { ...its, measure: "bytes", word: "source", amount: 2048 },
  ]);
});
afterAll(async () => {
  setAppsOn(false);
  await t.close();
});

const read = async (who: Browser, path: string) => {
  const res = await who(`/api/app/organizations/${orgId}/${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test("an app's counts are its owner's and whoever's manages apps, and the workspace's theirs alone", async () => {
  const its = {
    computing: expect.arrayContaining([{ day: expect.any(String), seconds: 90 }]),
    counts: expect.arrayContaining([{ measure: "calls", word: "agent", today: 3, total: 3 }]),
    bytes: { database: 0, files: 0, source: 2048 },
  };
  expect(await read(member, "workspace-apps/orders/usage")).toEqual({ status: 200, body: its });
  expect(await read(owner, "workspace-apps/orders/usage")).toEqual({ status: 200, body: its });
  expect((await read(member, "workspace-apps/stock/usage")).status).toBe(404);
  expect((await read(member, "workspace-app-usage")).status).toBe(403);
  expect(await read(owner, "workspace-app-usage")).toMatchObject({
    status: 200,
    body: {
      apps: { count: 2, limit: null },
      computing: { today: 90, limit: null, pausedUntil: null },
      most: [{ handle: "orders", seconds: 90 }],
    },
  });
});

test("the operator sets both limits, and what is used up already pauses the apps with the answer", async () => {
  const set = async (its: { apps: number | null; appSecondsPerDay: number | null }) => {
    const none = { members: null, storageBytes: null, uploadBytesPerDay: null, platformUsdPerMonth: null };
    const res = await operator.request(`/api/operator/v1/orgs/${orgId}/limits`, {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ ...none, ...its }),
    });
    expect(res.status).toBe(200);
    return (await read(owner, "workspace-app-usage")).body;
  };
  expect(await set({ apps: 1, appSecondsPerDay: 60 })).toMatchObject({
    apps: { count: 2, limit: 1 },
    computing: { today: 90, limit: 60, pausedUntil: expect.stringMatching(/T00:00:00\.000Z$/) },
  });
  expect((await read(owner, "managed-workspace-apps")).body.apps).toMatchObject([
    { standing: { reason: "computing" } },
    { standing: { reason: "computing" } },
  ]);
  expect(await set({ apps: null, appSecondsPerDay: null })).toMatchObject({
    computing: { limit: null, pausedUntil: null },
  });
});

test("an app's owner reads its entries without the right to read the log, a page at a time, and nobody else does", async () => {
  const [orders] = await t.db.select().from(schema.workspaceApps).where(eq(schema.workspaceApps.handle, "orders"));
  if (!orders) throw new Error("no app");
  const its = {
    orgId,
    actor: { type: "app", id: orders.id },
    target: { type: "workspace_app", id: orders.id },
  } as const;
  const said = (action: string) => recordAudit(t.db, { ...its, action, details: { app: "Orders" } });
  await said("workspace_app.posted");
  await said("workspace_app.own_account_lent");
  await said("workspace_app.notified");
  expect((await read(member, "audit")).status).toBe(403);
  const first = await read(member, "workspace-apps/orders/audit?limit=1");
  expect(first).toMatchObject({ status: 200, body: { rows: [{ action: "workspace_app.notified" }] } });
  const next = await read(member, `workspace-apps/orders/audit?limit=1&before=${first.body.next}`);
  expect(next.body).toMatchObject({
    rows: [{ action: "workspace_app.posted", actor: { type: "app", id: orders.id, name: "Orders" } }],
    next: null,
  });
  expect((await read(owner, `workspace-apps/${orders.id}/audit`)).body.rows).toHaveLength(2);
  expect((await read(member, "workspace-apps/stock/audit")).status).toBe(404);
});
