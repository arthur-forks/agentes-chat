/** An app's own conversation over HTTP and the live socket (ADR 0412 §12): who is in it, and until when. */
import { afterAll, expect, test } from "bun:test";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { setReleased } from "@agenteschat/engine";
import { browser, createTestServer, joinByInvitation, listen, ORIGIN, seedOrg, signUp } from "./harness";

const BUILT = {
  ...{ declaration: { name: "Shop" }, pieces: [], appPackage: "1" },
  ...{ compatibilityDate: "2026-12-01", compatibilityFlags: [] },
};
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

test("whoever may have the app changed writes in its conversation, and loses its live line with the level", async () => {
  const t = await createTestServer({ appSandbox: sandbox, env: { ALLOW_SIGNUP: "true" } });
  const server = listen(t);
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const [user] = await t.db.select().from(schema.users);
    const editor = await joinByInvitation(t, owner, orgId, "bia@example.com");
    const bia = (await t.db.select().from(schema.users)).find(({ email }) => email === "bia@example.com")?.id ?? "";
    await t.db.insert(schema.agentScopes).values({ orgId, agentId, scope: "apps:build" });
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "shop", name: "Shop", ownerUserId: user?.id, builderAgentId: agentId })
      .returning();
    const appId = app?.id ?? "";
    await t.db.insert(schema.workspaceAppAudience).values({ orgId, appId, userId: bia, level: "edit" });

    const at = `/api/app/organizations/${orgId}`;
    // biome-ignore lint/suspicious/noExplicitAny: what each answers is what the test says of it
    const ask = async (by: typeof owner, path: string, json?: object): Promise<any> => {
      const res = await by(`${at}/${path}`, json && { method: "POST", json });
      return { status: res.status, ...((await res.json()) as object) };
    };
    expect(await ask(editor, "workspace-apps/shop/conversation")).toMatchObject({
      ...{ status: 200, app: { id: appId, name: "Shop" }, conversation: null, count: 0 },
      builder: { id: agentId, name: "Dev" },
    });
    const opened = await ask(editor, "workspace-apps/shop/conversation", {});
    const { channelId, rootId } = opened.conversation;
    const say = (by: typeof owner, appRef: object) =>
      ask(by, `channels/${channelId}/messages`, { body: "Bigger, please", threadId: rootId, appRef });
    expect(await say(editor, { route: "/orders", mark: { path: "main>h1", words: "Orders" } })).toMatchObject({
      status: 201,
      appRef: { appId, name: "Shop", route: "/orders", version: null, mark: { path: "main>h1", number: 1 } },
    });
    expect(await say(editor, { route: "/", version: 9 })).toMatchObject({
      ...{ status: 400, error: { code: "message.app_ref" } },
    });
    expect(await ask(editor, "workspace-apps/shop/conversation/fix", { page: { route: "/" } })).toMatchObject({
      ...{ status: 200, channelId, threadId: rootId, author: { type: "person", id: bia } },
    });

    const frames: Record<string, unknown>[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/ws?orgId=${orgId}`, {
      headers: { origin: ORIGIN, cookie: editor.cookie() },
    } as unknown as string[]);
    ws.onmessage = ({ data }) => void frames.push(JSON.parse(String(data)));
    const heard = async (type: string) => {
      for (let i = 0; i < 250 && !frames.some((frame) => frame.type === type); i++) await Bun.sleep(20);
      return frames.find((frame) => frame.type === type);
    };
    await heard("ready");
    ws.send(JSON.stringify({ type: "subscribe", channelId }));
    expect(await heard("subscribed")).toEqual({ type: "subscribed", channelId });

    const out = { changes: [{ who: { type: "person", id: bia }, level: "use" }] };
    expect((await ask(owner, "workspace-apps/shop/access", out)).status).toBe(200);
    await t.drain();
    expect(await heard("unsubscribed")).toEqual({ type: "unsubscribed", channelId, reason: "revoked" });
    expect((await ask(editor, "workspace-apps/shop/conversation")).status).toBe(403);
    expect((await ask(editor, `channels/${channelId}/messages`)).status).toBe(403);
    ws.close();
  } finally {
    await Promise.race([server.stop(true), Bun.sleep(500)]);
    await t.close();
  }
}, 60_000);

test("a rebuild that failed is told over the app's Versions, and a press there asks its builder with what broke", async () => {
  const t = await createTestServer({ appSandbox: sandbox, env: { ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const [user] = await t.db.select().from(schema.users);
    await t.db.insert(schema.agentScopes).values({ orgId, agentId, scope: "apps:build" });
    const [app] = await t.db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "shop", name: "Shop", ownerUserId: user?.id, builderAgentId: agentId })
      .returning();
    const appId = app?.id ?? "";
    const [live] = await t.db
      .insert(schema.workspaceAppVersions)
      .values({ ...{ orgId, appId, number: 1, message: "First", protocol: 1, kitMajor: 1 }, ...BUILT })
      .returning();
    await t.db.update(schema.workspaceApps).set({ liveVersionId: live?.id });
    const at = `/api/app/organizations/${orgId}/workspace-apps/shop`;
    // biome-ignore lint/suspicious/noExplicitAny: what each answers is what the test says of it
    const ask = async (path: string, json?: object): Promise<any> => {
      const res = await owner(`${at}/${path}`, json && { method: "POST", json });
      return { status: res.status, ...((await res.json()) as object) };
    };
    expect(await ask("versions")).toMatchObject({ status: 200, rebuild: null });
    expect(await ask("conversation/fix", { rebuild: true })).toMatchObject({
      ...{ status: 409, error: { code: "workspace_app.no_failed_rebuild" } },
    });

    setReleased({ kit: [1, 2] });
    await t.db.insert(schema.workspaceAppRebuilds).values({
      ...{ appId, orgId, versionId: live?.id ?? "", protocol: 1, kitMajor: 2 },
      problems: [{ kind: "types", file: "page.tsx", line: 12, text: "no such prop" }],
    });
    expect(await ask("versions")).toMatchObject({
      rebuild: { version: 1, made: null, problems: ["page.tsx, line 12: no such prop"] },
    });
    const posted = await ask("conversation/fix", { rebuild: true });
    expect(posted).toMatchObject({ status: 200, author: { type: "person", id: user?.id } });
    expect(JSON.stringify(posted.meta)).toContain("page.tsx, line 12: no such prop");
  } finally {
    setReleased();
    await t.close();
  }
});
