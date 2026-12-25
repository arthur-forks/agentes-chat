/** An app asks for an agent, somebody says which, and whoever manages the agent switches it on, over HTTP (ADR 0409 §12). */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
const sandbox = createFakeAppSandbox();
afterEach(async () => {
  await t?.close();
  await sandbox.close();
});

const FILES = {
  "index.ts": `import { defineApp, need } from "@agenteschat/app";
export default defineApp({ name: "Leads", description: "Reads leads", language: "en",
  needs: { reader: need.agent({ label: "Reads the leads" }) }, tools: {} });`,
};

test("which agent, how far, and how much of its month", async () => {
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  await start(t);
  const { db } = t;
  const [owner, member] = [browser(t), browser(t)];
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  await signUp(member, "bia@example.com");
  const person = async (email: string) => {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    return user?.id as string;
  };
  const [ownerUserId, bia] = [await person("owner@example.com"), await person("bia@example.com")];
  await db.insert(schema.organizationMembers).values({ orgId, userId: bia, role: "member", handle: "bia" });
  // Beside the workspace's right hand, which no app gives work to.
  const [agent] = await db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), isNull(schema.agents.builtin)));
  const agentId = agent?.id as string;
  await db.update(schema.agents).set({ ownerUserId }).where(eq(schema.agents.id, agentId));
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "leads", name: "Leads", ownerUserId })
    .returning();
  const appId = app?.id as string;
  await submitAppVersion(
    {
      db,
      blobs: singleStoreResolver(t.adapters.platformBlobs),
      appSandbox: sandbox,
      rateLimiter: t.adapters.rateLimiter,
    },
    { orgId, appId, base: null, files: source(FILES), message: "First", by: { userId: ownerUserId } },
  );

  const org = `/api/app/organizations/${orgId}`;
  // biome-ignore lint/suspicious/noExplicitAny: what a route answers.
  const ask = async (who: Browser, path: string, init?: object): Promise<any> =>
    (await who(`${org}${path}`, init as never)).json();
  const { request } = await ask(owner, "/workspace-apps/leads/access");
  expect(request.pieces).toEqual([{ id: "agent:reader", kind: "agent", need: "reader", label: "Reads the leads" }]);
  const works = `/agents/${agentId}/workspace-apps`;
  expect((await ask(owner, works)).apps).toEqual([]);
  const decide = `/workspace-app-requests/${request.id}/decide`;
  await ask(owner, decide, { json: { approve: [{ id: "agent:reader", agent: { id: agentId, level: "look" } }] } });
  // Approved, and it waits for whoever manages the agent.
  expect(await ask(owner, "/workspace-apps/leads/access")).toMatchObject({
    agents: [{ need: "reader", label: "Reads the leads", used: true, level: "look" }],
    agentsMissing: [],
  });
  const card = { app: { id: appId, handle: "leads", name: "Leads" }, share: 10, level: "look", approved: "look" };
  expect(await ask(owner, works)).toMatchObject({
    manages: true,
    apps: [{ ...card, isOn: null, used: 0, working: 0 }],
  });
  const change = (who: Browser, json: object) => ask(who, `${works}/${appId}`, { method: "PUT", json });
  expect(await change(owner, { isOn: true, share: 50 })).toMatchObject({ apps: [{ ...card, isOn: true, share: 50 }] });
  // No further than it was approved to go, and no share but the ones there are.
  expect(await change(owner, { level: "act" })).toMatchObject({ error: { code: "workspace_app.level" } });
  expect((await owner(`${org}${works}/${appId}`, { method: "PUT", json: { share: 33 } } as never)).status).toBe(400);
  // Whoever doesn't manage the agent decides nothing of it.
  expect((await member(`${org}${works}/${appId}`, { method: "PUT", json: { isOn: false } } as never)).status).toBe(403);
  // Taken back on the app's side, it is no more on the agent's.
  await ask(owner, "/workspace-apps/leads/access", { json: { changes: [], agentsOut: ["reader"] } });
  expect((await ask(owner, works)).apps).toEqual([]);
  expect(await ask(owner, "/workspace-apps/leads/access")).toMatchObject({
    agents: [],
    agentsMissing: [{ need: "reader", asked: false }],
  });
}, 30_000);
