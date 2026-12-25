/**
 * An account that holds a certificate (ADR 0408 §5), as an app uses it: shown to its own hosts and to no other, signed with
 * and never read. The service is a TLS server on this computer that asks for a certificate of whoever calls, met by names
 * only this test's DNS knows. Every certificate is made as the test runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import type { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type TLSSocket } from "node:tls";
import {
  APP_SIGNATURES_A_MINUTE,
  APP_SIGNED_BYTES,
  type AppAnswer,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { eq, schema, sql } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AccountFieldGiven,
  type AppAccountDeps,
  type AppAccounts,
  type AppOutbound,
  type AppPageDeps,
  type AppVersionDeps,
  appAccess,
  callFromPage,
  changeAppState,
  connectAppAccount,
  createAppAccounts,
  createAppExecutions,
  createAppOutbound,
  createAppWatchers,
  createLocalKeyWrapper,
  decideReachRequest,
  disconnectAppAccount,
  listAppAccounts,
  setAppsOn,
  submitAppVersion,
  sweepAppAccounts,
} from "../src/index";
import type { AccountsAsking } from "../src/workspace-apps/accounts/service";
import {
  hasOpenssl,
  type MadeCertificate,
  makeCertificate,
  openssl,
  packCertificate,
  withFiles,
} from "./certificate-files";
import { executionsSandbox } from "./executions-app";
import { type Fixture, setup } from "./fixtures";
import { selfSigned } from "./socket-service";

setDefaultTimeout(60_000);

const NAMES = ["tax.example.com", "bank.example.com", "other.example.com"];
const TAX = "https://tax.example.com";
const PASSWORD = "the password of the file";

/** A service that asks whoever calls for a certificate and takes any, or none. */
interface Seen {
  /** What it was called by, the line of the request and all of its head. */
  host: string;
  line: string;
  head: string;
  /** Whom the certificate it was shown names. Null: it was shown none. */
  shown: string | null;
  connection: number;
}
let seen: Seen[] = [];
let answers: (one: Seen) => string;
/** What becomes of the account while a call waits for its answer. */
let whileCalled: () => Promise<unknown>;
const made = selfSigned(...NAMES);
let port = 0;
let connections = 0;
const open = new Set<TLSSocket>();
const nameIn = (certificate: string | Buffer) => /CN=(.*)/.exec(new X509Certificate(certificate).subject)?.[1] ?? "";
const service = createServer(
  { cert: made.cert, key: made.key, requestCert: true, rejectUnauthorized: false },
  (socket) => {
    const connection = ++connections;
    open.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => open.delete(socket));
    let text = "";
    socket.on("data", (piece) => {
      text += piece.toString("latin1");
      if (!text.includes("\r\n\r\n")) return;
      const [head = ""] = text.split("\r\n\r\n");
      text = "";
      const peer = socket.getPeerCertificate();
      const one: Seen = {
        host: /^host: (.*)$/im.exec(head)?.[1] ?? "",
        line: head.split("\r\n", 1)[0] ?? "",
        head,
        shown: peer?.raw ? nameIn(peer.raw) : null,
        connection,
      };
      seen.push(one);
      if (/^upgrade: websocket$/im.test(head)) return void socket.write(upgradedTo(head));
      // It keeps the connection, whatever it is asked: the next call may come on it.
      void whileCalled().then(() => socket.write(answers(one)));
    });
  },
);
const upgradedTo = (head: string) => {
  const key = /^sec-websocket-key: (.*?)\r?$/im.exec(head)?.[1] ?? "";
  const accept = new Bun.CryptoHasher("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  return `HTTP/1.1 101 Yes\r\nupgrade: websocket\r\nconnection: upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`;
};
const said = (text: string, head = "200 OK") =>
  `HTTP/1.1 ${head}\r\nconnection: keep-alive\r\ncontent-length: ${text.length}\r\n\r\n${text}`;

const sandbox = executionsSandbox();
beforeAll(async () => {
  await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
  port = (service.address() as { port: number }).port;
});
afterAll(() => {
  for (const socket of open) socket.destroy();
  service.close();
  return sandbox.close();
});

/** `node:https` itself, whose every address on the internet is this computer. */
let to = () => ({ port, ca: made.cert });
const request = ((options: { hostname: string; headers: object }, answered: never) => {
  const headers = { ...options.headers, host: options.hostname };
  const there = { ...to(), lookup: undefined, hostname: "127.0.0.1", headers };
  return httpsRequest({ ...options, ...there } as never, answered);
}) as unknown as typeof httpsRequest;

const INDEX = `
import { account, certificate, defineApp, listener, mutation, query, secret, secrets, z } from "@agenteschat/app";

const Which = z.enum(["tax", "bank", "second", "token"]);
export default defineApp({
  name: "Invoices",
  description: "Invoices of a company.",
  language: "en",
  hosts: ["other.example.com"],
  accounts: {
    tax: account({
      scope: "app",
      hosts: ["tax.example.com"],
      auth: secrets({ file: certificate({ label: "Company certificate" }), code: secret({ label: "Code" }) }),
      check: async (ctx) => {
        const { file } = await ctx.accounts.tax.get();
        await file.sign(new Uint8Array([1]), "ecdsa-sha256");
        return { as: await (await fetch("https://tax.example.com/who")).text() };
      },
    }),
    bank: account({ scope: "app", hosts: ["bank.example.com"], auth: secrets({ file: certificate({ label: "Bank's" }) }) }),
    second: account({ scope: "app", hosts: ["bank.example.com"], auth: secrets({ file: certificate({ label: "Another" }) }) }),
    token: account({ scope: "app", hosts: ["bank.example.com"], auth: secrets({ key: secret({ label: "Token" }) }) }),
  },
  tools: {
    call: mutation(
      {
        description: "Calls",
        input: z.object({ url: z.string(), got: z.array(Which).default([]), follow: z.boolean().default(false), code: z.boolean().default(false), token: z.boolean().default(false) }),
      },
      async (ctx, { url, got, follow, code, token }) => {
        for (const one of got) await ctx.accounts[one].get();
        const headers: Record<string, string> = code ? { "x-code": (await ctx.accounts.tax.get()).code } : {};
        if (token) headers["x-code"] = (await ctx.accounts.token.get()).key;
        const answer = await fetch(url, { headers, redirect: follow ? "follow" : "manual" });
        return { status: answer.status, text: await answer.text() };
      },
    ),
    sign: query(
      { description: "Signs", input: z.object({ scheme: z.string(), size: z.number().default(3), times: z.number().default(1) }) },
      async (ctx, { scheme, size, times }) => {
        const { file } = await ctx.accounts.tax.get();
        const bytes = new Uint8Array(size).fill(7);
        if (size === 0) await fetch("https://tax.example.com/meanwhile");
        let signed = new Uint8Array();
        for (let i = 0; i < times; i++) signed = new Uint8Array(await file.sign(bytes, scheme as never));
        return [...signed];
      },
    ),
    read: query({ description: "Reads", input: z.object({}) }, async (ctx) => {
      const { file } = await ctx.accounts.tax.get();
      return { ...(await file.read()), all: JSON.stringify(file), has: Object.keys(file) };
    }),
    raw: query({ description: "Asks by hand", input: z.object({ what: z.string(), body: z.unknown() }) }, async (_ctx, { what, body }) => {
      const answer = await fetch("http://platform.invalid/accounts/" + what, { method: "POST", body: JSON.stringify(body) });
      return { status: answer.status, text: await answer.text() };
    }),
  },
});
`;

let f: Fixture;
let app: { id: string; orgId: string };
let deps: AppPageDeps & AppVersionDeps & AppAccountDeps;
let accounts: AppAccounts;
let outbound: AppOutbound;
let answered: AppAnswer[] = [];
const WRAPPER = createLocalKeyWrapper("the secret of a test's server, thirty-two or more");

/** Whoever the certificates name, made once: a key takes its time. */
let company: MadeCertificate;
let another: MadeCertificate;
let authority: MadeCertificate;
const files = (one: MadeCertificate, more: { chain?: string[] } = {}) => ({
  file: packCertificate(one, { password: PASSWORD, ...more }),
  password: PASSWORD,
});

const asking = () => ({ orgId: app.orgId, userId: f.owner.id, app: app.id });
/** How many Versions the app has. */
let versions = 0;
const goLive = async (index: string) => {
  const kept = await submitAppVersion(deps, {
    orgId: app.orgId,
    appId: app.id,
    base: versions || null,
    files: source({ "index.ts": index }),
    message: "",
    by: { userId: f.owner.id },
  });
  if (!kept.ok) throw new Error(JSON.stringify(kept));
  versions++;
  const { request } = await appAccess(f.db, asking());
  if (request)
    await decideReachRequest(
      deps,
      { ...asking(), request: request.id },
      request.pieces.map(({ id }) => ({ id })),
    );
  return request;
};
const viewOf = async (name: string) => {
  const one = (await listAppAccounts(f.db, asking())).find(({ account }) => account === name);
  if (!one) throw new Error(`there is no ${name}`);
  return one;
};
const connect = async (name: string, fields: Record<string, AccountFieldGiven>, unchecked = true) =>
  connectAppAccount(deps, asking(), name, { over: (await viewOf(name)).form?.over ?? null, unchecked, fields });
// biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
const call = async (tool: string, input: unknown = {}): Promise<any> => {
  const answered = await callFromPage(deps, asking(), { tool, input, watch: false });
  return answered.ok ? answered.value : answered.error;
};
const CODE = { value: "a-code-of-the-service" };

describe.skipIf(!hasOpenssl)("an account with a certificate", () => {
  beforeAll(() => {
    authority = makeCertificate({ name: "/CN=AC Example", isAuthority: true });
    company = makeCertificate({ name: "/CN=Company", by: authority });
    another = makeCertificate({ name: "/CN=Another company" });
  });
  beforeEach(async () => {
    setAppsOn(true);
    f = await setup();
    [seen, answered, versions] = [[], [], 0];
    to = () => ({ port, ca: made.cert });
    answers = ({ shown }) => said(shown ?? "nobody");
    whileCalled = async () => {};
    const values = { orgId: f.org.id, handle: "invoices", name: "Invoices", ownerUserId: f.owner.id };
    const [row] = await f.db.insert(schema.workspaceApps).values(values).returning();
    app = { id: row?.id as string, orgId: f.org.id };
    accounts = createAppAccounts({ db: f.db, keyWrappers: [WRAPPER] });
    outbound = createAppOutbound({
      ...{ db: f.db, rateLimiter: createMemoryRateLimiter(), accounts, request },
      ...{ reach: () => ({ host: "127.0.0.1", port: to().port }), ca: made.cert },
      resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    const blobs = singleStoreResolver(createMemoryBlobStore());
    const appSandbox = {
      ...sandbox,
      call: async (one: Parameters<typeof sandbox.call>[0]) => {
        const answer = await sandbox.call(one);
        answered.push(answer);
        return answer;
      },
    };
    deps = {
      ...{ db: f.db, pubsub: f.pubsub, blobs, appSandbox, outbound, accounts },
      ...{ keyWrapper: WRAPPER, keyWrappers: [WRAPPER], rateLimiter: createMemoryRateLimiter() },
      executions: createAppExecutions({ db: f.db, blobs, appSandbox, appDatabases: null, outbound, accounts }).deps,
      watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
    };
    await goLive(INDEX);
  });
  afterEach(async () => {
    await outbound.settled();
    setAppsOn(false);
    await f.close();
  });

  test("goes live, and is connected with a file whose check may use it before it is kept", async () => {
    expect(await viewOf("tax")).toMatchObject({
      state: "not_connected",
      mayConnect: true,
      form: {
        fields: [{ name: "file", kind: "certificate", takes: null, readable: false, kept: null }, { name: "code" }],
      },
    });
    expect(await connect("tax", { file: files(company), code: CODE }, false)).toBeNull();
    const tax = await viewOf("tax");
    expect(tax).toMatchObject({ state: "connected", connectedAs: "Company" });
    expect(tax.form?.fields[0]?.kept?.certificate).toMatchObject({ subject: "Company", issuer: "AC Example" });
    expect(tax.form?.fields[1]?.kept?.certificate).toBeNull();
    // Filled in again but for the certificate, which is kept without its file.
    expect(await connect("tax", { file: { keep: true }, code: { value: "a-newer-code" } }, false)).toBeNull();
    expect((await viewOf("tax")).form?.fields[0]?.kept?.certificate).toMatchObject({ subject: "Company" });
  });

  test("a file that is refused says so of its field, and nothing is kept", async () => {
    const wrong = { ...files(company), password: "another" };
    await expect(connect("tax", { file: wrong, code: CODE })).rejects.toMatchObject({
      code: "workspace_app.certificate_password",
      params: { field: "file" },
    });
    for (const given of [{ value: "text" }, { item: crypto.randomUUID() }, { keep: true as const }])
      await expect(connect("tax", { file: given, code: CODE })).rejects.toMatchObject({
        code: "workspace_app.account_field_missing",
      });
    await expect(connect("tax", { file: files(company), code: files(company) })).rejects.toMatchObject({
      code: "workspace_app.account_field_missing",
      params: { field: "code" },
    });
    expect(await viewOf("tax")).toMatchObject({ state: "not_connected" });
    expect(await f.db.select().from(schema.workspaceAppAccounts)).toHaveLength(0);
  });

  describe("connected", () => {
    beforeEach(async () => {
      await connect("tax", { file: files(company, { chain: [authority.certificate] }), code: CODE });
    });

    test("is shown to its hosts whether or not the code asked for it, and to no other", async () => {
      expect(await call("call", { url: TAX })).toEqual({ status: 200, text: "Company" });
      expect(await call("call", { url: TAX, got: ["tax"] })).toEqual({ status: 200, text: "Company" });
      expect(await call("call", { url: "https://other.example.com" })).toEqual({ status: 200, text: "nobody" });
      expect(await call("call", { url: "https://other.example.com", got: ["tax"], code: true })).toMatchObject({
        text: "nobody",
      });
    });

    test("nor where a redirect leads", async () => {
      answers = ({ line, shown }) =>
        line.includes("/moved")
          ? said("", "302 Found\r\nlocation: https://other.example.com/got")
          : said(shown ?? "nobody");
      expect(await call("call", { url: `${TAX}/moved`, follow: true })).toMatchObject({ text: "nobody" });
      expect(seen.map(({ host, shown }) => [host, shown])).toEqual([
        ["tax.example.com", "Company"],
        ["other.example.com", null],
      ]);
    });

    test("two accounts of one host are each themselves, and share no connection", async () => {
      await connect("bank", { file: files(company) });
      await connect("second", { file: files(another) });
      const url = "https://bank.example.com";
      const shown: string[] = [];
      for (const got of ["bank", "second", "second", "bank"])
        shown.push((await call("call", { url, got: [got] })).text);
      expect(shown).toEqual(["Company", "Another company", "Another company", "Company"]);
      const by = (name: string) => new Set(seen.filter((one) => one.shown === name).map((one) => one.connection));
      expect([...by("Company")].filter((one) => by("Another company").has(one))).toEqual([]);
      // Which of the two is nobody's to guess.
      for (const got of [[], ["bank", "second"]])
        expect(await call("call", { url, got })).toMatchObject({ code: "not_bound", reason: "several_certificates" });
      expect(seen).toHaveLength(4);
    });

    test("is shown beside another account's token to the host of both", async () => {
      await connect("bank", { file: files(company) });
      await connect("token", { key: { value: "a stand-in for a token" } });
      for (const got of [["bank"], []]) {
        expect(await call("call", { url: "https://bank.example.com", got, token: true })).toMatchObject({
          text: "Company",
        });
        expect(seen.at(-1)?.head).toContain("x-code: a stand-in for a token");
      }
    });

    test("signs nothing for code that got another one before the account was connected again", async () => {
      whileCalled = () => connect("tax", { file: files(another), code: { keep: true } });
      expect(await call("sign", { scheme: "ecdsa-sha256", size: 0 })).toMatchObject({
        code: "not_bound",
        what: "tax.file",
      });
      expect(await call("sign", { scheme: "ecdsa-sha256" })).toBeArray();
    });

    test("no call without one is made on a connection that showed it", async () => {
      // The same address, before and after the account that is shown there is taken away.
      await call("call", { url: TAX });
      await disconnectAppAccount(deps, asking(), "tax");
      expect(await call("call", { url: TAX })).toMatchObject({ text: "nobody" });
      expect(new Set(seen.map(({ connection }) => connection)).size).toBe(2);
    });

    test("is shown to a service that asks for it once it was called, in the middle of a connection", async () => {
      const { port, sent, stop } = await renegotiating();
      try {
        to = () => ({ port, ca: made.cert });
        expect(await call("call", { url: TAX })).toEqual({ status: 200, text: "ok" });
        expect(sent()).toMatch(/depth=\d+ CN\s*=\s*Company/);
      } finally {
        stop();
      }
    });

    test("as a WebSocket opens too, also where it is asked for in the middle", async () => {
      const opening = (host: string) =>
        outbound.answer(
          app,
          {
            ...{ caller: { via: "agent" as const }, people: new Set<string>(), given: new Map(), handed: new Map() },
            ...{ accounts: declared, hosts: [{ host: "other.example.com", postReads: false }], readOnly: false },
            called: { kind: "tool" as const, name: "opens" },
          },
          new Request(`https://${host}/`, { headers: { upgrade: "websocket" } }),
        );
      const [version] = await f.db.select().from(schema.workspaceAppVersions);
      const declared = (version as NonNullable<typeof version>).declaration.accounts as AccountsAsking["accounts"];
      for (const host of ["tax.example.com", "other.example.com"]) await opening(host);
      expect(seen.map(({ shown }) => shown)).toEqual(["Company", null]);
      const { port, sent, stop } = await renegotiating((head) => upgradedTo(head));
      try {
        to = () => ({ port, ca: made.cert });
        await opening("tax.example.com");
        expect(sent()).toMatch(/depth=\d+ CN\s*=\s*Company/);
      } finally {
        outbound.sockets.stop();
        stop();
      }
    });

    test("signs, and what signed is the certificate it reads", async () => {
      const signed = await call("sign", { scheme: "ecdsa-sha256" });
      const { certificate, chain, all, has } = await call("read");
      const key = openssl(["x509", "-noout", "-pubkey"], certificate);
      const files = { key, signature: Uint8Array.from(signed), bytes: new Uint8Array(3).fill(7) };
      const checked = withFiles(files, (at) =>
        openssl(["dgst", "-sha256", "-verify", at("key"), "-signature", at("signature"), at("bytes")]).toString(),
      );
      expect(checked).toContain("Verified OK");
      expect([certificate, ...chain].map(nameIn)).toEqual(["Company", "AC Example"]);
      expect([all, has]).toEqual(["{}", ["sign", "read"]]);
      expect(await call("sign", { scheme: "rsa-pkcs1-sha256" })).toEqual({
        ...{ code: "scheme_refused", what: "rsa-pkcs1-sha256", retryable: false },
      });
    });

    test("signs so much and so often, and nothing while the app is paused", async () => {
      expect(await call("sign", { scheme: "ecdsa-sha256", size: APP_SIGNED_BYTES })).toBeArray();
      expect(await call("sign", { scheme: "ecdsa-sha256", size: APP_SIGNED_BYTES + 1 })).toMatchObject({
        code: "message_too_large",
      });
      expect(await call("sign", { scheme: "ecdsa-sha256", times: APP_SIGNATURES_A_MINUTE })).toMatchObject({
        ...{ code: "rate_limited", retryable: true },
      });
      await changeAppState(deps, asking(), "pause");
      expect(await call("sign", { scheme: "ecdsa-sha256" })).toMatchObject({ code: "paused" });
    });

    test("its key is in nothing the code gets, whatever it asks by hand", async () => {
      const lines = company.key.split("\n").filter((line) => line.length > 20 && !line.startsWith("-"));
      expect(lines.length).toBeGreaterThan(1);
      await call("read");
      await call("raw", { what: "get", body: { account: "tax" } });
      expect(
        await call("raw", {
          what: "sign",
          body: { account: "tax", field: "code", certificate: "", scheme: "x", bytes: "" },
        }),
      ).toMatchObject({ code: "not_bound" });
      expect(await call("raw", { what: "sign", body: { account: "tax", field: "file" } })).toMatchObject({
        status: 400,
      });
      const kept = await Promise.all([
        f.db.select().from(schema.workspaceAppAccountFields),
        f.db.select().from(schema.workspaceAppOutsideCalls),
        f.db.select().from(schema.auditLog),
        listAppAccounts(f.db, asking()),
      ]);
      const all = JSON.stringify([answered, kept]);
      for (const secret of [...lines, PASSWORD, CODE.value]) expect(all).not.toContain(secret);
    });

    test("a Version that declares the field a value the code reads gets no key, and asks for one", async () => {
      const declared = 'file: certificate({ label: "Company certificate" })';
      const asValue = INDEX.replace(declared, "file: secret({ readable: true })")
        .replace('await file.sign(new Uint8Array([1]), "ecdsa-sha256");', "")
        .replace(
          "const { file } = await ctx.accounts.tax.get();\n        const bytes",
          "const file: any = {};\n        const bytes",
        )
        .replace(
          "return { ...(await file.read()), all: JSON.stringify(file), has: Object.keys(file) };",
          "return { file };",
        );
      await goLive(asValue);
      expect(await viewOf("tax")).toMatchObject({ state: "needs_reconnect", why: "fields" });
      expect((await viewOf("tax")).form?.fields[0]).toMatchObject({ kind: "secret", kept: null });
      expect(await call("read")).toMatchObject({ code: "needs_reconnect", reason: "fields" });
      await expect(connect("tax", { file: { keep: true }, code: { keep: true } })).rejects.toMatchObject({
        code: "workspace_app.account_field_missing",
      });
      // Gone back to, the certificate is there as it was.
      await goLive(INDEX);
      expect(await viewOf("tax")).toMatchObject({ state: "connected", why: null });
      expect(await call("call", { url: TAX })).toMatchObject({ text: "Company" });
    });

    test("needs reconnecting past its last day, which is told to whoever connected it", async () => {
      const { workspaceAppAccountFields: fields } = schema;
      const yesterday = JSON.stringify(new Date(Date.now() - 86_400_000).toISOString());
      const isIt = eq(fields.field, "file");
      const over = () =>
        f.db
          .update(fields)
          .set({ certificate: sql`jsonb_set(${fields.certificate}, '{to}', ${yesterday}::jsonb)` })
          .where(isIt);
      await sweepAppAccounts({ db: f.db });
      expect(await viewOf("tax")).toMatchObject({ state: "connected" });
      await over();
      await sweepAppAccounts({ db: f.db });
      expect(await viewOf("tax")).toMatchObject({ state: "needs_reconnect", why: "expired" });
      const refused = { code: "needs_reconnect", what: "tax", reason: "expired" };
      expect(await call("call", { url: TAX })).toMatchObject(refused);
      expect(await call("sign", { scheme: "ecdsa-sha256" })).toMatchObject(refused);
      expect(seen).toHaveLength(0);
      // Its other fields are there to keep, and the certificate is asked for anew.
      expect((await viewOf("tax")).form?.fields.map(({ kept }) => kept !== null)).toEqual([false, true]);
      await connect("tax", { file: files(another), code: { keep: true } });
      expect(await call("call", { url: TAX })).toMatchObject({ text: "Another company" });
      // One that ran out between two looks is found by the call that needs it.
      await over();
      expect(await call("sign", { scheme: "ecdsa-sha256" })).toMatchObject(refused);
      expect(await viewOf("tax")).toMatchObject({ why: "expired" });
    });
  });
});

/** A service of openssl's own that asks for a certificate only once it was called, as some of the authorities' do. */
async function renegotiating(answerTo: (head: string) => string = () => said("ok")) {
  const folder = mkdtempSync(join(tmpdir(), "agentes-service-"));
  const [key, cert] = [join(folder, "key"), join(folder, "cert")];
  writeFileSync(key, made.key, { mode: 0o600 });
  writeFileSync(cert, made.cert);
  const args = ["s_server", "-accept", "127.0.0.1:0", "-tls1_2", "-legacy_renegotiation", "-key", key, "-cert", cert];
  const child = spawn("openssl", args);
  let all = "";
  let isAsked = false;
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  const answer = () => {
    if (child.exitCode !== null || child.killed) return;
    if (!/depth=\d/.test(all)) return void setTimeout(answer, 20);
    child.stdin.write(answerTo(all));
  };
  const hear = (piece: Buffer) => {
    all += piece;
    const [, port] = /ACCEPT .*:(\d+)/.exec(all) ?? [];
    if (port) resolve(Number(port));
    if (isAsked || !/^host: /im.test(all) || !/\r?\n\r?\n/.test(all.slice(all.search(/^GET /m)))) return;
    isAsked = true;
    child.stdin.write("R\n");
    answer();
  };
  child.stdout.on("data", hear);
  child.stderr.on("data", hear);
  (child as unknown as EventEmitter).on("exit", () => reject(new Error(all)));
  const at = await promise.finally(() => rmSync(folder, { recursive: true, force: true }));
  return { port: at, sent: () => all, stop: () => child.kill("SIGKILL") };
}
