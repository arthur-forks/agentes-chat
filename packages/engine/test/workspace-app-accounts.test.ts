/**
 * An App account (ADR 0408 §1 to §3, §7): what of its secret leaves the server, and where to. The services are one server
 * on this computer, met by names only this test's DNS knows. The app's own code runs in the fake App sandbox, built once.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { request as httpRequest } from "node:http";
import type { request as httpsRequest } from "node:https";
import { brotliCompressSync, gzipSync } from "node:zlib";
import {
  APP_SWAPPED_BYTES,
  type AppAnswer,
  AppSocketAnswer,
  type AppSocketHeard,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  type PubSub,
  type SocketEnd,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { and, eq, isNull, schema } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AccountGiven,
  type AppAccountDeps,
  type AppAccounts,
  type AppOutbound,
  type AppPageDeps,
  type AppVersion,
  type AppVersionDeps,
  accountsAsked,
  appAccess,
  appChanged,
  appNoticeCounts,
  callFromPage,
  changeAppAccess,
  changeAppState,
  checkAppAccounts,
  connectAppAccount,
  createAppAccounts,
  createAppExecutions,
  createAppOutbound,
  createAppWatchers,
  createLocalKeyWrapper,
  createVaultItem,
  decideReachRequest,
  deleteVaultItem,
  disconnectAppAccount,
  drainOutbox,
  getVaultItem,
  listAccountItems,
  listAppAccounts,
  listAppAudit,
  removeMember,
  removeVaultItemApp,
  setAppsOn,
  submitAppVersion,
  sweepAppAccounts,
  updateVaultItem,
  type VaultDeps,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { addMember, type Fixture, setup } from "./fixtures";
import { socketService } from "./socket-service";

const TOKEN = 'tok/en+with "quotes"&é-1234567890';
const API = "https://api.example.com";

/** What the service got, and how it answers a path. */
let seen: { path: string; headers: Headers; body: string }[] = [];
let answer: (path: string, body: string, headers: Headers) => Response | Promise<Response>;
let service: Bun.Server<undefined>;
beforeAll(() => {
  service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    maxRequestBodySize: 2 ** 30,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.text();
      seen.push({ path: url.pathname + url.search, headers: req.headers, body });
      return answer(url.pathname + url.search, body, req.headers);
    },
  });
});
const sandbox = createFakeAppSandbox();
afterAll(() => {
  service.stop(true);
  return sandbox.close();
});

const request = ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
  const { method, path, headers, hostname } = options;
  const to = {
    hostname: "127.0.0.1",
    port: service.port,
    method,
    path,
    headers: { host: hostname, ...(headers as object) },
    agent: false,
  };
  return httpRequest(to as never, onAnswer);
}) as unknown as typeof httpsRequest;

const INDEX = `
import { account, defineApp, mutation, plain, query, secret, secrets, z } from "@agenteschat/app";

const Ask = z.object({ url: z.string(), init: z.unknown().optional() });
export default defineApp({
  name: "Orders",
  description: "Orders from a service.",
  language: "en",
  accounts: {
    shop: account({
      scope: "app",
      hosts: ["api.example.com"],
      auth: secrets({
        token: secret({ label: "Token" }),
        user: plain({ label: "User name" }),
        signing: secret({ label: "Signing key", readable: true }),
      }),
      check: async (ctx) => {
        const { token, user, signing } = await ctx.accounts.shop.get();
        const answer = await fetch("https://api.example.com/me", { headers: { authorization: "Bearer " + token } });
        const text = await answer.text();
        if (!answer.ok) throw new Error("The shop said " + answer.status + ": " + text + " " + signing);
        return { as: text + " as " + user };
      },
    }),
  },
  hosts: ["other.example.com"],
  tools: {
    fields: query({ description: "What it holds", input: z.object({}) }, (ctx) => ctx.accounts.shop.get()),
    send: mutation({ description: "Calls the shop", input: Ask }, async (ctx, { url, init }) => {
      const { token, user, signing } = await ctx.accounts.shop.get();
      const put = (text: string) => text.replaceAll("TOKEN", token).replaceAll("BASIC", btoa(user + ":" + token));
      const given = init ? JSON.parse(put(JSON.stringify(init))) : {};
      const answer = await fetch(put(url), { redirect: "manual", ...given });
      const text = await answer.text();
      return { status: answer.status, headers: Object.fromEntries(answer.headers), text, isStandIn: text.includes(token) };
    }),
    send_file: mutation({ description: "Sends a file", input: z.object({}) }, async (ctx) => {
      const { token } = await ctx.accounts.shop.get();
      await ctx.files.write("a.json", token);
      await ctx.files.send("https://api.example.com/file?key=" + token, { body: { file: "a.json" } });
      await ctx.files.send("https://api.example.com/form", { body: { form: [["key", token], ["a", { file: "a.json" }]] } });
    }),
    says: mutation({ description: "Says it", input: z.object({}) }, async (ctx) => {
      const { token, signing } = await ctx.accounts.shop.get();
      await fetch("https://api.example.com/said?key=" + token).catch(() => null);
      console.log("the key is " + signing);
      throw new Error("no luck with " + signing);
    }),
    dead: query({ description: "Calls it dead", input: z.object({ why: z.string() }) }, async (ctx, { why }) => {
      const { signing } = await ctx.accounts.shop.get();
      await ctx.accounts.shop.needsReconnect(why.replace("KEY", signing));
      return true;
    }),
  },
});
`;

let f: Fixture;
let app: { id: string; orgId: string };
let deps: AppPageDeps & AppVersionDeps & AppAccountDeps & { pubsub: PubSub };
let accounts: AppAccounts;
let outbound: AppOutbound;
/** The one build all of them share. */
let built: ReturnType<typeof sandbox.build> | undefined;
/** Every answer the App sandbox gave, before the server cleaned it. */
let raw: AppAnswer[] = [];
/** The same once cleaned: what is kept, shown or told of them. */
let cleaned: AppAnswer[] = [];

const WRAPPER = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");
beforeEach(async () => {
  setAppsOn(true);
  f = await setup();
  [seen, raw, cleaned] = [[], [], []];
  answer = () => new Response("ok");
  const values = { orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: f.owner.id };
  const [made] = await f.db.insert(schema.workspaceApps).values(values).returning();
  app = { id: made?.id as string, orgId: f.org.id };
  const own = createAppAccounts({ db: f.db, keyWrappers: [WRAPPER] });
  accounts = {
    ...own,
    clean: async (...asked) => {
      const answered = await own.clean(...asked);
      cleaned.push(answered);
      return answered;
    },
  };
  outbound = createAppOutbound({
    db: f.db,
    rateLimiter: createMemoryRateLimiter(),
    accounts,
    request,
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  const blobs = singleStoreResolver(createMemoryBlobStore());
  const appSandbox = {
    ...sandbox,
    build: (build: Parameters<typeof sandbox.build>[0]) => {
      built ??= sandbox.build(build);
      return built;
    },
    call: async (call: Parameters<typeof sandbox.call>[0]) => {
      const answered = await sandbox.call(call);
      raw.push(answered);
      return answered;
    },
  };
  deps = {
    db: f.db,
    pubsub: f.pubsub,
    blobs,
    appSandbox,
    outbound,
    accounts,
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
/** The app's Version, live: its account and its host approved as a person does it. */
async function goLive() {
  const kept = await submitAppVersion(deps, {
    orgId: app.orgId,
    appId: app.id,
    base: null,
    files: source({ "index.ts": INDEX }),
    message: "",
    by: { userId: f.owner.id },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  const { request } = await appAccess(f.db, asking());
  if (!request) throw new Error("nothing is asked");
  const approve = request.pieces.map(({ id }) => ({ id }));
  await decideReachRequest(deps, { ...asking(), request: request.id }, approve);
  return { kept, request };
}
const typed = { user: { value: "ada" }, token: { value: TOKEN }, signing: { value: "sign-with-this" } };
const connect = (fields: AccountGiven["fields"] = typed, more: Partial<AccountGiven> = {}, userId?: string) =>
  connectAppAccount(deps, asking(userId), "shop", { over: null, unchecked: true, fields, ...more });
const shop = async (userId?: string) => {
  const [one] = await listAppAccounts(f.db, asking(userId));
  if (!one) throw new Error("the app has no account");
  return one;
};
// biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
const call = async (tool: string, input: unknown = {}): Promise<any> => {
  const answered = await callFromPage(deps, asking(), { tool, input, watch: false });
  return answered.ok ? answered.value : answered.error;
};
const send = (url: string, init?: unknown) => call("send", { url, init });
const drain = () =>
  drainOutbox(f.db, {
    [APP_CHANGED_JOB]: ({ payload, orgId }) =>
      appChanged(deps, { id: String(payload.appId), orgId: String(orgId) }, payload),
  });

test("what waits, what is asked and what is approved", async () => {
  const { kept, request } = await goLive();
  expect(kept).toMatchObject({ live: false, waits: "approval" });
  expect(request.pieces).toMatchObject([
    {
      id: "account:shop",
      hosts: ["api.example.com"],
      readable: ["user", "signing"],
      fields: [
        // As the app declares them: it is the order they are filled in.
        { name: "token", kind: "secret", readable: false },
        { name: "user", label: "User name", kind: "plain", readable: true },
        { name: "signing", kind: "secret", readable: true },
      ],
    },
    { id: "host:other.example.com" },
  ]);
  expect(await shop()).toMatchObject({ state: "not_connected", approved: true, mayConnect: true });
  expect(await call("fields")).toEqual({ code: "not_bound", what: "shop", retryable: false });
});

describe("connected", () => {
  beforeEach(async () => {
    await goLive();
    await connect();
  });

  test("the code gets its plain and readable fields, and a Stand-in for the secret", async () => {
    const { user, signing, token } = await call("fields");
    expect([user, signing]).toEqual(["ada", "sign-with-this"]);
    expect(token).toMatch(/^standin_[0-9a-f]{48}$/);
  });

  test("the secret goes to the account's host in a header, an address, JSON, a form and text", async () => {
    await send(`${API}/of/TOKEN?key=TOKEN`, { headers: { "x-key": "TOKEN", authorization: "Basic BASIC" } });
    const [first] = seen;
    expect(first?.path).toBe(`/of/${encodeURIComponent(TOKEN)}?key=${encodeURIComponent(TOKEN)}`);
    expect(Buffer.from(first?.headers.get("x-key") ?? "", "latin1").toString()).toBe(TOKEN);
    expect(Buffer.from(first?.headers.get("authorization")?.slice(6) ?? "", "base64").toString()).toBe(`ada:${TOKEN}`);
    const post = (type: string, body: string) => send(API, { method: "POST", headers: { "content-type": type }, body });
    await post("application/json", '{"key":"TOKEN"}');
    await post("application/x-www-form-urlencoded", "a=1&key=TOKEN");
    await post("text/plain", "key TOKEN");
    await post("application/xml", "<key>TOKEN</key>");
    const [json, form, text, xml] = seen.slice(1).map(({ body }) => body);
    expect(JSON.parse(json ?? "")).toEqual({ key: TOKEN });
    expect(new URLSearchParams(form).get("key")).toBe(TOKEN);
    expect(text).toBe(`key ${TOKEN}`);
    expect(xml).toBe(`<key>${TOKEN.replace(/[&"]/g, (one) => `&#${one.charCodeAt(0)};`)}</key>`);
  });

  test("to no other host, by any way: another approved one, one a redirect names, one nobody approved", async () => {
    const all = { method: "POST", headers: { "x-key": "TOKEN", "content-type": "text/plain" }, body: "TOKEN" };
    expect(await send("https://other.example.com/?k=TOKEN", all)).toMatchObject({ status: 200 });
    expect(seen[0]?.headers.get("x-key")).toStartWith("standin_");
    expect([seen[0]?.body, seen[0]?.path]).not.toContain(TOKEN);
    expect(seen[0]?.path).toContain("standin_");
    answer = (path) =>
      path === "/moved"
        ? new Response(null, { status: 302, headers: { location: "https://other.example.com/got" } })
        : new Response("ok");
    await send(`${API}/moved`, { ...all, redirect: "follow" });
    expect(seen.map(({ path }) => path).slice(1)).toEqual(["/moved", "/got"]);
    expect(JSON.stringify([...(seen[2]?.headers ?? [])])).not.toContain("tok");
    expect(await send("https://evil.example.com/", all)).toMatchObject({ code: "host_not_approved" });
    expect(seen).toHaveLength(3);
  });

  test("one cut in two or encoded goes out as it is, and so does one in a body past the limit", async () => {
    const { token } = await call("fields");
    await send(API, {
      method: "POST",
      headers: { "x-a": token.slice(0, 20), "x-b": token.slice(20) },
      body: btoa(token),
    });
    expect(seen[0]?.headers.get("x-a")).toBe(token.slice(0, 20));
    expect(seen[0]?.body).toBe(btoa(token));
    const post = async (body: string) => {
      const [version] = await f.db.select().from(schema.workspaceAppVersions);
      if (!version) throw new Error("there is no Version");
      const { accounts } = version.declaration as AppVersion["declaration"];
      const headers = { "content-type": "text/plain" };
      const answered = await outbound.answer(
        app,
        {
          ...accountsAsked({ accounts }, { via: "agent" }),
          ...{ called: { kind: "tool", name: "send" }, hosts: [], readOnly: false },
        },
        new Request(API, { method: "POST", headers, body }),
      );
      await answered.text();
      return seen.at(-1)?.body;
    };
    const room = " ".repeat(APP_SWAPPED_BYTES - token.length);
    expect(await post(token + room)).toBe(TOKEN + room);
    expect(await post(`${token}${room} `)).toBe(`${token}${room} `);
  });

  test("beside a file of the app's it goes in the address and the headers, and no byte of the body is touched", async () => {
    await call("send_file");
    expect(seen[0]?.path).toBe(`/file?key=${encodeURIComponent(TOKEN)}`);
    expect(seen[0]?.body).toMatch(/^standin_[0-9a-f]{48}$/);
    expect(seen[1]?.body.match(/standin_/g)).toHaveLength(2);
  });

  test("an answer that echoes it has the Stand-in in its place, however it comes", async () => {
    const basic = Buffer.from(`ada:${TOKEN}`).toString("base64");
    const echoes: [string, () => Response][] = [
      ["a header", () => new Response("", { headers: { "x-you": Buffer.from(TOKEN).toString("latin1") } })],
      ["JSON", () => Response.json({ you: TOKEN })],
      [
        "JSON with every letter escaped",
        () =>
          new Response(`{"a":"${JSON.stringify(TOKEN).slice(1, -1).replace("é", "\\u00e9").replaceAll("/", "\\/")}"}`, {
            headers: { "content-type": "application/json" },
          }),
      ],
      ["a form", () => new Response(new URLSearchParams({ you: TOKEN }))],
      ["an address", () => new Response(`next=/me?key=${encodeURIComponent(TOKEN)}`)],
      ["what was sent as Basic", () => new Response(basic)],
      [
        "gzip",
        () => new Response(gzipSync(TOKEN), { headers: { "content-encoding": "gzip", "content-type": "text/plain" } }),
      ],
      [
        "brotli",
        () =>
          new Response(brotliCompressSync(TOKEN), {
            headers: { "content-encoding": "br", "content-type": "text/plain" },
          }),
      ],
      [
        "a redirect",
        () => new Response(null, { status: 302, headers: { location: `/me?key=${encodeURIComponent(TOKEN)}` } }),
      ],
    ];
    for (const [what, echo] of echoes) {
      answer = echo;
      const said = await send(API, { headers: { authorization: "Basic BASIC" } });
      const all = JSON.stringify(said);
      expect({ what, all }).toEqual({
        what,
        all: expect.stringContaining(what.includes("Basic") ? "YWRhOnN0YW5kaW5" : "standin_"),
      });
      for (const way of ["tok/en", "tok%2Fen", "tok\\\\/en", basic])
        expect({ what, all }).not.toEqual({ what, all: expect.stringContaining(way) });
    }
  });

  test("one split between pieces, at any place, and a long answer of them", async () => {
    const bytes = new TextEncoder().encode(TOKEN);
    for (const at of [1, 7, bytes.length - 1]) {
      answer = () =>
        new Response(
          new ReadableStream({
            async start(stream) {
              for (const piece of ["a ", bytes.slice(0, at), bytes.slice(at), " b"]) {
                stream.enqueue(typeof piece === "string" ? new TextEncoder().encode(piece) : piece);
                await Bun.sleep(5);
              }
              stream.close();
            },
          }),
          { headers: { "content-type": "text/plain" } },
        );
      expect((await send(API)).text).toMatch(/^a standin_[0-9a-f]{48} b$/);
    }
    answer = () => new Response(`${"x".repeat(1000)}${TOKEN}`.repeat(100));
    const { text } = await send(API);
    expect(text).not.toContain("tok/en");
    expect(text.match(/standin_/g)).toHaveLength(100);
  });

  test("what the app writes down or throws holds none of its secrets", async () => {
    const error = await call("says");
    expect(JSON.stringify(raw.at(-1))).toContain("the key is sign-with-this");
    expect(JSON.stringify(cleaned.at(-1))).toContain("the key is •••");
    expect(JSON.stringify([error, cleaned])).not.toContain("sign-with-this");
    await outbound.settled();
    expect(seen.map(({ path }) => path)).toEqual([`/said?key=${encodeURIComponent(TOKEN)}`]);
    const written = await f.db.select().from(schema.workspaceAppOutsideCalls);
    expect(written).toHaveLength(1);
    expect(JSON.stringify(written)).not.toContain("tok");
  });

  for (const [what, end] of [
    ["disconnected", () => disconnectAppAccount(deps, asking(), "shop")],
    ["called dead", () => call("dead", { why: "It is over" })],
    [
      "replaced",
      async () => connect({ ...typed, signing: { value: "a-newer-key" } }, { over: (await shop()).form?.over ?? null }),
    ],
  ] as const)
    test(`nor does it once the account was ${what} while it ran`, async () => {
      const held = Promise.withResolvers<Response>();
      answer = () => held.promise;
      const waiting = call("says");
      while (seen.length === 0) await Bun.sleep(5);
      await end();
      held.resolve(new Response("ok"));
      const error = await waiting;
      expect(JSON.stringify(cleaned)).toContain("the key is •••");
      expect(JSON.stringify([error, cleaned])).not.toContain("sign-with-this");
    });

  test("the server keeps it sealed, and tells nobody", async () => {
    const kept = JSON.stringify([
      await f.db.select().from(schema.workspaceAppAccountFields),
      await f.db.select().from(schema.auditLog),
      await listAppAccounts(f.db, asking()),
      await appAccess(f.db, asking()),
    ]);
    for (const value of ["tok/en", "sign-with-this"]) expect(kept).not.toContain(value);
  });

  test("the app calls it dead: whoever connected it is told once, in words without the secret", async () => {
    await call("dead", { why: "The service refused KEY" });
    await call("dead", { why: "again" });
    expect(await shop()).toMatchObject({ state: "needs_reconnect", why: "app", said: "The service refused •••" });
    expect(await call("fields")).toMatchObject({ code: "needs_reconnect", what: "shop" });
    await drain();
    await drain();
    const notices = () =>
      f.db.select().from(schema.notifications).where(eq(schema.notifications.kind, "workspace_app_account"));
    expect(await notices()).toMatchObject([
      { userId: f.owner.id, doneAt: null, latest: { title: "shop", reason: "app" } },
    ]);
    const beside = async () => (await appNoticeCounts({ db: f.db }, f.org.id, f.owner.id))?.[app.id]?.waiting ?? 0;
    expect(await beside()).toBe(1);
    const { form } = await shop();
    await connect(
      { user: { keep: true }, token: { value: "another-token" }, signing: { keep: true } },
      { over: form?.over ?? null },
    );
    await drain();
    expect(await shop()).toMatchObject({ state: "connected", why: null });
    expect(await notices()).toMatchObject([{ doneAt: expect.any(Date) }]);
    expect(await beside()).toBe(0);
    await send(API, { headers: { "x-key": "TOKEN" } });
    expect(seen.at(-1)?.headers.get("x-key")).toBe("another-token");
  });

  test("two people at once: the second is told, and nothing of theirs is kept", async () => {
    const { form } = await shop();
    const over = form?.over ?? null;
    await connect({ ...typed, token: { value: "the-first-one" } }, { over });
    await expect(connect({ ...typed, token: { value: "the-second-one" } }, { over })).rejects.toMatchObject({
      code: "workspace_app.account_changed",
    });
    await send(API, { headers: { "x-key": "TOKEN" } });
    expect(seen.at(-1)?.headers.get("x-key")).toBe("the-first-one");
  });

  for (const [what, end, code] of [
    ["disconnected", () => disconnectAppAccount(deps, asking(), "shop"), "not_bound"],
    [
      "taken back",
      () => changeAppAccess(deps, asking(), { changes: [], accountsOut: ["shop"] }),
      "not_bound|host_not_approved",
    ],
  ] as const)
    test(`${what} while a call is out with it, that call is cut and no other goes`, async () => {
      const held = Promise.withResolvers<Response>();
      answer = () => held.promise;
      const waiting = send(API, { headers: { "x-key": "TOKEN" } });
      while (seen.length === 0) await Bun.sleep(5);
      await end();
      expect((await waiting).code).toMatch(new RegExp(code));
      held.resolve(new Response("late"));
      expect((await shop()).state).toBe("not_connected");
      expect(await f.db.$count(schema.workspaceAppAccountFields)).toBe(0);
      expect(await call("fields")).toMatchObject({ code: "not_bound" });
    });

  for (const [what, end, code] of [
    ["disconnected", () => disconnectAppAccount(deps, asking(), "shop"), "not_bound"],
    ["taken back", () => changeAppAccess(deps, asking(), { changes: [], accountsOut: ["shop"] }), "host_not_approved"],
  ] as const)
    test(`${what} while a request is still being written, its secret goes nowhere`, async () => {
      const { token } = await call("fields");
      const [version] = await f.db.select().from(schema.workspaceAppVersions);
      if (!version) throw new Error("there is no Version");
      const { accounts } = version.declaration as unknown as AppVersion["declaration"];
      const rest = Promise.withResolvers<void>();
      const begun = Promise.withResolvers<void>();
      const body = new ReadableStream<Uint8Array>(
        {
          async pull(stream) {
            begun.resolve();
            await rest.promise;
            stream.enqueue(new TextEncoder().encode(token));
            stream.close();
          },
        },
        // Nothing is asked of it before the request is being answered.
        { highWaterMark: 0 },
      );
      const headers = { "content-type": "text/plain", "x-key": token };
      const sending = outbound
        .answer(
          app,
          {
            ...accountsAsked({ accounts }, { via: "agent" }),
            ...{ called: { kind: "tool", name: "send" }, hosts: [], readOnly: false },
          },
          new Request(API, { method: "POST", headers, body }),
        )
        .then(
          () => null,
          (error) => error.failure?.code,
        );
      await begun.promise;
      await end();
      rest.resolve();
      const refused = await sending;
      expect(JSON.stringify(seen.map(({ headers, body }) => [[...headers], body]))).not.toContain("tok/en");
      if (what === "taken back") expect(refused).toBe(code);
    });

  for (const [what, end] of [
    ["disconnected", () => disconnectAppAccount(deps, asking(), "shop")],
    ["taken back", () => changeAppAccess(deps, asking(), { changes: [], accountsOut: ["shop"] })],
  ] as const)
    test(`a socket goes out with its secret in the handshake alone, and closes as it is ${what}`, async () => {
      const secret = 'tok/en+with "quotes"&1234567890';
      await connect({ ...typed, token: { value: secret } }, { over: (await shop()).form?.over ?? null });
      const { token } = await call("fields");
      const [version] = await f.db.select().from(schema.workspaceAppVersions);
      if (!version) throw new Error("there is no Version");
      const { accounts: declared } = version.declaration as unknown as AppVersion["declaration"];
      const talks = await socketService(["api.example.com"]);
      const dialling = createAppOutbound({
        ...{ db: f.db, rateLimiter: createMemoryRateLimiter(), accounts },
        ...{ reach: talks.reach, ca: talks.cert, resolve: async () => [{ address: "93.184.216.34", family: 4 }] },
      });
      const said: unknown[] = [];
      let heard: AppSocketHeard | undefined;
      const its: SocketEnd = {
        ...{ waiting: 0, unfinished: 0, pause() {}, resume() {}, cut() {} },
        send: (message) => said.push(message),
        close(code = 1005, reason = "") {
          said.push([code, reason]);
          heard?.closed(code, reason);
        },
      };
      const joined = await dialling.answer(
        app,
        {
          ...accountsAsked({ accounts: declared }, { via: "agent" }),
          ...{ called: { kind: "tool", name: "send" }, hosts: [], readOnly: false },
        },
        new Request(`${API}/live?key=${token}`, { headers: { upgrade: "websocket", "x-key": token } }),
      );
      if (!(joined instanceof AppSocketAnswer)) throw new Error("it isn't a socket");
      heard = joined.join(its);
      heard.message(token);
      const [one] = talks.served;
      while (one?.messages.length === 0) await Bun.sleep(5);
      expect([one?.headers.get("x-key"), new URL(one?.path ?? "", API).searchParams.get("key")]).toEqual([
        secret,
        secret,
      ]);
      expect(one?.messages).toEqual([token]);
      await end();
      while (said.length === 0) await Bun.sleep(5);
      expect(said).toEqual([[4403, "account_removed"]]);
      while (!one?.closed) await Bun.sleep(5);
      expect(one.closed).toEqual({ code: 1001, reason: "" });
      await dialling.settled();
      talks.stop();
    });

  test("replaced while a call is out with it, that call goes on, and what it echoes is still taken out", async () => {
    const held = Promise.withResolvers<Response>();
    answer = () => held.promise;
    const waiting = send(API, { headers: { "x-key": "TOKEN" } });
    while (seen.length === 0) await Bun.sleep(5);
    await connect({ ...typed, token: { value: "a-newer-one" } }, { over: (await shop()).form?.over ?? null });
    await Bun.sleep(1200);
    held.resolve(new Response(TOKEN));
    expect(await waiting).toMatchObject({ status: 200, isStandIn: true });
  });

  test("a Paused app uses none of it", async () => {
    await changeAppState(deps, asking(), "pause");
    expect(await send(API, { headers: { "x-key": "TOKEN" } })).toMatchObject({ code: "paused" });
    expect(seen).toEqual([]);
  });

  test("a server that came back without its secret says so, and the secret put back mends it", async () => {
    const elsewhere = [createLocalKeyWrapper("another server's secret, thirty-two or more too")];
    await checkAppAccounts({ db: f.db, keyWrappers: elsewhere });
    expect(await shop()).toMatchObject({ state: "needs_reconnect", why: "unreadable" });
    await checkAppAccounts({ db: f.db, keyWrappers: [WRAPPER] });
    expect(await shop()).toMatchObject({ state: "connected" });
  });
});

describe("the check", () => {
  const checked = (fields = typed) => connect(fields, { unchecked: false });
  beforeEach(async () => {
    await goLive();
  });

  test("it says who the account is, and ran on what was typed", async () => {
    answer = () => new Response("Shop 7");
    expect(await checked()).toBeNull();
    expect(Buffer.from(seen[0]?.headers.get("authorization")?.slice(7) ?? "", "latin1").toString()).toBe(TOKEN);
    expect(await shop()).toMatchObject({ state: "connected", connectedAs: "Shop 7 as ada" });
  });

  test("one that answers with the secret itself shows and keeps none of it", async () => {
    answer = () => new Response(TOKEN);
    expect(await checked()).toBeNull();
    expect((await shop()).connectedAs).toBe("••• as ada");
  });

  test("one that fails keeps nothing, and says what the service said without the values", async () => {
    answer = () => new Response(`no such token ${TOKEN}`, { status: 401 });
    expect(await checked()).toEqual({ why: "failed", said: "The shop said 401: no such token ••• •••" });
    expect((await shop()).state).toBe("not_connected");
    expect(await connect()).toBeNull();
    expect(await shop()).toMatchObject({ state: "connected", connectedAs: null });
  });

  test("someone else connects it while it runs: theirs stands", async () => {
    const held = Promise.withResolvers<Response>();
    answer = () => held.promise;
    const mine = checked();
    while (seen.length === 0) await Bun.sleep(5);
    await connect({ ...typed, user: { value: "grace" } });
    held.resolve(new Response("Shop 7"));
    await expect(mine).rejects.toMatchObject({ code: "workspace_app.account_changed" });
    await mine.catch(() => {});
    expect((await call("fields")).user).toBe("grace");
  });
});

describe("who may", () => {
  let other: string;
  beforeEach(async () => {
    other = (await addMember(f.db, f.org.id, "member", "Grace")).id;
    await goLive();
  });
  const open = () => f.db.insert(schema.workspaceAppAudience).values({ orgId: app.orgId, appId: app.id, level: "use" });

  test("someone the app is open to reads whom to ask, and connects nothing", async () => {
    await expect(shop(other)).rejects.toMatchObject({ code: "workspace_app.not_found" });
    await open();
    expect(await shop(other)).toMatchObject({ mayConnect: false, form: null, ask: { id: f.owner.id } });
    await expect(connect(typed, {}, other)).rejects.toMatchObject({ code: "workspace_app.account_not_yours" });
    await connect();
    await expect(disconnectAppAccount(deps, asking(other), "shop")).rejects.toMatchObject({
      code: "workspace_app.account_not_yours",
    });
  });

  test("an owner whose account someone else connected asks that person, never themselves", async () => {
    const admin = (await addMember(f.db, f.org.id, "admin", "Ada")).id;
    await f.db.update(schema.workspaceApps).set({ ownerUserId: other }).where(eq(schema.workspaceApps.id, app.id));
    expect(await shop(other)).toMatchObject({ mayConnect: true, ask: null });
    await connect(typed, {}, admin);
    expect(await shop(other)).toMatchObject({ mayConnect: false, ask: { id: admin } });
  });

  test("not before its use is approved, nor while a field is empty", async () => {
    await expect(connect({ ...typed, token: { value: " " } })).rejects.toMatchObject({
      code: "workspace_app.account_field_missing",
      params: { field: "token" },
    });
    await changeAppAccess(deps, asking(), { changes: [], accountsOut: ["shop"] });
    await expect(connect()).rejects.toMatchObject({ code: "workspace_app.account_not_approved" });
    const again = await changeAppAccess(deps, asking(), { changes: [], accountsAgain: ["shop"] });
    expect(again.accountsMissing).toMatchObject([{ account: "shop", asked: true }]);
  });
});

describe("a field that points at a Vault item", () => {
  let ada: string;
  let vault: VaultDeps;
  beforeEach(async () => {
    ada = (await addMember(f.db, f.org.id, "admin", "Ada")).id;
    vault = { db: f.db, keyWrapper: WRAPPER, keyWrappers: [WRAPPER], sources: {}, pubsub: f.pubsub };
    await goLive();
  });
  const login = (scope: "personal" | "team", by = ada, secret: string | undefined = TOKEN) =>
    createVaultItem(vault, by, f.org.id, {
      kind: "login",
      scope,
      title: "Shop",
      website: "https://shop.example.com",
      username: "ada",
      secret,
      access:
        scope === "team" ? { everyone: false, roleIds: [], userIds: [ada], allAgents: false, agentIds: [] } : undefined,
    });
  const pointAt = (item: string, by = ada, over: string | null = null) =>
    connect({ ...typed, user: { item }, token: { item } }, { over }, by);
  const use = async () => {
    const answered = await send(API, { headers: { "x-key": "TOKEN" } });
    return answered.code ?? Buffer.from(seen.at(-1)?.headers.get("x-key") ?? "", "latin1").toString();
  };
  const told = async () => {
    await drain();
    return f.db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "workspace_app_account"), isNull(schema.notifications.doneAt)));
  };

  test("uses the item as it is at each use, and the item says which app it was", async () => {
    const item = await login("team");
    expect(await listAccountItems(f.db, f.org.id, ada)).toMatchObject([{ id: item.id, title: "Shop" }]);
    expect(await listAccountItems(f.db, f.org.id, f.owner.id)).toEqual([]);
    expect(await pointAt(item.id)).toBeNull();
    expect(await use()).toBe(TOKEN);
    await updateVaultItem(vault, ada, f.org.id, item.id, { secret: "changed-in-the-vault" });
    expect(await use()).toBe("changed-in-the-vault");
    await outbound.settled();
    const { apps, uses } = await getVaultItem(vault, ada, f.org.id, item.id);
    expect(apps).toMatchObject([
      {
        id: app.id,
        name: "Orders",
        lastUsedAt: expect.any(String),
        fields: [
          { account: "shop", field: "token", pointedByUserId: ada },
          { account: "shop", field: "user", pointedByUserId: ada },
        ],
      },
    ]);
    expect(uses.filter(({ action }) => action === "app")).toContainEqual(
      expect.objectContaining({ appName: "Orders", origin: "https://api.example.com" }),
    );
    expect(JSON.stringify(await f.db.select().from(schema.workspaceAppAccountFields))).not.toContain("changed-in");
  });

  test("points at no item its person may not use, and at none for a value the code reads", async () => {
    const theirs = await login("personal");
    const unusable = { code: "workspace_app.account_item_unusable" };
    await expect(pointAt(theirs.id, f.owner.id)).rejects.toMatchObject(unusable);
    await expect(connect({ ...typed, signing: { item: theirs.id } }, {}, ada)).rejects.toMatchObject(unusable);
    expect(await pointAt(theirs.id)).toBeNull();
  });

  test("one whose every secret is an item's says it as well when the server came back without its own", async () => {
    const item = await login("team");
    await connect({ user: { item: item.id }, token: { item: item.id }, signing: { value: "sign-with-this" } }, {}, ada);
    await f.db.delete(schema.workspaceAppAccountFields).where(eq(schema.workspaceAppAccountFields.field, "signing"));
    await checkAppAccounts({
      db: f.db,
      keyWrappers: [createLocalKeyWrapper("another server's secret, thirty-two or more")],
    });
    expect(await shop()).toMatchObject({ state: "needs_reconnect", why: "unreadable" });
  });

  const kept = { user: { keep: true }, token: { keep: true }, signing: { value: "another-one" } } as const;
  const unshare = (id: string) =>
    updateVaultItem(vault, ada, f.org.id, id, {
      access: { everyone: false, roleIds: [], userIds: [f.owner.id], allAgents: false, agentIds: [] },
    });

  test("an item its person may not use any more is not kept by whoever connects the account anew", async () => {
    const item = await login("team");
    await pointAt(item.id);
    const over = (await shop()).form?.over ?? null;
    // While it is theirs to use, somebody else may leave it as it is.
    await connect(kept, { over });
    expect(await use()).toBe(TOKEN);
    await unshare(item.id);
    const { form } = await shop();
    expect(form?.fields.map(({ name, kept }) => [name, kept !== null])).toEqual([
      ["token", false],
      ["user", false],
      ["signing", true],
    ]);
    await expect(connect(kept, { over: form?.over ?? null })).rejects.toMatchObject({
      code: "workspace_app.account_changed",
    });
    expect(await shop()).toMatchObject({ state: "needs_reconnect", why: "vault_unshared" });
  });

  test("nor one the app was taken off while its check ran", async () => {
    const item = await login("team");
    await pointAt(item.id);
    const held = Promise.withResolvers<Response>();
    answer = () => held.promise;
    const over = (await shop()).form?.over ?? null;
    const connecting = connect(kept, { over, unchecked: false }).catch(({ code }) => code);
    while (seen.length === 0) await Bun.sleep(5);
    await removeVaultItemApp(vault, ada, f.org.id, item.id, app.id);
    held.resolve(new Response("Ada's shop"));
    expect(await connecting).toBe("workspace_app.account_changed");
    expect(await shop()).toMatchObject({ state: "needs_reconnect", why: "vault_removed" });
  });

  test("an item taken from the app is in the app's own audit entries, but not what a person lent it", async () => {
    const taken = async () => {
      const item = await login("team");
      await pointAt(item.id);
      return item.id;
    };
    const told = async () =>
      (await listAppAudit(f.db, asking())).rows.filter(({ action }) => action === "vault.app_removed").length;
    await removeVaultItemApp(vault, ada, f.org.id, await taken(), app.id);
    expect(await told()).toBe(1);
    await f.db.delete(schema.workspaceAppAccounts);
    const lent = await taken();
    await f.db.update(schema.workspaceAppAccounts).set({ personUserId: ada });
    await removeVaultItemApp(vault, ada, f.org.id, lent, app.id);
    expect(await told()).toBe(1);
  });

  const team = () => login("team");
  const mine = () => login("personal");
  for (const [what, make, end, why] of [
    ["is deleted", team, (id: string) => deleteVaultItem(vault, ada, f.org.id, id), "vault_gone"],
    [
      "is no longer shared",
      team,
      (id: string) =>
        updateVaultItem(vault, ada, f.org.id, id, {
          access: { everyone: false, roleIds: [], userIds: [f.owner.id], allAgents: false, agentIds: [] },
        }),
      "vault_unshared",
    ],
    [
      "has the app taken off its list",
      team,
      (id: string) => removeVaultItemApp(vault, ada, f.org.id, id, app.id),
      "vault_removed",
    ],
    ["leaves with its person", mine, () => removeMember(f.db, f.owner.id, f.org.id, ada), "vault_gone"],
  ] as const)
    test(`that ${what}: needs reconnecting at once, and it is said once`, async () => {
      const item = await make();
      await pointAt(item.id);
      expect(await use()).toBe(TOKEN);
      seen = [];
      await end(item.id);
      expect(await use()).toBe("needs_reconnect");
      expect(seen).toEqual([]);
      expect(await shop()).toMatchObject({ state: "needs_reconnect", why });
      // Whoever connected it hears of it, or the app's owner once that person is gone.
      const notices = await told();
      expect(notices).toMatchObject([{ userId: what === "leaves with its person" ? f.owner.id : ada }]);
      await sweepAppAccounts({ db: f.db });
      expect(await told()).toHaveLength(1);
      expect(JSON.stringify(notices)).not.toContain(TOKEN.slice(0, 8));
    });

  test("a request that is out with it is cut as the item goes", async () => {
    const item = await team();
    await pointAt(item.id);
    const held = Promise.withResolvers<Response>();
    answer = () => held.promise;
    const waiting = send(API, { headers: { "x-key": "TOKEN" } });
    while (seen.length === 0) await Bun.sleep(5);
    await deleteVaultItem(vault, ada, f.org.id, item.id);
    expect(await waiting).toMatchObject({ code: "needs_reconnect" });
    held.resolve(new Response("late"));
  });

  test("a person who leaves takes nothing the team keeps", async () => {
    const item = await team();
    await pointAt(item.id);
    await removeMember(f.db, f.owner.id, f.org.id, ada);
    expect(await use()).toBe(TOKEN);
  });
});
