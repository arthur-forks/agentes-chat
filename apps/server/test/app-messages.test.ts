/** What a Workspace app posts and what is answered there, over HTTP (ADR 0409 §10, ADR 0406 §6). */
import { afterEach, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { appAccess, decideReachRequest, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

const FILES = {
  "index.ts": `import { defineApp, mutation, need, z } from "@agenteschat/app";
const app = defineApp({ name: "Shop", description: "Says how the day went", language: "en",
  needs: { results: need.channel({ label: "Results", post: true }) },
  on: { message: async (ctx, { thread, text }) => {
    if (thread) await ctx.needs.results.reply(thread, { text: \`Heard: \${text}\` });
  } },
  tools: { say: mutation({ description: "Posts", input: z.object({}) }, (ctx) => ctx.needs.results.post({ text: "Closed", link: "/today" })) },
});
export default app;
`,
};
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

test("its owner reads that the answers to its posts are paused and has them go on, and its code answers in the thread", async () => {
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
  const { orgId, channelId } = await seedOrg(owner);
  const [user] = await t.db.select().from(schema.users);
  const userId = user?.id as string;
  const [app] = await t.db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "shop", name: "Shop", ownerUserId: userId })
    .returning();
  const appId = app?.id as string;
  const { platformBlobs, pubsub, rateLimiter } = t.adapters;
  const deps = { db: t.db, blobs: singleStoreResolver(platformBlobs), appSandbox: sandbox, rateLimiter, pubsub };
  const asked = { orgId, appId, base: null, files: source(FILES), message: "First", by: { userId } };
  const asking = { orgId, userId, app: "shop" };
  expect(await submitAppVersion(deps, asked)).toMatchObject({ ok: true, live: false });
  const { request } = await appAccess(t.db, asking);
  const place = { id: "place:results", place: { channel: channelId } };
  await decideReachRequest(deps, { ...asking, request: request?.id as string }, [place]);

  const org = `/api/app/organizations/${orgId}`;
  const at = `${org}/workspace-apps/shop`;
  // biome-ignore lint/suspicious/noExplicitAny: an answer of the API, held to what is expected of it.
  const read = async (path: string): Promise<any> => (await owner(path)).json();
  const said = await owner(`${at}/page/call`, { json: { tool: "say", input: {}, watch: false } });
  expect(await said.json()).toMatchObject({ ok: true });
  const [post] = (await read(`${org}/channels/${channelId}/messages`)).messages;
  expect(post).toMatchObject({
    author: { type: "app", id: appId },
    meta: { app: { name: "Shop", workspace: true, handle: "shop", link: "/today" } },
  });

  await t.db.insert(schema.workspaceAppHearing).values({
    ...{ orgId, appId, skipped: 5, failedInARow: 5, failedAt: new Date(), pausedAt: new Date() },
    error: { code: "failed", message: "Error: it broke" },
  });
  const answered = await owner(`${org}/channels/${channelId}/messages`, {
    json: { body: "Thanks", threadId: post.id },
  });
  expect(answered.status).toBe(201);
  const needs = [{ kind: "messages", skipped: 5, since: expect.any(String), failure: { cause: "threw" } }];
  expect((await read(`${at}/activity`)).needs).toMatchObject({ rows: needs, count: 1 });

  const member = browser(t);
  const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
  await t.db.insert(schema.organizationMembers).values({ orgId, userId: joined.user.id, role: "member" });
  expect((await member(`${at}/messages/resume`, { json: {} })).status).toBe(404);
  expect((await owner(`${at}/messages/resume`, { json: {} })).status).toBe(200);
  await t.drain();
  expect((await read(`${at}/activity`)).needs).toMatchObject({ rows: [], count: 0 });
  const { messages } = await read(`${org}/channels/${channelId}/messages?threadId=${post.id}`);
  expect(messages.map(({ body }: { body: string }) => body)).toContain("Heard: Thanks");
});
