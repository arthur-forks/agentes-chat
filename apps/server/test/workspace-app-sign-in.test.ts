/** A Sign-in client's return address and the routes around it (ADR 0408 §6): who finishes a sign-in, and where they go on. */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, schema } from "@agenteschat/db";
import {
  enableProductEvents,
  forgetAppsUsed,
  PRODUCT_EVENT_JOB,
  type ProductEventPayload,
  submitAppVersion,
} from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { until } from "../../../packages/engine/test/stream-fixtures";
import type { AppExtras } from "../src/routes/app/extras";
import { fakeAppDatabases } from "./fake-app-databases";
import { type Browser, browser, createTestServer, joinByInvitation, signUp, type TestServer } from "./harness";

const INDEX = `
import { account, defineApp, oauth2, query, z } from "@agenteschat/app";
export default defineApp({
  name: "Files", description: "Files of a service.", language: "en",
  accounts: { drive: account({ scope: "app", hosts: ["api.example.com"], auth: oauth2({
    authorizationUrl: "https://login.example.com/authorize",
    tokenUrl: "https://login.example.com/token",
    scopes: ["files.read"],
  }) }) },
  tools: { held: query({ description: "What it holds", input: z.object({}) }, (ctx) => ctx.accounts.drive.get()) },
});
`;
const SECRET = "a client's secret";

const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());
let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** A workspace whose one app signs in at a service, with the client its owner pasted. */
async function desk(index = INDEX, more: Record<string, string> = {}) {
  const codes: string[] = [];
  const appSignInWire = {
    tokens: async (_url: string, _client: unknown, params: Record<string, string>) => {
      codes.push(params.code as string);
      return { token: `token-for-${params.code}`, refresh: null, lastsMs: null, method: "client_secret_post" };
    },
  } as unknown as AppExtras["appSignInWire"];
  const { appDatabases, start } = fakeAppDatabases();
  t = await createTestServer({ appSandbox: sandbox, appDatabases, appSignInWire, env: { ALLOW_SIGNUP: "true" } });
  await start(t);
  const { db } = t;
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { organization } = (await (await owner("/api/app/organizations", { json: { name: "Acme" } })).json()) as {
    organization: { id: string };
  };
  const orgId = organization.id;
  const [user] = await db.select().from(schema.users);
  const [app] = await db
    .insert(schema.workspaceApps)
    .values({ orgId, handle: "files", name: "Files", ownerUserId: user?.id })
    .returning();
  const kept = await submitAppVersion(
    {
      db,
      blobs: singleStoreResolver(t.adapters.platformBlobs),
      appSandbox: sandbox,
      rateLimiter: t.adapters.rateLimiter,
    },
    {
      orgId,
      appId: app?.id ?? "",
      base: null,
      files: source({ "index.ts": index, ...more }),
      message: "First",
      by: { userId: user?.id ?? null },
    },
  );
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const org = `/api/app/organizations/${orgId}`;
  const json = async (res: Response | Promise<Response>) => (await res).json() as Promise<Record<string, unknown>>;
  const { request } = (await json(owner(`${org}/workspace-apps/files/access`))) as {
    request: { id: string; pieces: { id: string }[] } | null;
  };
  if (request)
    await owner(`${org}/workspace-app-requests/${request.id}/decide`, {
      json: { approve: request.pieces.map(({ id }) => ({ id })) },
    });
  const drive = async (by: Browser = owner) => {
    const { accounts } = (await json(by(`${org}/workspace-apps/files/accounts`))) as { accounts: Drive[] };
    return accounts[0] as Drive;
  };
  const paste = async () => {
    const { signIn } = await drive();
    const id = signIn.paste?.workspace.id as string;
    await owner(`${org}/workspace-app-sign-in-clients/${id}`, {
      method: "PUT",
      json: { clientId: "client-1", secret: SECRET, of: { app: "files", account: "drive" } },
    });
    return id;
  };
  /** The owner is sent to the service, from `returnTo`, and this is what the service sends back. */
  const leave = async (returnTo: string) => {
    const { url } = (await json(
      owner(`${org}/workspace-apps/files/accounts/drive/sign-in`, { json: { over: null, returnTo } }),
    )) as { url: string };
    const asked = new URL(url).searchParams;
    const back = new URL(asked.get("redirect_uri") as string).pathname;
    return { back, state: asked.get("state") as string };
  };
  return { t, db, owner, orgId, org, json, drive, paste, leave, codes };
}
interface Drive {
  state: string;
  form: { over: string | null } | null;
  signIn: {
    host: string;
    client: { clientId: string } | null;
    paste: { workspace: { id: string; returnUrl: string } } | null;
  };
}
const to = (res: Response) => new URL(res.headers.get("location") as string, "https://none.example");

describe("signing in at a service for an app's account", () => {
  test("needs a client, which whoever manages the workspace's apps pastes once and nobody reads back", async () => {
    const { t, owner, org, json, drive, paste, orgId } = await desk();
    expect((await drive()).signIn).toMatchObject({ host: "login.example.com", client: null });
    const start = await owner(`${org}/workspace-apps/files/accounts/drive/sign-in`, { json: { over: null } });
    expect([start.status, await start.json()]).toMatchObject([
      409,
      { error: { code: "workspace_app.no_sign_in_client", params: { host: "login.example.com" } } },
    ]);
    expect(await json(owner(`${org}/workspace-app-sign-in-clients`))).toMatchObject({
      clients: [],
      wanted: [{ host: "login.example.com", app: { handle: "files" }, account: "drive", registers: false }],
    });
    const id = await paste();
    expect((await drive()).signIn.client).toMatchObject({ clientId: "client-1" });
    const list = await (await owner(`${org}/workspace-app-sign-in-clients`)).text();
    expect(JSON.parse(list)).toMatchObject({
      clients: [{ id, hasSecret: true, savedBy: { name: "owner" } }],
      wanted: [],
    });
    expect(list).not.toContain(SECRET);

    const member = browser(t);
    const joined = (await (await signUp(member, "member@example.com")).json()) as { user: { id: string } };
    await t.db.insert(schema.organizationMembers).values({ orgId, userId: joined.user.id, role: "member" });
    expect((await member(`${org}/workspace-app-sign-in-clients`)).status).toBe(403);
    expect((await member(`${org}/workspace-app-sign-in-clients/${id}`, { method: "DELETE" })).status).toBe(403);
  });

  test("in the browser it is finished on the way back, once, and the page reads how it ended", async () => {
    const { owner, org, json, drive, paste, leave, codes } = await desk();
    await paste();
    const { back, state } = await leave("/org/x/app-manage/files?tab=reach");
    const res = await owner(`${back}?state=${state}&code=c1`);
    const at = to(res);
    expect([res.status, at.pathname, at.searchParams.get("tab")]).toEqual([302, "/org/x/app-manage/files", "reach"]);
    expect(res.headers.get("location")).not.toContain(state);
    const id = at.searchParams.get("app_sign_in");
    expect(await json(owner(`${org}/workspace-app-sign-ins/${id}`))).toMatchObject({
      app: { handle: "files" },
      account: "drive",
      ended: "connected",
      waits: false,
    });
    expect((await drive()).state).toBe("connected");
    // The browser's own Back, to the same address again: how it ended, and the code isn't taken twice.
    expect(to(await owner(`${back}?state=${state}&code=c1`)).searchParams.get("app_sign_in")).toBe(id as string);
    expect(codes).toEqual(["c1"]);
  });

  test("with no session there it is the sign-in page first, and someone else's session finishes nothing", async () => {
    const { t, owner, drive, paste, leave, codes } = await desk();
    await paste();
    const { back, state } = await leave("/");
    const path = `${back}?state=${state}&code=c1`;
    const nobody = to(await browser(t)(path));
    expect(nobody.pathname).toBe("/login");
    const other = browser(t);
    await signUp(other, "other@example.com");
    expect(to(await other(path)).searchParams.get("app_sign_in")).toBe("over");
    expect(codes).toEqual([]);
    expect(to(await owner(path)).searchParams.get("app_sign_in")).not.toBe("over");
    expect((await drive()).state).toBe("connected");
  });

  test("one started in the phone's or the desktop app goes back there, which finishes it with its own session", async () => {
    const { owner, org, orgId, json, drive, paste, leave } = await desk();
    await paste();
    const phone = await leave("app:connectors");
    const link = new URL(
      (await browser(t as TestServer)(`${phone.back}?state=${phone.state}&code=c1`)).headers.get("location") as string,
    );
    expect([link.protocol, link.searchParams.get("org"), link.searchParams.get("state")]).toEqual([
      "agenteschat:",
      orgId,
      `app_sign_in:${phone.state}`,
    ]);
    expect((await drive()).state).toBe("not_connected");
    const done = (json: object) => owner(`${org}/workspace-app-sign-ins/complete`, { json });
    expect(await json(done({ state: phone.state, code: "c1" }))).toMatchObject({ ended: "connected" });
    expect((await done({ state: phone.state, code: "c1" })).status).toBe(409);

    // Refused at the service: there is nothing to finish, only how it ended.
    const [{ over } = { over: null }] = await (t as TestServer).db
      .select({ over: schema.workspaceAppAccounts.revision })
      .from(schema.workspaceAppAccounts);
    const { url } = (await json(
      owner(`${org}/workspace-apps/files/accounts/drive/sign-in`, { json: { over, returnTo: "desktop:/org/x" } }),
    )) as { url: string };
    const asked = new URL(url).searchParams;
    const back = new URL(asked.get("redirect_uri") as string).pathname;
    const page = to(await browser(t as TestServer)(`${back}?state=${asked.get("state")}&error=access_denied`));
    const desktop = decodeURIComponent(page.href);
    expect(desktop).toContain("agenteschat://desktop/connectors/oauth");
    const id = /code=([0-9a-f-]{36})/.exec(desktop)?.[1];
    expect(await json(owner(`${org}/workspace-app-sign-ins/${id}`))).toMatchObject({
      ended: "denied",
      returnTo: "/org/x",
    });
  });

  test("whoever meets the card in place of the page uses the app, to product analytics, once they answered it", async () => {
    const page = { "page.tsx": "export default function Page() { return <p>here</p>; }" };
    const { db, org, owner } = await desk(INDEX.replace('scope: "app"', 'scope: "person"'), page);
    enableProductEvents(true);
    forgetAppsUsed();
    const used = async () => {
      const jobs = await db.select().from(schema.outbox).where(eq(schema.outbox.kind, PRODUCT_EVENT_JOB));
      return jobs.flatMap(({ payload }) => (payload as unknown as ProductEventPayload).items.map(({ event }) => event));
    };
    try {
      const files = `${org}/workspace-apps/files`;
      const opened = await (await owner(`${files}/page`)).json();
      expect(opened).toMatchObject({ page: { version: 1 }, lending: { shows: "card" } });
      await Bun.sleep(20);
      expect(await used()).toEqual([]);
      expect((await owner(`${files}/lending/answered`, { json: { accounts: ["drive"] } })).status).toBe(204);
      await until(async () => (await used()).includes("app_used"), "the event is queued");
    } finally {
      enableProductEvents(false);
    }
  });

  test("a person's own account: the app asks for it, they lend it as they sign in, change how, and take it back", async () => {
    const { db, owner, org, orgId, json, drive, paste } = await desk(INDEX.replace('scope: "app"', 'scope: "person"'));
    await paste();
    const [app] = await db.select({ id: schema.workspaceApps.id }).from(schema.workspaceApps);
    await db.insert(schema.workspaceAppAudience).values({ orgId, appId: app?.id ?? "", level: "use" });
    const member = await joinByInvitation(t as TestServer, owner, orgId, "member@example.com");
    const files = `${org}/workspace-apps/files`;
    const lending = async (by: Browser) => (await json(by(`${files}/page/now`))).lending;
    expect(await lending(member)).toEqual({ shows: "card", why: "not_lent", account: "drive" });
    expect((await member(`${files}/lending/answered`, { json: { accounts: ["drive"] } })).status).toBe(204);
    expect(await lending(member)).toMatchObject({ shows: "strip" });

    const lends = { away: true, hosts: ["api.example.com"] };
    const start = (json: object) => member(`${files}/accounts/drive/sign-in`, { json: { over: null, ...json } });
    expect((await start({})).status).toBe(409);
    const asked = new URL((await json(start({ lends }))).url as string).searchParams;
    const back = new URL(asked.get("redirect_uri") as string).pathname;
    await member(`${back}?state=${asked.get("state")}&code=c1`);
    expect(await lending(member)).toBeNull();
    const mine = await drive(member);
    expect(mine).toMatchObject({ state: "connected", own: { away: true, newHosts: [], takenBackAt: null } });
    // Whoever looks after the app reads that each person connects their own, and nothing of who did.
    expect(await drive()).toMatchObject({ state: "not_connected", own: { away: false } });

    const own = `${files}/accounts/drive/own`;
    const change = { over: mine.form?.over, hosts: lends.hosts, away: false };
    expect(await json(member(own, { method: "PUT", json: change }))).toMatchObject({
      accounts: [{ own: { away: false } }],
    });
    const list = async (by: Browser) => (await json(by(`${org}/me/workspace-apps`))).apps;
    expect(await list(member)).toMatchObject([
      { app: { handle: "files" }, muted: false, accounts: [{ account: "drive", away: false, needsReconnect: false }] },
    ]);
    expect(await list(owner)).toMatchObject([{ accounts: [] }]);
    expect((await owner(own, { method: "DELETE" })).status).toBe(404);
    expect(await json(member(own, { method: "DELETE" }))).toMatchObject({
      accounts: [{ state: "not_connected", own: { takenBackAt: expect.any(String) } }],
    });
    expect(await lending(member)).toMatchObject({ shows: "strip" });
  });

  test("a client that is removed says how many accounts stop, and stops them", async () => {
    const { db, owner, org, json, drive, paste, leave, orgId } = await desk();
    const id = await paste();
    const { back, state } = await leave("/");
    await owner(`${back}?state=${state}&code=c1`);
    const remove = (accounts: number) =>
      owner(`${org}/workspace-app-sign-in-clients/${id}?accounts=${accounts}`, { method: "DELETE" });
    expect(await json(remove(0))).toMatchObject({
      error: { code: "workspace_app.sign_in_client_in_use", params: { accounts: 1, host: "login.example.com" } },
    });
    expect(await json(remove(1))).toMatchObject({ clients: [] });
    expect(await drive()).toMatchObject({ state: "needs_reconnect", why: "client_gone" });
    const audited = await db
      .select({ action: schema.auditLog.action, details: schema.auditLog.details })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, orgId), eq(schema.auditLog.targetType, "workspace_app_sign_in_client")));
    expect(audited.map((one) => one.action).sort()).toEqual([
      "workspace_app.sign_in_client_removed",
      "workspace_app.sign_in_client_saved",
    ]);
    expect(JSON.stringify(audited)).not.toContain(SECRET);
  });

  test("while apps are off its address says it is over", async () => {
    t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
    const res = await browser(t)(`/api/app/workspace-app-sign-in/${crypto.randomUUID()}?state=s&code=c`);
    expect([res.status, to(res).searchParams.get("app_sign_in")]).toEqual([302, "over"]);
  });
});
