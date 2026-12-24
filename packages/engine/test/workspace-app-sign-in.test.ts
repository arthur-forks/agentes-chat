/**
 * Signing in at a service for an App account (ADR 0408 §6): what goes there and to which address, who may bring a code
 * back, and what becomes of a sign-in as it is renewed, refused or loses its client. The service is one server on this
 * computer, met by names only this test's DNS knows. The app's own code runs in the fake App sandbox, built once.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { request as httpsRequest } from "node:https";
import {
  createMemoryBlobStore,
  createMemoryRateLimiter,
  type PubSub,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { type Database, eq, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AccountLends,
  type AppAccounts,
  type AppOutbound,
  type AppPageDeps,
  type AppSignInDeps,
  type AppVersionDeps,
  appAccess,
  appChanged,
  appVersionPage,
  arriveAppSignIn,
  callFromPage,
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  createAppAccounts,
  createAppExecutions,
  createAppOutbound,
  createAppWatchers,
  createLocalKeyWrapper,
  createSignInWire,
  decideReachRequest,
  disconnectAppAccount,
  drainOutbox,
  finishAppSignIn,
  listAppAccounts,
  listSignInClients,
  removeSignInClient,
  saveSignInClient,
  setAppsOn,
  startAppSignIn,
  submitAppVersion,
  sweepAppAccounts,
} from "../src/index";
import { allowOutbound } from "../src/net-guard";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { addMember, type Fixture, setup } from "./fixtures";

const PUBLIC_URL = "https://chat.example.com";
const LOGIN = "https://login.example.com";
const API = "https://api.example.com";
const CLIENT = { clientId: "client-1", secret: "s3cret+of/the client" };

interface Seen {
  host: string;
  path: string;
  method: string;
  headers: Headers;
  body: string;
}
/** What the services got, and what they answer. */
let seen: Seen[] = [];
const at = (path: string) => seen.filter((one) => one.path === path);
let answers: Record<string, (one: Seen) => Response | Promise<Response>>;
let service: Bun.Server<undefined>;
const sandbox = createFakeAppSandbox();
beforeAll(() => {
  service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname } = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      const one = { host, path: pathname, method: req.method, headers: req.headers, body: await req.text() };
      seen.push(one);
      return answers[pathname]?.(one) ?? new Response("nothing here", { status: 404 });
    },
  });
});
afterAll(() => {
  service.stop(true);
  return sandbox.close();
});
const request = ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
  const { method, path, headers, hostname } = options;
  const headersOf = { host: hostname, ...(headers as object) };
  return httpRequest(
    { hostname: "127.0.0.1", port: service.port, method, path, headers: headersOf, agent: false } as never,
    onAnswer,
  );
}) as unknown as typeof httpsRequest;
const network = { request, resolve: async () => [{ address: "93.184.216.34", family: 4 }] };

const index = (signIn: object = {}, check = "") => `
import { account, defineApp, mutation, oauth2, query, z } from "@agenteschat/app";

export default defineApp({
  name: "Files",
  description: "Files of a service.",
  language: "en",
  accounts: {
    drive: account({
      scope: "app",
      hosts: ["api.example.com"],
      auth: oauth2(${JSON.stringify({
        authorizationUrl: `${LOGIN}/authorize?access_type=offline`,
        tokenUrl: `${LOGIN}/token`,
        scopes: ["files.read"],
        ...signIn,
      })}),
      ${check}
    }),
  },
  tools: {
    held: query({ description: "What it holds", input: z.object({}) }, (ctx) => ctx.accounts.drive.get()),
    files: mutation({ description: "The files", input: z.object({}) }, async (ctx) => {
      const { token } = await ctx.accounts.drive.get();
      const answer = await fetch("${API}/files", { headers: { authorization: "Bearer " + token } });
      return { status: answer.status, text: await answer.text() };
    }),
  },
});
`;
const CHECK = `check: async (ctx) => {
  const { token } = await ctx.accounts.drive.get();
  const answer = await fetch("${API}/me", { headers: { authorization: "Bearer " + token } });
  if (!answer.ok) throw new Error("The service said " + (await answer.text()));
  return { as: await answer.text() };
},`;

let f: Fixture;
let app: { id: string; orgId: string };
let deps: AppPageDeps & AppVersionDeps & AppSignInDeps & { pubsub: PubSub };
let accounts: AppAccounts;
let outbound: AppOutbound;
/** The builds all of them share, by the source. */
const builds = new Map<string, ReturnType<typeof sandbox.build>>();
const WRAPPER = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");

/** What says the next token, and how long each lasts. */
let given: { count: number; lasts: number | undefined; rotates: boolean };
const tokenAnswer = () => {
  given.count++;
  return Response.json({
    access_token: `access-${given.count}`,
    token_type: "Bearer",
    ...(given.lasts === undefined ? {} : { expires_in: given.lasts }),
    ...(given.rotates || given.count === 1 ? { refresh_token: `refresh-${given.count}` } : {}),
  });
};

/** An app server as one replica of it: its own account service and its own way out, over the same database. */
function replica(db: Database = f.db) {
  const wire = createSignInWire(network);
  const accounts = createAppAccounts({ db, keyWrappers: [WRAPPER], wire });
  const outbound = createAppOutbound({ db, rateLimiter: createMemoryRateLimiter(), accounts, ...network });
  return { wire, accounts, outbound };
}
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  seen = [];
  given = { count: 0, lasts: 3600, rotates: true };
  answers = {
    "/token": tokenAnswer,
    "/files": ({ headers }) => new Response(`files for ${headers.get("authorization")}`),
    "/me": () => new Response("ada@example.com"),
  };
  const values = { orgId: f.org.id, handle: "files", name: "Files", ownerUserId: f.owner.id };
  const [made] = await f.db.insert(schema.workspaceApps).values(values).returning();
  app = { id: made?.id as string, orgId: f.org.id };
  const own = replica();
  ({ accounts, outbound } = own);
  const blobs = singleStoreResolver(createMemoryBlobStore());
  const appSandbox = {
    ...sandbox,
    build: (build: Parameters<typeof sandbox.build>[0]) => {
      const key = JSON.stringify(build.files);
      const made = builds.get(key) ?? sandbox.build(build);
      builds.set(key, made);
      return made;
    },
  };
  deps = {
    db: f.db,
    pubsub: f.pubsub,
    blobs,
    appSandbox,
    outbound,
    accounts,
    wire: own.wire,
    publicUrl: PUBLIC_URL,
    keyWrapper: WRAPPER,
    keyWrappers: [WRAPPER],
    executions: createAppExecutions({ db: f.db, blobs, appSandbox, appDatabases: null, outbound, accounts }).deps,
    rateLimiter: createMemoryRateLimiter(),
    watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
  };
});
afterEach(async () => {
  await outbound.settled();
  setAppsOn(false);
  allowOutbound();
  await f.close();
});

const asking = (userId = f.owner.id) => ({ orgId: app.orgId, userId, app: app.id });
/** A Version of the app, and all it asks approved as a person does it. */
async function goLive(files = index()) {
  const [row] = await f.db
    .select({ live: schema.workspaceAppVersions.number })
    .from(schema.workspaceApps)
    .innerJoin(schema.workspaceAppVersions, eq(schema.workspaceAppVersions.id, schema.workspaceApps.liveVersionId))
    .where(eq(schema.workspaceApps.id, app.id));
  const kept = await submitAppVersion(deps, {
    orgId: app.orgId,
    appId: app.id,
    base: row?.live ?? null,
    files: source({ "index.ts": files }),
    message: "",
    by: { userId: f.owner.id },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const { request } = await appAccess(f.db, asking());
  if (request)
    await decideReachRequest(
      deps,
      { ...asking(), request: request.id },
      request.pieces.map(({ id }) => ({ id })),
    );
  return { kept, request };
}
const drive = async (userId?: string) => {
  const [one] = await listAppAccounts(f.db, asking(userId), PUBLIC_URL);
  if (!one?.signIn) throw new Error("the app has no such account");
  return { ...one, signIn: one.signIn };
};
/** Whoever manages the workspace's apps pastes a client for the service: for every app of it, unless `alone`. */
async function paste(more: Partial<typeof CLIENT> = {}, alone = false) {
  const { paste } = (await drive()).signIn;
  if (!paste) throw new Error("nobody may paste one");
  const { id } = alone ? paste.app : paste.workspace;
  const at = { orgId: app.orgId, userId: f.owner.id, id };
  await saveSignInClient(deps, at, { ...CLIENT, ...more, of: { app: app.id, account: "drive" } });
  return id;
}
/** Sends a person to the service, who comes back with a code: at the address the service was given. */
async function leave(userId?: string, lends?: AccountLends) {
  const { form } = await drive(userId);
  const over = form?.over ?? null;
  const { url } = await startAppSignIn(deps, asking(userId), "drive", { over, returnTo: "/here", lends });
  const asked = new URL(url);
  const back = asked.searchParams.get("redirect_uri") as string;
  return { asked, clientId: back.split("/").at(-1) as string, state: asked.searchParams.get("state") as string };
}
async function signIn(userId = f.owner.id, lends?: AccountLends) {
  const { clientId, state } = await leave(userId, lends);
  const arrived = await arriveAppSignIn(deps, clientId, { state, code: "a-code" });
  expect(arrived).toMatchObject({ returnTo: "/here", brings: true });
  return finishAppSignIn(deps, { userId }, { state, code: "a-code" });
}
// biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
const call = async (tool: string, more: Partial<typeof deps> = {}): Promise<any> => {
  const answered = await callFromPage({ ...deps, ...more }, asking(), { tool, input: {}, watch: false });
  return answered.ok ? answered.value : answered.error;
};
const drain = () =>
  drainOutbox(f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(deps, { id: String(payload.appId), orgId: String(orgId) }, payload),
  });
/** Makes the account's token end `seconds` from now. */
const endsIn = (seconds: number) =>
  f.db.update(schema.workspaceAppAccountSignIns).set({ expiresAt: new Date(Date.now() + seconds * 1000) });
const formOf = ({ body }: Seen) => Object.fromEntries(new URLSearchParams(body));

test("a Version that asks for more at the service says so before it goes live", async () => {
  await goLive();
  await goLive(index({ scopes: ["files.read", "files.write"] }));
  const { changes } = await appVersionPage(deps, asking(), 2, 1);
  expect(changes).toEqual([
    {
      what: "account",
      change: "changed",
      name: "drive",
      hosts: { added: [], removed: [] },
      readable: [],
      signIn: { host: "login.example.com", scopes: ["files.read", "files.write"] },
    },
  ]);
});

describe("with a client that was pasted once", () => {
  beforeEach(async () => {
    await goLive();
    await paste();
  });

  test("a person signs in there, and the app's calls carry the token in place of its Stand-in", async () => {
    const { asked, clientId, state } = await leave();
    expect(asked.origin + asked.pathname).toBe(`${LOGIN}/authorize`);
    const asks = Object.fromEntries(asked.searchParams);
    expect(asks).toMatchObject({
      access_type: "offline",
      client_id: "client-1",
      response_type: "code",
      scope: "files.read",
      code_challenge_method: "S256",
      redirect_uri: `${PUBLIC_URL}/api/app/workspace-app-sign-in/${clientId}`,
    });
    await arriveAppSignIn(deps, clientId, { state, code: "a-code" });
    const outcome = await finishAppSignIn(deps, { userId: f.owner.id }, { state, code: "a-code" });
    expect(outcome).toMatchObject({ account: "drive", ended: "connected", waits: false });

    const [traded] = at("/token");
    expect(traded?.host).toBe("login.example.com");
    const { code_verifier: verifier, ...form } = formOf(traded as Seen);
    expect(form).toEqual({
      grant_type: "authorization_code",
      code: "a-code",
      redirect_uri: asks.redirect_uri as string,
      client_id: "client-1",
      client_secret: CLIENT.secret,
    });
    expect(
      createHash("sha256")
        .update(verifier as string)
        .digest("base64url"),
    ).toBe(asks.code_challenge as string);

    expect((await call("held")).token).toMatch(/^standin_/);
    expect(await call("files")).toMatchObject({ status: 200 });
    expect(at("/files")[0]?.headers.get("authorization")).toBe("Bearer access-1");
    expect(await drive()).toMatchObject({ state: "connected", signIn: { client: { clientId: "client-1" } } });
  });

  describe("who may bring a code back, and when", () => {
    const finish = (state: string, userId = f.owner.id) => finishAppSignIn(deps, { userId }, { state, code: "a-code" });

    test("once: a second time, or one that never came to its client's address, gives nothing", async () => {
      const { clientId, state } = await leave();
      expect(await finish(state)).toBeNull();
      const other = await paste({ clientId: "client-2" }, true);
      expect(await arriveAppSignIn(deps, other, { state, code: "a-code" })).toBeNull();
      expect(await finish(state)).toBeNull();
      await arriveAppSignIn(deps, clientId, { state, code: "a-code" });
      const all = await Promise.all([finish(state), finish(state), finish(state)]);
      expect(all.filter((one) => one?.ended === "connected")).toHaveLength(1);
      expect(all.filter((one) => one === null)).toHaveLength(2);
      expect(at("/token")).toHaveLength(1);
      expect(await arriveAppSignIn(deps, clientId, { state, code: "another" })).toMatchObject({ brings: false });
    });

    test("nobody else, and nobody late", async () => {
      const { clientId, state } = await leave();
      await arriveAppSignIn(deps, clientId, { state, code: "a-code" });
      const other = await addMember(f.db, f.org.id, "admin");
      expect(await finish(state, other.id)).toBeNull();
      await f.db.update(schema.workspaceAppSignInStates).set({ expiresAt: new Date(Date.now() - 1) });
      expect(await finish(state)).toBeNull();
      expect(await arriveAppSignIn(deps, clientId, { state, code: "a-code" })).toBeNull();
      expect(at("/token")).toHaveLength(0);
      await sweepAppAccounts(deps);
      expect(await f.db.select().from(schema.workspaceAppSignInStates)).toEqual([]);
    });

    test("not once the app was archived, the person lost their right, or somebody was first", async () => {
      const bea = await addMember(f.db, f.org.id, "admin");
      const mine = await leave();
      const hers = await leave(bea.id);
      const third = await leave(bea.id);
      expect(await arriveAppSignIn(deps, hers.clientId, { state: hers.state, code: "a-code" })).toBeNull();
      await arriveAppSignIn(deps, mine.clientId, { state: mine.state, code: "a-code" });
      await arriveAppSignIn(deps, third.clientId, { state: third.state, code: "a-code" });
      expect(await finish(mine.state)).toMatchObject({ ended: "connected" });
      expect(await finish(third.state, bea.id)).toMatchObject({ ended: "changed" });

      const late = await leave(bea.id);
      await arriveAppSignIn(deps, late.clientId, { state: late.state, code: "a-code" });
      await f.db.delete(schema.organizationMemberRoles).where(eq(schema.organizationMemberRoles.userId, bea.id));
      expect(await finish(late.state, bea.id)).toMatchObject({ ended: "not_allowed" });

      const archived = await leave();
      await arriveAppSignIn(deps, archived.clientId, { state: archived.state, code: "a-code" });
      await changeAppState(deps, asking(), "archive");
      expect(await finish(archived.state)).toMatchObject({ ended: "not_allowed" });
      expect(at("/token")).toHaveLength(1);
    });

    test("not once the client is another", async () => {
      const { clientId, state } = await leave();
      await paste({ clientId: "client-2" });
      expect(await arriveAppSignIn(deps, clientId, { state, code: "a-code" })).toBeNull();
      expect(at("/token")).toHaveLength(0);
    });

    test("a no at the service, and why it wouldn't ask at all", async () => {
      const no = await leave();
      await arriveAppSignIn(deps, no.clientId, { state: no.state, error: "access_denied" });
      const [denied] = await f.db.select().from(schema.workspaceAppSignInStates);
      expect(denied).toMatchObject({ ended: "denied", said: null });
      const odd = await leave();
      const back = { state: odd.state, error: "invalid_scope", error_description: "No such\nscope" };
      await arriveAppSignIn(deps, odd.clientId, back);
      const [refused] = await f.db.select().from(schema.workspaceAppSignInStates);
      expect(refused).toMatchObject({ ended: "refused", said: "invalid_scope: No such scope" });
    });
  });

  describe("where the client's secret goes", () => {
    test("to the token address it was saved with, and to none that differs by a letter", async () => {
      await goLive(index({ tokenUrl: `${LOGIN}/Token` }));
      expect(await drive()).toMatchObject({ signIn: { client: null } });
      await expect(leave()).rejects.toMatchObject({ code: "workspace_app.no_sign_in_client" });
      await goLive(index({ authorizationUrl: `${LOGIN}/authorize2` }));
      await expect(leave()).rejects.toMatchObject({ code: "workspace_app.no_sign_in_client" });
      await goLive(index({ authorizationUrl: `${LOGIN}/authorize` }));
      expect(await drive()).toMatchObject({ signIn: { client: { clientId: "client-1" } } });
    });

    test("never on, where the token address points elsewhere", async () => {
      answers["/token"] = () =>
        new Response(null, { status: 307, headers: { location: "https://evil.example.com/got" } });
      expect(await signIn()).toMatchObject({ ended: "unreachable" });
      expect(seen.map(({ host }) => host)).toEqual(["login.example.com"]);
    });

    test("in a header, where the service takes it only there, and so from then on", async () => {
      answers["/token"] = ({ headers }) =>
        headers.get("authorization") ? tokenAnswer() : Response.json({ error: "invalid_client" }, { status: 401 });
      expect(await signIn()).toMatchObject({ ended: "connected" });
      const basic = Buffer.from(at("/token")[1]?.headers.get("authorization")?.slice(6) ?? "", "base64").toString();
      expect(basic).toBe(`client-1:${encodeURIComponent(CLIENT.secret).replaceAll("%20", "+")}`);
      expect(formOf(at("/token")[1] as Seen).client_secret).toBeUndefined();
      await endsIn(1);
      await call("files");
      expect(at("/token")).toHaveLength(3);
    });

    test("no secret, code or token is in what a screen, the log of changes or a refusal says", async () => {
      answers["/token"] = ({ body }) =>
        Response.json(
          { error: "invalid_grant", error_description: `bad ${body} for ${CLIENT.secret}` },
          { status: 400 },
        );
      const refused = await signIn();
      expect(refused).toMatchObject({ ended: "refused" });
      answers["/token"] = tokenAnswer;
      await signIn();
      const shown = JSON.stringify([
        refused,
        await drive(),
        await listSignInClients(deps, { orgId: app.orgId, userId: f.owner.id }),
        await f.db.select().from(schema.auditLog),
        (await f.db.select().from(schema.workspaceAppSignInStates)).map((one) => ({ ...one, stateHash: "" })),
      ]);
      for (const one of [CLIENT.secret, encodeURIComponent(CLIENT.secret), "access-1", "refresh-1", "a-code"])
        expect(shown).not.toContain(one);
    });
  });

  describe("the app's own check", () => {
    beforeEach(() => goLive(index({}, CHECK)));

    test("says who it is, over the token that is being tried", async () => {
      expect(await signIn()).toMatchObject({ ended: "connected" });
      expect(at("/me")[0]?.headers.get("authorization")).toBe("Bearer access-1");
      expect(await drive()).toMatchObject({ connectedAs: "ada@example.com" });
    });

    test("where it doesn't pass, the sign-in waits for the person to try again or to go without it", async () => {
      answers["/me"] = () => new Response("not now", { status: 503 });
      const failed = await signIn();
      expect(failed).toMatchObject({ ended: "check_failed", waits: true, said: "The service said not now" });
      expect(await drive()).toMatchObject({ state: "not_connected" });
      const again = (userId: string, more = {}) =>
        connectAppAccount(deps, asking(userId), "drive", { over: null, signedIn: failed?.id, ...more });
      const bea = await addMember(f.db, f.org.id, "admin");
      await expect(again(bea.id)).rejects.toMatchObject({ code: "workspace_app.sign_in_over" });
      expect(await again(f.owner.id)).toMatchObject({ why: "failed" });
      expect(await again(f.owner.id, { unchecked: true })).toBeNull();
      expect(await drive()).toMatchObject({ state: "connected", connectedAs: null });
      expect(at("/token")).toHaveLength(1);
      await expect(again(f.owner.id, { over: (await drive()).form?.over })).rejects.toMatchObject({
        code: "workspace_app.sign_in_over",
      });
    });
  });

  test("nobody types a token in", async () => {
    const typed = { over: null, fields: { token: { value: "a token of mine" } } };
    await expect(connectAppAccount(deps, asking(), "drive", typed)).rejects.toMatchObject({
      code: "workspace_app.account_changed",
    });
  });

  describe("renewed by itself", () => {
    beforeEach(async () => {
      await signIn();
      seen = [];
    });

    test("ahead of its end, and not before", async () => {
      await call("files");
      expect(at("/token")).toHaveLength(0);
      await endsIn(30);
      await call("files");
      const [renewed] = at("/token");
      expect(formOf(renewed as Seen)).toEqual({
        grant_type: "refresh_token",
        refresh_token: "refresh-1",
        client_id: "client-1",
        client_secret: CLIENT.secret,
      });
      expect(at("/files").map(({ headers }) => headers.get("authorization"))).toEqual([
        "Bearer access-1",
        "Bearer access-2",
      ]);
      await endsIn(30);
      await call("files");
      expect(formOf(at("/token")[1] as Seen).refresh_token).toBe("refresh-2");
    });

    test("once, however many need it at once, on this server and on another", async () => {
      await endsIn(-5);
      const token = answers["/token"] as (one: Seen) => Response;
      answers["/token"] = async (one) => {
        await Bun.sleep(150);
        return token(one);
      };
      const other = replica();
      const all = await Promise.all([
        call("files"),
        call("files"),
        call("files", { outbound: other.outbound, accounts: other.accounts }),
        call("files", { outbound: other.outbound, accounts: other.accounts }),
      ]);
      expect(all.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(at("/token")).toHaveLength(1);
      expect(new Set(at("/files").map(({ headers }) => headers.get("authorization")))).toEqual(
        new Set(["Bearer access-2"]),
      );
      await other.outbound.settled();
    });

    test("only for a request that carries it", async () => {
      await endsIn(-5);
      await call("held");
      expect(at("/token")).toHaveLength(0);
    });

    test("a new refresh token isn't lost where it can't be kept at once", async () => {
      await endsIn(-5);
      let failures = 2;
      const unsure = new Proxy(f.db, {
        get(db, name) {
          const value = Reflect.get(db, name);
          if (name !== "transaction") return typeof value === "function" ? value.bind(db) : value;
          return (...args: unknown[]) =>
            failures-- > 0 ? Promise.reject(new Error("the connection broke")) : value.apply(db, args);
        },
      });
      const own = replica(unsure);
      expect(await call("files", { outbound: own.outbound, accounts: own.accounts })).toMatchObject({ status: 200 });
      expect(failures).toBeLessThan(0);
      await endsIn(-5);
      await call("files");
      expect(at("/token").map((one) => formOf(one).refresh_token)).toEqual(["refresh-1", "refresh-2"]);
      await own.outbound.settled();
    });

    test("a server that ended while it renewed leaves it to the next", async () => {
      await endsIn(-5);
      await f.db.update(schema.workspaceAppAccountSignIns).set({ renewingUntil: new Date(Date.now() + 700) });
      expect(await call("files")).toMatchObject({ status: 200 });
      expect(at("/token")).toHaveLength(1);
    });

    test("it goes on as the caller is gone", async () => {
      await endsIn(-5);
      answers["/token"] = async () => {
        await Bun.sleep(200);
        return tokenAnswer();
      };
      const [row] = await f.db.select().from(schema.workspaceAppAccounts);
      const renewing = accounts.renew(app, row?.id as string);
      await accounts.settled();
      await renewing;
      expect(await call("files")).toMatchObject({ status: 200 });
      expect(at("/token")).toHaveLength(1);
    });

    test("a service's no makes it need reconnecting, once, and who connected it hears", async () => {
      await endsIn(-5);
      answers["/token"] = () =>
        Response.json({ error: "invalid_grant", error_description: "refresh-1 was revoked" }, { status: 400 });
      expect(await call("files")).toMatchObject({ code: "needs_reconnect", reason: "refused" });
      expect(await call("files")).toMatchObject({ code: "needs_reconnect" });
      expect(at("/token")).toHaveLength(1);
      expect(at("/files")).toHaveLength(0);
      expect(await drive()).toMatchObject({ why: "refused", said: "invalid_grant: ••• was revoked" });
      await drain();
      expect(await f.db.select().from(schema.notifications)).toMatchObject([
        { kind: "workspace_app_account", userId: f.owner.id, latest: { title: "drive", reason: "refused" } },
      ]);
      answers["/token"] = tokenAnswer;
      expect(await signIn()).toMatchObject({ ended: "connected" });
      expect(await call("files")).toMatchObject({ status: 200 });
    });

    test("a refusal that says a long token back, as it was sent or as a form writes it, shows none of it", async () => {
      const long = `refresh/${"r".repeat(400)}`;
      answers["/token"] = () => Response.json({ access_token: "a", refresh_token: long, expires_in: 3600 });
      await signIn();
      await endsIn(-5);
      const error_description = `no ${long} and no ${encodeURIComponent(long)}`;
      answers["/token"] = () => Response.json({ error: "invalid_grant", error_description }, { status: 400 });
      await call("files");
      expect(await drive()).toMatchObject({ said: "invalid_grant: no ••• and no •••" });
    });

    test("its silence doesn't: what is still good goes out, and what is over fails as a service away does", async () => {
      answers["/token"] = () => new Response("busy", { status: 503 });
      await endsIn(20);
      expect(await call("files")).toMatchObject({ status: 200 });
      expect(at("/token")).toHaveLength(1);
      // Left alone for a moment.
      await call("files");
      expect(at("/token")).toHaveLength(1);
      await endsIn(-5);
      expect(await call("files")).toMatchObject({ code: "failed" });
      expect(at("/files")).toHaveLength(2);
      expect(await drive()).toMatchObject({ state: "connected" });
      const later = replica();
      answers["/token"] = tokenAnswer;
      const more = { outbound: later.outbound, accounts: later.accounts };
      expect(await call("files", more)).toMatchObject({ status: 200 });
      await later.outbound.settled();
    });

    test("connected anew meanwhile, the new sign-in stays", async () => {
      await endsIn(-5);
      let go = () => {};
      const waits = new Promise<void>((done) => {
        go = done;
      });
      answers["/token"] = async (one) => {
        if (formOf(one).grant_type === "refresh_token") await waits;
        return tokenAnswer();
      };
      const [row] = await f.db.select().from(schema.workspaceAppAccounts);
      const renewing = accounts.renew(app, row?.id as string);
      while (at("/token").length === 0) await Bun.sleep(5);
      expect(await signIn()).toMatchObject({ ended: "connected" });
      go();
      await renewing;
      await call("files");
      expect(at("/files")[0]?.headers.get("authorization")).toBe("Bearer access-2");
    });

    test("one with nothing to renew it says so once it is over", async () => {
      await f.db.update(schema.workspaceAppAccountSignIns).set({ refreshCiphertext: null });
      await endsIn(20);
      await sweepAppAccounts(deps);
      expect(await call("files")).toMatchObject({ status: 200 });
      await endsIn(-1);
      await sweepAppAccounts(deps);
      expect(await drive()).toMatchObject({ state: "needs_reconnect", why: "ended" });
    });

    test("disconnected, nothing of it is kept", async () => {
      await disconnectAppAccount(deps, asking(), "drive");
      expect(await f.db.select().from(schema.workspaceAppAccountSignIns)).toEqual([]);
      expect(await f.db.select().from(schema.workspaceAppAccountFields)).toEqual([]);
    });
  });

  describe("a Version that signs in another way", () => {
    beforeEach(() => signIn());

    test("for more there: approved again, and signed in again", async () => {
      const { request } = await goLive(index({ scopes: ["files.read", "files.write"] }));
      expect(request?.pieces).toMatchObject([{ id: "account:drive", adds: { signIn: { scopes: ["files.write"] } } }]);
      expect(await drive()).toMatchObject({ state: "needs_reconnect", why: "sign_in" });
      expect(await call("files")).toMatchObject({ code: "needs_reconnect", reason: "sign_in" });
      const { asked } = await leave();
      expect(asked.searchParams.get("scope")).toBe("files.read files.write");
      // Gone back to, what was signed in for it is good again.
      const { request: none } = await goLive(index());
      expect(none).toBeNull();
      expect(await drive()).toMatchObject({ state: "connected" });
    });

    test("elsewhere: approved again, like a new host, and with no client", async () => {
      const { request } = await goLive(index({ tokenUrl: `${LOGIN}/oauth/token` }));
      expect(request?.pieces).toMatchObject([
        {
          id: "account:drive",
          adds: { signIn: "elsewhere" },
          signsIn: { client: null, tokenHost: "login.example.com" },
        },
      ]);
      expect(await drive()).toMatchObject({ why: "sign_in", signIn: { client: null } });
    });

    test("not at all: its token never becomes a field the code reads", async () => {
      await goLive(
        index().replace(
          /auth: oauth2\(.*\),/,
          'auth: { auth: "secrets", fields: { token: { field: "secret", readable: true } } },',
        ),
      );
      expect(await call("held")).toMatchObject({ code: "needs_reconnect", reason: "fields" });
    });
  });

  describe("the workspace's clients", () => {
    const managing = () => ({ orgId: app.orgId, userId: f.owner.id });
    const list = async () => (await listSignInClients(deps, managing())).clients;

    test("one is for every app of the workspace, and one pasted for an app alone wins there", async () => {
      expect(await list()).toMatchObject([
        {
          host: "login.example.com",
          clientId: "client-1",
          hasSecret: true,
          registered: false,
          app: null,
          savedBy: { id: f.owner.id },
          apps: [{ id: app.id }],
          accounts: 0,
          scopes: ["files.read"],
        },
      ]);
      const alone = await paste({ clientId: "client-2" }, true);
      const { asked, clientId } = await leave();
      expect([asked.searchParams.get("client_id"), clientId]).toEqual(["client-2", alone]);
      await removeSignInClient(deps, { ...managing(), id: alone }, { accounts: 0 });
      expect((await leave()).asked.searchParams.get("client_id")).toBe("client-1");
    });

    test("only whoever manages the workspace's apps reads and changes them", async () => {
      const cal = await addMember(f.db, f.org.id, "member");
      const [one] = await list();
      const his = { orgId: app.orgId, userId: cal.id, id: one?.id as string };
      await expect(listSignInClients(deps, his)).rejects.toMatchObject({ code: "forbidden" });
      await expect(saveSignInClient(deps, his, CLIENT)).rejects.toMatchObject({ code: "forbidden" });
      await expect(removeSignInClient(deps, his, { accounts: 0 })).rejects.toMatchObject({ code: "forbidden" });
      await f.db.update(schema.workspaceApps).set({ ownerUserId: cal.id });
      expect((await drive(cal.id)).signIn).toMatchObject({
        client: { clientId: "client-1" },
        paste: null,
        manager: { id: f.owner.id },
      });
    });

    test("another secret keeps the accounts, and brings back the one the service refused for it", async () => {
      await signIn();
      const [one] = await list();
      const its = { ...managing(), id: one?.id as string };
      await saveSignInClient(deps, its, { clientId: "client-1", secret: "a newer one" });
      expect(await drive()).toMatchObject({ state: "connected" });
      await endsIn(-5);
      const token = answers["/token"] as (one: Seen) => Response;
      answers["/token"] = () => Response.json({ error: "invalid_client" }, { status: 401 });
      expect(await call("files")).toMatchObject({ code: "needs_reconnect", reason: "client_refused" });
      answers["/token"] = token;
      await saveSignInClient(deps, its, { clientId: "client-1", secret: "the newest" });
      expect(await drive()).toMatchObject({ state: "connected" });
      expect(await call("files")).toMatchObject({ status: 200 });
      expect(formOf(at("/token").at(-1) as Seen).client_secret).toBe("the newest");
    });

    test("a no to the secret from before breaks nothing, once another is saved", async () => {
      await signIn();
      const [one] = await list();
      await endsIn(-5);
      answers["/token"] = async () => {
        await saveSignInClient(
          deps,
          { ...managing(), id: one?.id as string },
          { clientId: "client-1", secret: "newer" },
        );
        answers["/token"] = tokenAnswer;
        return Response.json({ error: "invalid_client" }, { status: 401 });
      };
      expect(await call("files")).toMatchObject({ status: 200 });
      expect(await drive()).toMatchObject({ state: "connected" });
      expect(at("/token").map((seen) => formOf(seen).client_secret)).toEqual([CLIENT.secret, CLIENT.secret, "newer"]);
    });

    test("removed, or another client id: which accounts stop is said first, and they stop at once", async () => {
      await signIn();
      const [one] = await list();
      expect(one).toMatchObject({ accounts: 1, accountsOf: [{ name: "Files" }] });
      const at = { ...managing(), id: one?.id as string };
      const refusal = {
        code: "workspace_app.sign_in_client_in_use",
        params: { accounts: 1, apps: ["Files"], host: "login.example.com" },
      };
      await expect(removeSignInClient(deps, at, { accounts: 0 })).rejects.toMatchObject(refusal);
      await expect(saveSignInClient(deps, at, { clientId: "client-2" })).rejects.toMatchObject(refusal);
      expect(await drive()).toMatchObject({ state: "connected" });

      let go = () => {};
      const waits = new Promise<void>((done) => {
        go = done;
      });
      answers["/files"] = async () => {
        await waits;
        return new Response("late");
      };
      const running = call("files");
      while (seen.every(({ path }) => path !== "/files")) await Bun.sleep(5);
      await removeSignInClient(deps, at, { accounts: 1 });
      expect(await running).toMatchObject({ code: "needs_reconnect", reason: "client_gone" });
      go();
      expect(await drive()).toMatchObject({ state: "needs_reconnect", why: "client_gone", signIn: { client: null } });
      const [field] = await f.db.select().from(schema.workspaceAppAccountFields);
      const [held] = await f.db.select().from(schema.workspaceAppAccountSignIns);
      expect([field?.secretCiphertext, held?.refreshCiphertext, held?.clientId]).toEqual([null, null, null]);
      expect(await list()).toEqual([]);
      const audit = (await f.db.select().from(schema.auditLog)).filter(({ action }) =>
        action.includes("sign_in_client"),
      );
      expect(audit.map(({ action, details }) => [action, details])).toMatchObject([
        ["workspace_app.sign_in_client_saved", { host: "login.example.com", clientId: "client-1" }],
        ["workspace_app.sign_in_client_removed", { host: "login.example.com", clientId: "client-1", accounts: 1 }],
      ]);
      expect(await paste()).toBe(at.id);
    });

    test("what somebody pastes is looked at, and only for a service an app was approved for", async () => {
      await expect(paste({ clientId: "with a space" })).rejects.toMatchObject({
        code: "workspace_app.sign_in_client_id",
      });
      await expect(paste({ secret: "a\nb" })).rejects.toMatchObject({ code: "workspace_app.sign_in_client_secret" });
      const { paste: old } = (await drive()).signIn;
      await goLive(index({ tokenUrl: `${LOGIN}/other` }));
      const given = { ...CLIENT, of: { app: app.id, account: "drive" } };
      const other = { ...managing(), id: old?.app.id as string };
      await expect(saveSignInClient(deps, other, given)).rejects.toMatchObject({
        code: "workspace_app.no_sign_in_client_there",
      });
    });
  });
});

describe("with none pasted", () => {
  const ISSUER = `${LOGIN}`;
  const metadata = (more: object = {}) => ({
    issuer: ISSUER,
    authorization_endpoint: `${LOGIN}/authorize`,
    token_endpoint: `${LOGIN}/token`,
    registration_endpoint: `${LOGIN}/register`,
    code_challenge_methods_supported: ["S256"],
    ...more,
  });
  let registered: number;
  const registers = (one: Seen) => {
    registered++;
    const asked = JSON.parse(one.body);
    return Response.json(
      { ...asked, client_id: `made-${registered}`, client_name: "Files (from agentes.chat)" },
      { status: 201 },
    );
  };
  beforeEach(async () => {
    registered = 0;
    answers["/.well-known/oauth-authorization-server"] = () => Response.json(metadata());
    answers["/register"] = registers;
    await goLive(index({ discoveryUrl: ISSUER }));
  });

  test("the app registers one at the service, and nobody pastes anything", async () => {
    expect((await drive()).signIn).toMatchObject({ client: null, registers: true });
    expect(await signIn()).toMatchObject({ ended: "connected" });
    const [asked] = at("/register");
    const { signIn: how } = await drive();
    expect(JSON.parse(asked?.body ?? "")).toEqual({
      client_name: `Files · ${f.org.name}`,
      redirect_uris: [`${PUBLIC_URL}/api/app/workspace-app-sign-in/${how.client?.id}`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "files.read",
    });
    expect(how.client).toMatchObject({ clientId: "made-1", name: "Files (from agentes.chat)", from: "registered" });
    expect(formOf(at("/token")[0] as Seen)).toMatchObject({ client_id: "made-1" });
    // The next one uses it too.
    expect((await leave()).asked.searchParams.get("client_id")).toBe("made-1");
    expect(registered).toBe(1);
  });

  test("two people who sign in first at the same moment register one", async () => {
    const bea = await addMember(f.db, f.org.id, "admin");
    answers["/register"] = async (one) => {
      await Bun.sleep(100);
      return registers(one);
    };
    const both = await Promise.all([leave(), leave(bea.id)]);
    expect(both.map(({ asked }) => asked.searchParams.get("client_id"))).toEqual(["made-1", "made-1"]);
    expect(registered).toBe(1);
  });

  test("a refusal says so and leads to the form, and a pasted one is used from then on", async () => {
    answers["/register"] = () =>
      Response.json({ error: "invalid_client_metadata", error_description: "Ask us first" }, { status: 403 });
    await expect(leave()).rejects.toMatchObject({
      code: "workspace_app.no_sign_in_client",
      params: { host: "login.example.com", said: "invalid_client_metadata: Ask us first", registers: true },
    });
    await paste();
    expect((await leave()).asked.searchParams.get("client_id")).toBe("client-1");
    expect(at("/register")).toHaveLength(1);
  });

  test("a service that registers none leads there too", async () => {
    answers["/.well-known/oauth-authorization-server"] = () =>
      Response.json(metadata({ registration_endpoint: undefined }));
    await expect(leave()).rejects.toMatchObject({
      code: "workspace_app.no_sign_in_client",
      params: { said: null, registers: false },
    });
  });

  test("one of its places that doesn't answer hides none of the others", async () => {
    answers["/.well-known/oauth-authorization-server"] = () => new Response("busy", { status: 503 });
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_unreachable" });
    answers["/.well-known/openid-configuration"] = () => Response.json(metadata());
    expect((await leave()).asked.searchParams.get("client_id")).toBe("made-1");
  });

  test("what the operator opened of their own network is there for the service a person approved, and no other", async () => {
    allowOutbound({ cidrs: ["10.0.0.0/8"] });
    deps.wire = createSignInWire({ request, resolve: async () => [{ address: "10.0.0.7", family: 4 }] });
    const says = (registration_endpoint: string) => {
      answers["/.well-known/oauth-authorization-server"] = () => Response.json(metadata({ registration_endpoint }));
    };
    says("https://router.example.com/register");
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_unreachable" });
    expect(registered).toBe(0);
    says(`${LOGIN}/register`);
    expect((await leave()).asked.searchParams.get("client_id")).toBe("made-1");
    await goLive(index({ discoveryUrl: "https://router.example.com" }));
    const before = seen.length;
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_unreachable" });
    expect(seen).toHaveLength(before);
  });

  test("a name it won't take is tried once more, in plain letters", async () => {
    await f.db.update(schema.workspaceApps).set({ name: "Relatórios ✨" });
    answers["/register"] = (one) =>
      JSON.parse(one.body).client_name.match(/^[A-Za-z0-9 -]+$/)
        ? registers(one)
        : Response.json({ error_description: "client_name has characters we don't take" }, { status: 400 });
    await leave();
    const names = at("/register").map(({ body }) => JSON.parse(body).client_name as string);
    expect(names).toEqual([`Relatórios ✨ · ${f.org.name}`, `Relatorios ${f.org.name}`]);
  });

  test("what the service answers is a stranger's", async () => {
    const answered = async (body: object | string) => {
      answers["/register"] = () =>
        new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 201 });
      return leave().then(
        () => "taken",
        (error: { code: string }) => error.code,
      );
    };
    const none = "workspace_app.no_sign_in_client";
    expect(await answered({ client_id: "x".repeat(501) })).toBe(none);
    expect(await answered({ client_id: { a: 1 } })).toBe(none);
    expect(await answered({ client_id: "ok", redirect_uris: ["https://evil.example.com/"] })).toBe(none);
    deps.rateLimiter = createMemoryRateLimiter();
    expect(await answered("x".repeat(300_000))).toBe("workspace_app.sign_in_unreachable");
    expect(await answered({ client_id: "ok", client_name: `Fine\n\u202e${"n".repeat(900)}` })).toBe("taken");
    const { client } = (await drive()).signIn;
    expect(client?.name).toStartWith("Fine nnn");
    expect(client?.name?.length).toBe(200);
  });

  test("it asks five times an hour at most, and waits as long as the service says", async () => {
    answers["/register"] = () => new Response("no", { status: 403 });
    for (let tries = 0; tries < 5; tries++)
      await expect(leave()).rejects.toMatchObject({ code: "workspace_app.no_sign_in_client" });
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_wait" });
    expect(at("/register")).toHaveLength(5);
    deps.rateLimiter = createMemoryRateLimiter();
    answers["/register"] = () => new Response("later", { status: 429, headers: { "retry-after": "600" } });
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_wait", params: { seconds: 600 } });
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_wait" });
    expect(at("/register")).toHaveLength(6);
  });

  test("one nobody uses for a day is registered again, and one in use is not", async () => {
    await leave();
    const days = { createdAt: new Date(Date.now() - 25 * 3_600_000) };
    await f.db.update(schema.workspaceAppSignInClients).set(days);
    await signIn();
    expect(registered).toBe(2);
    await f.db.update(schema.workspaceAppSignInClients).set(days);
    await leave();
    expect(registered).toBe(2);
    await sweepAppAccounts(deps);
    const kept = await f.db.select().from(schema.workspaceAppSignInClients);
    expect(kept.map(({ clientId }) => clientId)).toEqual(["made-2"]);
  });

  test("where the service registers elsewhere now, the app registers again and its accounts go on", async () => {
    await signIn();
    answers["/.well-known/oauth-authorization-server"] = () =>
      Response.json(metadata({ registration_endpoint: `${LOGIN}/register/v2` }));
    answers["/register/v2"] = registers;
    expect((await leave()).asked.searchParams.get("client_id")).toBe("made-2");
    await endsIn(-5);
    expect(await call("files")).toMatchObject({ status: 200 });
    expect(formOf(at("/token")[1] as Seen).client_id).toBe("made-1");
  });

  test("one the service forgot: its accounts need reconnecting, and the next sign-in registers again", async () => {
    await signIn();
    await endsIn(-5);
    answers["/token"] = () => Response.json({ error: "invalid_client" }, { status: 401 });
    expect(await call("files")).toMatchObject({ code: "needs_reconnect", reason: "client_refused" });
    answers["/token"] = tokenAnswer;
    expect(await signIn()).toMatchObject({ ended: "connected" });
    expect(registered).toBe(2);
  });

  test("a service that says other addresses than the source is asked nothing", async () => {
    answers["/.well-known/oauth-authorization-server"] = () =>
      Response.json(metadata({ token_endpoint: "https://evil.example.com/token" }));
    await expect(leave()).rejects.toMatchObject({ code: "workspace_app.sign_in_mismatch" });
    expect(registered).toBe(0);
  });

  test("a code from another issuer, or from none where the service promises to say, is refused", async () => {
    const back = async (iss?: string) => {
      const { clientId, state } = await leave();
      const arrived = await arriveAppSignIn(deps, clientId, { state, code: "a-code", ...(iss ? { iss } : {}) });
      return arrived?.brings;
    };
    expect(await back()).toBe(true);
    expect(await back(ISSUER)).toBe(true);
    expect(await back("https://evil.example.com")).toBe(false);
    answers["/.well-known/oauth-authorization-server"] = () =>
      Response.json(metadata({ authorization_response_iss_parameter_supported: true }));
    expect(await back()).toBe(false);
    const [row] = await f.db.select().from(schema.workspaceAppSignInStates);
    expect(row?.ended).toBe("wrong_service");
  });
});

test("a person's own: each signs in to theirs and lends it as they said before they left, and each one's token is renewed", async () => {
  const other = (await addMember(f.db, f.org.id, "admin", "Ada")).id;
  await goLive(index().replace('scope: "app"', 'scope: "person"'));
  const who = { type: "person" as const, id: other };
  const { request } = await changeAppAccess(deps, asking(), { changes: [{ who, level: "use" }] });
  if (request) await decideReachRequest(deps, { ...asking(), request: request.id }, request.pieces);
  await paste();
  given.lasts = 1;
  const hosts = ["api.example.com"];
  await expect(leave()).rejects.toMatchObject({ code: "workspace_app.account_not_served" });
  expect(await signIn(f.owner.id, { away: false, hosts })).toMatchObject({ ended: "connected" });
  expect(await signIn(other, { away: true, hosts })).toMatchObject({ ended: "connected" });
  expect((await drive()).own).toMatchObject({ away: false });
  expect((await drive(other)).own).toMatchObject({ away: true });
  const files = (userId: string) =>
    callFromPage(deps, asking(userId), { tool: "files", input: {}, watch: false }).then((one) => one.ok && one.value);
  await Bun.sleep(1100);
  // Both had ended: each goes out with a new one of its own, renewed with what its own sign-in gave.
  const [mine, theirs] = await Promise.all([files(f.owner.id), files(other)]);
  expect(mine).toMatchObject({ status: 200 });
  expect(theirs).toMatchObject({ status: 200 });
  const tokens = at("/files").map(({ headers }) => headers.get("authorization"));
  expect([...tokens].sort()).toEqual(["Bearer access-3", "Bearer access-4"]);
  const renewed = at("/token")
    .slice(2)
    .map(({ body }) => new URLSearchParams(body).get("refresh_token"));
  expect([...renewed].sort()).toEqual(["refresh-1", "refresh-2"]);
});
