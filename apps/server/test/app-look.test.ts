/**
 * What the page of an agent's look at an app asks this server for (ADR 0412 §11): by the address's ticket and the key it
 * gives, whoever else may be signed in there, and only for as long as the look lasts.
 */
import { afterAll, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { beginLook, endLook, setOrgStanding, submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, ORIGIN, seedOrg, signUp } from "./harness";

const INDEX = `import { defineApp, mutation, query, z } from "@agenteschat/app";
export default defineApp({ name: "Shop", description: "Orders", language: "en", tools: {
  who: query({ description: "Who looks", input: z.object({}) }, async (ctx) => (ctx.caller as any).person.name),
  tell: mutation({ description: "Tells", input: z.object({}) }, async (ctx) => {
    await ctx.notifications.raise({ key: "k", to: "audience", title: "An order came in" });
  }),
} });
`;
const PAGE = "export default function Page() { return <p>Orders</p>; }";
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

test("a look's page is given what its ticket and key stand for, and nothing by a session", async () => {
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
    const [agent] = await db.select().from(schema.agents);
    const deps = {
      ...{ db, blobs: singleStoreResolver(t.adapters.platformBlobs), appSandbox: sandbox },
      rateLimiter: t.adapters.rateLimiter,
    };
    const kept = await submitAppVersion(deps, {
      ...{ orgId, appId: app?.id ?? "", base: null, message: "The first", by: { userId } },
      files: source({ "index.ts": INDEX, "page.tsx": PAGE }),
    });
    if (!kept.ok) throw new Error(JSON.stringify(kept));

    const cookie = owner.cookie();
    // biome-ignore lint/suspicious/noExplicitAny: what each answers is what the test says of it
    const ask = async (what: string, secret: string | null, json: object = {}, more = {}): Promise<any> => {
      const res = await t.app.request(`${ORIGIN}/api/app-look/${what}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(secret && { authorization: `Bearer ${secret}` }), ...more },
        body: JSON.stringify(json),
      });
      if (res.status !== 413) expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("set-cookie")).toBeNull();
      return { status: res.status, ...((await res.json()) as object) };
    };
    const begin = () => beginLook(db, { orgId, app: app?.id ?? "", userId, agentId: agent?.id ?? "" });
    const who = { tool: "who", input: {}, watch: true };

    // A session is nothing here, and neither is a key that nobody was given.
    for (const [secret, status] of [
      [null, 401],
      ["short", 401],
      ["x".repeat(43), 404],
    ] as const)
      for (const what of ["open", "call"]) expect((await ask(what, secret, who, { cookie })).status).toBe(status);

    const { id, ticket } = await begin();
    // The address opens the page and asks for nothing by itself.
    expect((await ask("call", ticket, who)).status).toBe(404);
    const opened = await ask("open", ticket);
    expect(opened).toMatchObject({ status: 200, viewer: { name: user?.name }, page: { version: 1 } });
    // Of what stands around the page for a person, and of the workspace, it is told nothing.
    expect(Object.keys(opened).sort()).toEqual(["accent", "key", "locale", "page", "standing", "status", "viewer"]);
    expect(await ask("open", ticket)).toMatchObject({ status: 404, error: { code: "workspace_app.look_over" } });

    const { key } = opened;
    expect(await ask("call", key, who)).toMatchObject({ value: { ok: true, value: user?.name } });
    expect(await ask("call", key, { tool: "tell", input: {}, watch: false })).toMatchObject({
      value: { ok: false, error: { code: "read_only", reason: "look" } },
    });
    expect(await ask("names", key, { things: [{ kind: "person", id: userId }] })).toMatchObject({
      value: [{ name: user?.name }],
    });
    expect((await ask("people", key, { typed: "" })).value.people).toMatchObject([{ name: user?.name }]);
    for (const what of ["picture", "length"])
      expect((await ask(what, key, { ref: "made up", width: 960 })).value ?? null).toBeNull();
    expect((await ask("names", key, { things: [] })).status).toBe(400);
    expect((await ask("fault", key, { message: "x".repeat(20_000) })).status).toBe(400);
    expect((await ask("fault", key, { message: "It broke" })).status).toBe(200);
    // The key is one of a look, and of nothing else that the product has.
    const elsewhere = await t.app.request(`${ORIGIN}/api/app/organizations/${orgId}/workspace-apps/shop/page`, {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(elsewhere.status).toBe(401);

    expect(await endLook(db, id)).toEqual({ opened: true, refused: ["tell"], faults: [{ message: "It broke" }] });
    for (const what of ["call", "names", "people", "fault"])
      expect(
        (await ask(what, key, { ...who, things: [{ kind: "person", id: userId }], typed: "", message: "x" })).status,
      ).toBe(404);

    // Nothing of a suspended workspace runs, by a look that began before it either.
    const left = await ask("open", (await begin()).ticket);
    const pubsub = t.adapters.pubsub;
    await setOrgStanding({ db, pubsub }, orgId, { state: "suspended", reason: "abuse", notice: "silent" });
    const after = await ask("call", left.key, who);
    expect(after.value?.ok ?? false).toBe(false);
    expect(await db.$count(schema.workspaceAppNotices)).toBe(0);
  } finally {
    await t.close();
  }
}, 60_000);
