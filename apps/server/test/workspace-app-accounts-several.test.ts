/** The routes of a collection of accounts that people fill in (ADR 0408 §7): one by its key, and several from a file. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { APP_ACCOUNTS_FILE_BYTES, APP_ACCOUNTS_SENT_BYTES } from "@agenteschat/adapters/app-guards";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

setDefaultTimeout(60_000);
const INDEX = `
import { account, defineApp, plain, query, secret, secrets, z } from "@agenteschat/app";
const portal = account({ scope: "app", many: true, hosts: ["portal.example.com"],
  auth: secrets({ user: plain({ label: "User" }), pin: secret({ label: "PIN", readable: true }) }),
  check: async (ctx, key) => {
    const { user, pin } = await ctx.accounts.portal.get(key);
    if (user === "slow") await new Promise((resolve) => setTimeout(resolve, 1000));
    if (pin !== "pin of " + user) throw new Error("The portal knows no " + pin);
    return { as: "Client " + user };
  } });
export default defineApp({ name: "Portals", description: "The clients' portals", language: "en", accounts: { portal },
  tools: { list: query({ description: "Its clients", input: z.object({}) }, (ctx) => ctx.accounts.portal.list()) } });
`;
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

async function portals() {
  const { appDatabases, start } = fakeAppDatabases();
  const t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  await start(t);
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const { db } = t;
  const [user] = await db.select().from(schema.users);
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "portals", name: "Portals", ownerUserId: user?.id })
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
  const its = `${org}/workspace-apps/portals`;
  const access = (await (await owner(`${its}/access`)).json()) as { request: { id: string; pieces: { id: string }[] } };
  await owner(`${org}/workspace-app-requests/${access.request.id}/decide`, {
    json: { approve: access.request.pieces.map(({ id }) => ({ id })) },
  });
  await db.insert(schema.workspaceAppAudience).values({ orgId, appId: app?.id ?? "", level: "use" });
  const send = (by: Browser, csv: string | Blob, more: { files?: File[] } = {}) => {
    const body = new FormData();
    body.set("csv", new File([csv], "clients.csv"));
    for (const one of more.files ?? []) body.append("certificates", one);
    return by(`${its}/accounts/portal/several`, { method: "POST", body });
  };
  return { t, owner, orgId, its, send };
}
const linesOf = async (res: Response) =>
  (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("a collection's accounts come from a file, a line each as they are connected, and one is filled in anew by its key", async () => {
  const { t, owner, orgId, its, send } = await portals();
  try {
    const { accounts } = (await (await owner(`${its}/accounts`)).json()) as { accounts: object[] };
    expect(accounts).toMatchObject([
      { state: "not_connected", many: { total: 0, broken: 0, columns: ["key", "User", "PIN"] }, form: { over: null } },
    ]);
    const res = await send(owner, "key;User;PIN\r\n1;ada;pin of ada\r\n2;bob;hers\r\n");
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await linesOf(res)).toEqual([
      { kind: "read", total: 2, unnamed: 0 },
      { kind: "connected", row: 2, key: "1", unchecked: false },
      {
        ...{ kind: "failed", row: 3, key: "2", refusal: null },
        check: { why: "failed", said: "The portal knows no hers" },
      },
      { kind: "over", stopped: null },
    ]);
    const put = (json: object) => owner(`${its}/accounts/portal`, { method: "PUT", json });
    const fields = { user: { value: "bob" }, pin: { value: "pin of bob" } };
    expect(await (await put({ key: "2", over: null, fields })).json()).toMatchObject({
      check: null,
      accounts: [{ many: { total: 2 } }],
    });
    expect(await (await put({ key: "2", over: null, fields })).json()).toMatchObject({
      error: { code: "workspace_app.account_key_taken" },
    });
    const one = (await (await owner(`${its}/accounts/portal/key?key=2`)).json()) as { form: { over: string } };
    expect(one).toMatchObject({ key: "2", connectedAs: "Client bob", form: { fields: [{ kept: {} }, { kept: {} }] } });
    expect(JSON.stringify(one)).not.toContain("pin of");
    const again = { key: "2", over: one.form.over, fields: { ...fields, user: { keep: true } } };
    expect(await (await put(again)).json()).toMatchObject({ check: null });
    const member = await joinByInvitation(t, owner, orgId, "member@example.com");
    expect((await member(`${its}/accounts/portal/key?key=2`)).status).toBe(404);
    expect((await send(member, "key,User,PIN\n3,ada,pin of ada")).status).toBe(403);
  } finally {
    await t.close();
  }
});

test("a file that is too large, or can't be read, is refused, and the next one has its place", async () => {
  const { t, owner, send } = await portals();
  try {
    const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
    expect(await code(await send(owner, "x".repeat(APP_ACCOUNTS_FILE_BYTES + 1)))).toBe(
      "workspace_app.accounts_file_too_large",
    );
    const heavy = new File([new Uint8Array(APP_ACCOUNTS_SENT_BYTES)], "a.pfx");
    expect(await code(await send(owner, "key", { files: [heavy] }))).toBe("too_large");
    expect(await code(await send(owner, "User,PIN\nada,x"))).toBe("workspace_app.accounts_file_no_key");
    expect((await linesOf(await send(owner, "key,User,PIN\n1,ada,pin of ada"))).at(-1)).toEqual({
      kind: "over",
      stopped: null,
    });
  } finally {
    await t.close();
  }
});

test("whoever leaves ends it: what is connected stays, and the same file again goes on from there", async () => {
  const { t, owner, send } = await portals();
  try {
    const csv = "key,User,PIN\n1,ada,pin of ada\n2,slow,pin of slow\n3,bob,pin of bob";
    const res = await send(owner, csv);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let read = "";
    while (!read.includes('"connected"')) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`none was connected: ${read}`);
      read += new TextDecoder().decode(value);
    }
    await reader.cancel();
    for (;;) {
      const next = await send(owner, csv);
      // Its place is free once what was under way has ended.
      if (next.status === 409) {
        await next.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      expect((await linesOf(next)).map(({ kind }) => kind)).toEqual(["read", "had", "connected", "connected", "over"]);
      break;
    }
  } finally {
    await t.close();
  }
});
