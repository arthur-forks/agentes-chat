/** A person lets a Workspace app read in their name over HTTP, reads what it read, and stops it (ADR 0409 §7, §8). */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { eq, schema } from "@agenteschat/db";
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
  "index.ts": `import { defineApp, query, z } from "@agenteschat/app";
export default defineApp({ name: "To answer", description: "What waits on you", language: "en",
  lentView: { label: "Finds what waits on you" },
  tools: { rooms: query({ description: "Lists them", input: z.object({ of: z.string() }), output: z.number() },
    async (ctx, { of }) => (await ctx.workspace.as(of).channels.list()).channels.length) },
});`,
};

test("it reads while they let it, and only they read what of", async () => {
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
  const [channel] = await db.select().from(schema.channels).where(eq(schema.channels.orgId, orgId));
  await db.insert(schema.channelMembers).values({ orgId, channelId: channel?.id as string, userId: bia });
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "to-answer", name: "To answer", ownerUserId })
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
  await db.insert(schema.workspaceAppAudience).values({ orgId, appId, level: "use" });

  const at = `/api/app/organizations/${orgId}/workspace-apps/to-answer`;
  // biome-ignore lint/suspicious/noExplicitAny: what a route answers.
  const ask = async (who: Browser, path: string, init?: object): Promise<any> =>
    (await who(`${at}${path}`, init as never)).json();
  const { request } = await ask(owner, "/access");
  expect(request.pieces).toEqual([{ id: "view", kind: "view", label: "Finds what waits on you" }]);
  const decide = `/api/app/organizations/${orgId}/workspace-app-requests/${request.id}/decide`;
  await owner(decide, { json: { approve: [{ id: "view" }] } });

  const rooms = () => ask(member, "/page/call", { json: { tool: "rooms", input: { of: bia }, watch: false } });
  const refused = { ok: false, error: { code: "not_lent", what: "channels", reason: "view" } };
  expect(await rooms()).toMatchObject(refused);
  expect((await ask(member, "/page")).lending).toEqual({ shows: "card", why: "not_lent", account: null });
  expect(await ask(member, "/view", { method: "PUT", json: { away: false, history: true } })).toMatchObject({
    lent: { away: false, history: true },
  });
  expect(await rooms()).toMatchObject({ ok: true, value: 1 });
  expect(await ask(owner, "/access")).toMatchObject({ view: { used: true, lent: 1 }, viewMissing: null });

  const reads = async (who: Browser, query = "") => (await ask(who, `/view/reads${query}`)).reads;
  expect(await reads(member)).toMatchObject([{ kind: "channel", channel: null, reads: 1, away: null }]);
  expect(await reads(member, "?kind=wiki")).toEqual([]);
  // Nobody else's to read, whoever they are.
  expect(await reads(owner)).toEqual([]);
  expect(await ask(owner, "/view")).toMatchObject({ lent: null });

  expect(await ask(member, "/view", { method: "DELETE" })).toMatchObject({
    lent: null,
    takenBackAt: expect.any(String),
  });
  expect(await rooms()).toMatchObject(refused);
  expect(await reads(member)).toHaveLength(1);
  const mine = await (await member(`/api/app/organizations/${orgId}/me/workspace-apps`)).json();
  expect(mine).toMatchObject({ apps: [{ view: null, closed: false }] });
}, 30_000);
