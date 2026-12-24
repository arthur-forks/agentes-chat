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
  type AppAccounts,
  type AppOutbound,
  type AppPageDeps,
  type AppSignInDeps,
  type AppVersionDeps,
  appAccess,
  appChanged,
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
  await f.close();
});

const asking = (userId = f.owner.id) => ({ orgId: app.orgId, userId, app: app.id });
/** A Version of the app, and all it asks approved as a person does it. */
async function goLive(files = index()) {
  const [row] = await f.db
    .select({ live: schema.workspaceApps.liveVersionId })
    .from(schema.workspaceApps)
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
    await decideReachRequest(deps, { ...asking(), request: request.id }, request.pieces.map(({ id }) => ({ id })));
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
async function leave(userId?: string) {
  const { form } = await drive(userId);
  const { url } = await startAppSignIn(deps, asking(userId), "drive", { over: form?.over ?? null, returnTo: "/here" });
  const asked = new URL(url);
  const back = asked.searchParams.get("redirect_uri") as string;
  return { asked, clientId: back.split("/").at(-1) as string, state: asked.searchParams.get("state") as string };
}
async function signIn(userId = f.owner.id) {
  const { clientId, state } = await leave(userId);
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
    expect(createHash("sha256").update(verifier as string).digest("base64url")).toBe(asks.code_challenge as string);

    expect((await call("held")).token).toMatch(/^standin_/);
    expect(await call("files")).toMatchObject({ status: 200 });
    expect(at("/files")[0]?.headers.get("authorization")).toBe("Bearer access-1");
    expect(await drive()).toMatchObject({ state: "connected", signIn: { client: { clientId: "client-1" } } });
  });
});
