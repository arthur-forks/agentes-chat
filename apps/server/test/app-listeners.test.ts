/** An app's Listeners over HTTP (ADR 0407 §10): what its owner reads of a key, and what a person decides of it. */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { makeAdmin } from "../../../packages/engine/test/fixtures";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

const FILES = {
  "index.ts": `import { defineApp, listener } from "@agenteschat/app";
export default defineApp({ name: "Lines", description: "Keeps lines open", language: "en", tools: {}, listeners: {
  line: listener({ keyed: true }, async (_ctx, run) => {
    await new Promise<void>((done) => (run.signal.aborted ? done() : run.signal.addEventListener("abort", () => done())));
  }),
} });
`,
};
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

test("its owner approves that it keeps running, reads each key and how its copies ended, and stops and starts one. Whoever manages apps outside its audience reads the facts alone, and a member isn't told it is there", async () => {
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
    .values({ orgId, handle: "lines", name: "Lines", ownerUserId })
    .returning();
  const appId = app?.id as string;
  await t.db.insert(schema.workspaceAppAudience).values({ orgId, appId, level: "use", userId: ownerUserId });
  const { platformBlobs, rateLimiter, pubsub } = t.adapters;
  const deps = { db: t.db, blobs: singleStoreResolver(platformBlobs), appSandbox: sandbox, rateLimiter, pubsub };
  const asked = { orgId, appId, base: null, files: source(FILES), message: "First", by: { userId: ownerUserId } };
  expect(await submitAppVersion(deps, asked)).toMatchObject({ ok: true, live: false });
  const at = `/api/app/organizations/${orgId}/workspace-apps/lines`;
  const read = async (path: string, who = owner) => (await who(`${at}${path}`)).json();

  // It waits for the approval that it keeps running, and says so before it goes live.
  expect(await read("/versions/1")).toMatchObject({ waitsFor: [{ kind: "listener", name: "line" }] });
  const [request] = await t.db.select().from(schema.workspaceAppRequests);
  const its = `/api/app/organizations/${orgId}/workspace-app-requests/${request?.id}`;
  const { pieces } = (await (await owner(its)).json()) as { pieces: { id: string }[] };
  expect(pieces).toMatchObject([{ kind: "listener", listener: "line", hosts: [] }]);
  const approved = await owner(`${its}/decide`, { json: { approve: [{ id: pieces[0]?.id }] } });
  expect([approved.status, await approved.json()]).toMatchObject([200, {}]);
  expect(await read("/access")).toMatchObject({ listeners: [{ listener: "line" }] });
  expect(await read("/activity")).toMatchObject({ listeners: [] });

  // Two keys its code started: one that runs, and one that kept ending.
  const now = new Date();
  const key = { orgId, appId, name: "line" };
  const [runs, halted] = await t.db
    .insert(schema.workspaceAppListeners)
    .values([
      { ...key, key: "+1 555 0100", holder: crypto.randomUUID(), generation: 1, upAt: now, status: "Listening" },
      { ...key, key: "+1 555 0101", haltedAt: now, haltedFor: "endings", endedInARow: 5 },
    ])
    .returning();
  const ofKey = { orgId, appId, listenerId: halted?.id as string };
  await t.db.insert(schema.workspaceAppListenerEndings).values({
    ...{ ...ofKey, startedAt: new Date(now.getTime() - 4000), endedAt: now, reason: "threw" },
    error: { code: "app_error", appCode: "closed", message: "The line is closed" },
  });
  await t.db.insert(schema.workspaceAppListenerLogs).values({
    ...{ ...ofKey, at: now, bytes: 7, lines: [{ level: "info", text: "Dialing", at: now.toISOString() }] },
  });
  const lines = await read("/activity");
  expect(lines).toMatchObject({
    needs: { count: 1, rows: [{ kind: "listener", listener: "line", why: "endings" }] },
    listeners: [
      { id: halted?.id, key: "+1 555 0101", state: "halted", haltedFor: "endings", restarts: 1, status: null },
      { id: runs?.id, key: "+1 555 0100", state: "running", status: "Listening", last: null },
    ],
  });
  const page = `/listeners/${halted?.id}`;
  expect(await read(page)).toMatchObject({
    ...{ app: { handle: "lines" }, listener: "line", state: "halted", readsAll: true, standing: { state: "live" } },
    last: { reason: "threw" },
  });
  expect(await read(`${page}/endings`)).toMatchObject({
    endings: [{ reason: "threw", failure: { cause: "refused", error: { message: "The line is closed" } } }],
    next: null,
  });
  expect(await read(`${page}/log`)).toMatchObject({ lines: [{ level: "info", text: "Dialing" }], next: null });

  // Who manages the workspace's apps and isn't in its audience.
  const admin = browser(t);
  const admitted = (await (await signUp(admin, "admin@example.com")).json()) as { user: { id: string } };
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: admitted.user.id, role: "member" });
  await makeAdmin(t.db, orgId, admitted.user.id);
  expect(await read(`/listeners/${runs?.id}`, admin)).toMatchObject({
    state: "running",
    readsAll: false,
    status: null,
  });
  const facts = await read(`${page}/endings`, admin);
  expect(facts).toMatchObject({ endings: [{ reason: "threw", failure: { cause: "refused" } }] });
  expect(JSON.stringify(facts)).not.toContain("The line is closed");
  expect(await read(`${page}/log`, admin)).toEqual({ lines: null, next: null });

  const change = (who: typeof owner, act: string, id = halted?.id) =>
    who(`${at}/listeners/${id}/change`, { json: { act } });
  expect((await change(admin, "stop", runs?.id)).status).toBe(200);
  expect(await read(`/listeners/${runs?.id}`)).toMatchObject({ state: "stopped", stoppedBy: "person" });
  expect((await change(owner, "start")).status).toBe(200);
  expect(await read(page)).toMatchObject({ state: "starting", haltedFor: null });
  expect((await change(owner, "erase")).status).toBe(400);
  const none = await change(owner, "start", crypto.randomUUID());
  expect([none.status, await none.json()]).toMatchObject([404, { error: { code: "workspace_app.no_listener" } }]);

  const member = browser(t);
  const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: joined.user.id, role: "member" });
  for (const path of ["", "/endings", "/log"]) expect((await member(`${at}${page}${path}`)).status).toBe(404);
  expect((await change(member, "stop")).status).toBe(404);
});
