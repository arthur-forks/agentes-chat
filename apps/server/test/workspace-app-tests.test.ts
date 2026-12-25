/** The routes of a Version's page opened as a test (ADR 0412 §9, §10): who opens one, what it asks by, and what it did. */
import { afterAll, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const INDEX = `import { defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Shop", description: "Orders", language: "en", tools: {
  who: query({ description: "Who looks", input: z.object({}) }, async (ctx) => (ctx.caller as any).person.level),
  tell: mutation({ description: "Tells", input: z.object({ to: z.string() }) }, async (ctx, { to }) => {
    await ctx.notifications.raise({ key: "k", to: { person: to }, title: "An order came in", waits: true });
  }),
} });
`;
const PAGE = "export default function Page() { return <p>Orders</p>; }";
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

test("a Version's page is opened as a test by who may change the app, and what it did is read after", async () => {
  const { appDatabases, start } = fakeAppDatabases();
  const t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  try {
    await start(t);
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId } = await seedOrg(owner);
    const { db } = t;
    const [user] = await db.select().from(schema.users);
    const userId = user?.id ?? "";
    const [app] = await db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "shop", name: "Shop", ownerUserId: userId })
      .returning();
    const appId = app?.id ?? "";
    const deps = {
      ...{ db, blobs: singleStoreResolver(t.adapters.platformBlobs), appSandbox: sandbox },
      rateLimiter: t.adapters.rateLimiter,
    };
    const submit = async (more: string, base: number | null) => {
      const kept = await submitAppVersion(deps, {
        ...{ orgId, appId, base, message: "A change", held: base !== null, by: { userId } },
        files: source({ "index.ts": INDEX + more, "page.tsx": PAGE }),
      });
      if (!kept.ok) throw new Error(JSON.stringify(kept));
    };
    await submit("", null);
    await submit("// The next one", 1);
    await db.insert(schema.workspaceAppAudience).values({ orgId, appId, level: "use" });
    const uses = await joinByInvitation(t, owner, orgId, "uses@example.com");

    const at = `/api/app/organizations/${orgId}/workspace-apps`;
    // biome-ignore lint/suspicious/noExplicitAny: what each answers is what the test says of it
    const ask = async (by: Browser, path: string, json?: object): Promise<any> => {
      const res = await by(`${at}/${path}`, json && { method: "POST", json });
      return { status: res.status, ...((await res.json()) as object) };
    };

    expect(await ask(owner, "shop/versions/2")).toMatchObject({ tries: true });
    expect(await ask(owner, "shop/versions/1")).toMatchObject({ tries: false });
    expect(await ask(uses, "shop/versions/2/test", {})).toMatchObject({
      ...{ status: 403, error: { code: "workspace_app.not_editor" } },
    });
    expect(await ask(owner, "shop/versions/1/test", {})).toMatchObject({
      ...{ status: 409, error: { code: "workspace_app.is_live", params: { version: 1 } } },
    });

    const opened = await ask(owner, "shop/versions/2/test", {});
    const { run } = opened.test;
    expect(opened).toMatchObject({
      ...{ status: 200, app: { name: "Shop" }, manages: false, lending: null, without: null },
      test: { of: appId, version: 2, pairing: null },
      page: { version: 2, kit: { frame: expect.any(String) } },
    });
    expect(opened.app.id).not.toBe(appId);
    expect((await ask(owner, "shop/page")).test).toBe(null);

    const of = opened.app.id;
    const call = (tool: string, input: object, played: object, by = owner) =>
      ask(by, `${of}/page/call`, { tool, input, watch: false, played });
    expect(await call("who", {}, { run })).toMatchObject({ value: "edit" });
    expect(await call("who", {}, { run, level: "use" })).toMatchObject({ value: "use" });
    expect(await ask(owner, `${of}/page/now?level=use&run=${run}`)).toMatchObject({
      ...{ version: 2, viewer: { level: "use" }, test: { run } },
    });
    expect((await call("who", {}, { run }, uses)).status).toBe(403);

    expect(await call("tell", { to: userId }, { run })).toMatchObject({ ok: true });
    const { runs } = await ask(owner, "shop/test-runs?version=2");
    expect(runs).toMatchObject([{ id: run, version: 2, does: "page", notDelivered: 1, realCalls: 0 }]);
    expect(await ask(owner, `shop/test-runs/${run}`)).toMatchObject({
      notReached: [
        { what: "notice", to: null, people: [user?.name ?? ""], said: { title: "An order came in", waits: true } },
      ],
    });
    expect((await ask(uses, "shop/test-runs?version=2")).status).toBe(404);
    expect(
      await (await owner(`/api/app/organizations/${orgId}/workspace-app-executions?app=shop&tests=2`)).json(),
    ).toMatchObject({ executions: [] });
    expect(await ask(owner, `${of}/page/pairing`, { act: "start" })).toMatchObject({
      status: 200,
      until: null,
      startable: false,
    });
  } finally {
    await t.close();
  }
}, 60_000);
