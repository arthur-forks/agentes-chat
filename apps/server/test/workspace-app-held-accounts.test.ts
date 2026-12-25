/** The routes of an account an app signs in to by itself (ADR 0408 §8): what they say of it, and who ends one. */
import { afterAll, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const INDEX = `
import { account, AppError, defineApp, held, mutation, z } from "@agenteschat/app";
const phone = account({ scope: "app", many: true, hosts: ["phones.example.com"], auth: held(), reconnectAt: "/phones",
  onChange: async (ctx, { state }) => { if (state === "removed") throw new AppError("still_there", "The service is down"); } });
export default defineApp({ name: "Phones", description: "The team's phones", language: "en", accounts: { phone },
  tools: {
    pair: mutation({ description: "Pairs a phone", input: z.object({ key: z.string() }) },
      (ctx, { key }) => ctx.accounts.phone.connected(key, { as: "+55 " + key })),
    drops: mutation({ description: "Drops one", input: z.object({ key: z.string() }) },
      (ctx, { key }) => ctx.accounts.phone.needsReconnect(key, "Removed on the phone")),
  } });
`;
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

test("an app's own sign-ins are listed to who pairs them, ended by key, and what its code never took is let go of", async () => {
  const { appDatabases, start } = fakeAppDatabases();
  const t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  try {
    await start(t);
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId } = await seedOrg(owner);
    const { db } = t;
    const [user] = await db.select().from(schema.users);
    const [app] = await db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "phones", name: "Phones", ownerUserId: user?.id })
      .returning();
    const deps = { db, blobs: singleStoreResolver(t.adapters.platformBlobs), appSandbox: sandbox };
    const kept = await submitAppVersion(
      { ...deps, rateLimiter: t.adapters.rateLimiter },
      {
        ...{ orgId, appId: app?.id ?? "", base: null, files: source({ "index.ts": INDEX }) },
        ...{ message: "First", by: { userId: user?.id ?? null } },
      },
    );
    if (!kept.ok) throw new Error(JSON.stringify(kept));
    const org = `/api/app/organizations/${orgId}`;
    const its = `${org}/workspace-apps/phones`;
    const ask = async (by: Browser, path: string, init?: Parameters<Browser>[1]) => {
      const res = await by(`${its}${path}`, init);
      const said = (await res.json().catch(() => ({}))) as Record<string, never>;
      return { status: res.status, ...(said as Record<string, unknown>) } as Record<string, unknown> & {
        status: number;
      };
    };
    const { request } = (await ask(owner, "/access")) as unknown as {
      request: { id: string; pieces: { id: string }[] };
    };
    await owner(`${org}/workspace-app-requests/${request.id}/decide`, {
      json: { approve: request.pieces.map(({ id }) => ({ id })) },
    });
    await db.insert(schema.workspaceAppAudience).values({ orgId, appId: app?.id ?? "", level: "use" });
    const member = await joinByInvitation(t, owner, orgId, "member@example.com");

    const calls = (by: Browser, tool: string, key: string) =>
      ask(by, "/page/call", { json: { tool, input: { key }, watch: false } });
    await calls(owner, "pair", "1");
    await calls(member, "pair", "2");
    await calls(member, "drops", "2");
    const { accounts } = (await ask(owner, "/accounts")) as { accounts: unknown } as { accounts: object[] };
    expect(accounts).toMatchObject([
      { account: "phone", held: { at: "/phones" }, many: { total: 2, broken: 1 }, form: null, signIn: null },
    ]);
    // Nobody fills one in: it is paired on the app's page.
    expect(await ask(owner, "/accounts/phone", { method: "PUT", json: { over: null, fields: {} } })).toMatchObject({
      status: 409,
      error: { code: "workspace_app.account_on_page" },
    });
    const keysOf = async (by: Browser, query = "") =>
      ((await ask(by, `/accounts/phone/keys${query}`)) as unknown as { keys: object[] }).keys;
    expect(await keysOf(owner)).toMatchObject([
      { key: "2", connectedAs: "+55 2", why: "app", said: "Removed on the phone" },
      { key: "1", connectedAs: "+55 1", why: null },
    ]);
    expect(await keysOf(owner, "?search=55%201")).toMatchObject([{ key: "1" }]);
    expect(await keysOf(member)).toMatchObject([{ key: "2" }]);

    const end = (by: Browser, key: string) => ask(by, `/accounts/phone?key=${key}`, { method: "DELETE" });
    expect((await end(member, "1")).status).toBe(403);
    expect((await end(member, "2")).status).toBeLessThan(300);
    expect(await keysOf(owner)).toMatchObject([{ key: "1" }]);

    // The service was down, each time.
    await db.update(schema.workspaceAppAccountChanges).set({ haltedAt: new Date(), attempts: 5 });
    const decide = (by: Browser, act: string) => ask(by, "/accounts/phone/changes", { json: { act } });
    expect((await decide(member, "discard")).status).toBe(404);
    const count = (await db.select().from(schema.workspaceAppAccountChanges)).length;
    expect(await decide(owner, "discard")).toMatchObject({ status: 200, count });
    expect(await decide(owner, "retry")).toMatchObject({ status: 200, count: 0 });
  } finally {
    await t.close();
  }
}, 30_000);
