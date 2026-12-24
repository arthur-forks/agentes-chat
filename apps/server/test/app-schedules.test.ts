/** An app's schedules over HTTP (ADR 0406 §10): what its owner reads of one, and its switch. */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { makeVersionLive, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

const FILES = {
  "index.ts": `import { AppError, defineApp, schedule } from "@agenteschat/app";
export default defineApp({ name: "Shop", description: "Closes the day", language: "en", tools: {}, schedules: {
  closing: schedule({ cron: "0 18 * * 1-5", timezone: "America/Sao_Paulo" }, async () => {
    throw new AppError("closed", "The till is open");
  }),
} });
`,
};
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

test("its owner reads when a schedule fires and what became of the times it did, and switches it. A member isn't told it is there", async () => {
  const sandbox = createFakeAppSandbox();
  const { appDatabases, start } = fakeAppDatabases();
  const t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  closers.push(
    () => sandbox.close(),
    () => t.close(),
  );
  await start(t);
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const [user] = await t.db.select().from(schema.users);
  const ownerUserId = user?.id as string;
  const [app] = await t.db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "shop", name: "Shop", ownerUserId })
    .returning();
  const appId = app?.id as string;
  await t.db.insert(schema.workspaceAppAudience).values({ orgId, appId, level: "use" });
  const { platformBlobs, rateLimiter } = t.adapters;
  const deps = { db: t.db, blobs: singleStoreResolver(platformBlobs), appSandbox: sandbox, rateLimiter };
  const asked = { orgId, appId, base: null, files: source(FILES), message: "First", by: { userId: ownerUserId } };
  expect(await submitAppVersion(deps, asked)).toMatchObject({ ok: true, live: false });
  const at = `/api/app/organizations/${orgId}/workspace-apps/shop`;
  const read = async (path: string) => (await owner(`${at}${path}`)).json();
  const timing = { cron: "0 18 * * 1-5", timezone: "America/Sao_Paulo" };
  // Read before it goes live, and on the Activity tab after it.
  expect(await read("/versions/1")).toMatchObject({
    starts: [{ schedule: "closing", timing, was: null, off: false }],
  });
  const publish = { ...deps, pubsub: t.adapters.pubsub };
  await makeVersionLive(publish, { orgId, userId: ownerUserId, app: "shop" }, { version: 1, live: null });
  const [row] = await t.db.select().from(schema.workspaceAppSchedules);
  await t.db.insert(schema.workspaceAppScheduleFirings).values({
    ...{ orgId, appId, scheduleId: row?.id as string, slot: new Date("2026-06-01T21:00:00Z"), missed: 2 },
    ...{ startedAt: new Date("2026-06-01T21:00:01Z"), endedAt: new Date("2026-06-01T21:00:02Z"), ms: 40 },
    ...{ state: "failed", failed: true, attempts: 1 },
    error: { code: "app_error", appCode: "closed", message: "The till is open" },
  });
  expect(await read("/activity")).toMatchObject({
    schedules: [{ schedule: "closing", timing, nextAt: expect.any(String), last: { outcome: "failed" }, offAt: null }],
  });
  expect(await read("/access")).toMatchObject({ schedules: [{ schedule: "closing", timing }] });
  expect(await read("/schedules/closing")).toMatchObject({
    ...{ app: { handle: "shop" }, readsAll: true, standing: { state: expect.any(String) } },
    ...{ schedule: "closing", timing, nextAt: expect.any(String), pausedAt: null },
  });
  expect(await read("/schedules/closing/firings")).toMatchObject({
    firings: [
      {
        ...{ slot: "2026-06-01T21:00:00.000Z", outcome: "failed", missed: 2, ms: 40, attempts: 1 },
        ...{ failure: { cause: "refused", error: { message: "The till is open" } }, executions: { count: 0 } },
      },
    ],
    next: null,
  });

  const change = (who: typeof owner, act: string, name = "closing") =>
    who(`${at}/schedules/${name}/change`, { json: { act } });
  expect((await change(owner, "switch_off")).status).toBe(200);
  expect(await read("/schedules/closing")).toMatchObject({ offAt: expect.any(String), nextAt: null });
  expect((await change(owner, "switch_on")).status).toBe(200);
  expect(await read("/schedules/closing")).toMatchObject({ offAt: null, nextAt: expect.any(String) });
  expect((await change(owner, "erase")).status).toBe(400);
  const none = await change(owner, "resume", "opening");
  expect([none.status, await none.json()]).toMatchObject([404, { error: { code: "workspace_app.no_schedule" } }]);

  const member = browser(t);
  const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: joined.user.id, role: "member" });
  for (const path of ["", "/firings"]) expect((await member(`${at}/schedules/closing${path}`)).status).toBe(404);
  expect((await change(member, "switch_off")).status).toBe(404);
});
