/**
 * An app calls outside services (ADR 0408 §4). The services are one server on this computer that plays each part, met
 * by names that only this test's DNS knows: the requests go through the server's own guard, and nothing leaves here.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { request as httpRequest } from "node:http";
import type { request as httpsRequest } from "node:https";
import { type AddressInfo, createServer, isIP } from "node:net";
import {
  APP_OUTSIDE_CALLS,
  APP_REQUEST_BYTES,
  APP_REQUESTS_A_MINUTE,
  APP_REQUESTS_OPEN,
  createMemoryBlobStore,
  createMemoryRateLimiter,
  singleStoreResolver,
} from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { count, eq, type SQL, schema, sql } from "@agenteschat/db";
import { source } from "../../adapters/test/app-build-contract";
import {
  type AppExecutions,
  type AppOutbound,
  type AppPageDeps,
  type AppVersionDeps,
  accountsAsked,
  allowOutbound,
  callFromPage,
  changeAppState,
  createAppExecutions,
  createAppOutbound,
  createAppWatchers,
  drainOutbox,
  EXECUTION_JOB,
  setAppsOn,
  submitAppVersion,
} from "../src/index";
import type { OutsideAsking } from "../src/workspace-apps/outbound";
import { type Fixture, setup } from "./fixtures";

const PUBLIC = "93.184.216.34";
/** What each name answers with, every time it is asked. */
const DNS: Record<string, () => string[]> = {
  "api.example.com": () => [PUBLIC],
  "b.example.com": () => [PUBLIC],
  "search.example.com": () => [PUBLIC],
  "inside.example.com": () => ["10.0.0.5"],
  "both.example.com": () => [PUBLIC, "192.168.1.9"],
  "mapped.example.com": () => ["::ffff:10.0.0.5"],
  "six.example.com": () => ["fd00::7"],
  "metadata.example.com": () => ["169.254.169.254"],
  "dead.example.com": () => [PUBLIC],
};

interface Seen {
  method: string;
  path: string;
  headers: Headers;
  bytes: number;
}
let seen: Seen[] = [];
let service: Bun.Server<undefined>;
/** Holds the answers of `/wait` until it is told. */
let letGo = Promise.withResolvers<void>();
let cutAt: string[] = [];
beforeAll(() => {
  service = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    maxRequestBodySize: 2 ** 30,
    async fetch(req) {
      const { pathname, search } = new URL(req.url);
      let bytes = 0;
      const one: Seen = { method: req.method, path: pathname + search, headers: req.headers, bytes: 0 };
      seen.push(one);
      if (req.body) for await (const piece of req.body) bytes += piece.length;
      one.bytes = bytes;
      req.signal.addEventListener("abort", () => cutAt.push(pathname), { once: true });
      if (pathname === "/moved")
        return new Response(null, { status: 302, headers: { location: "https://b.example.com/next" } });
      if (pathname === "/wait") await letGo.promise;
      if (pathname === "/endless") {
        const pull = async (stream: ReadableStreamDefaultController) => {
          stream.enqueue(new Uint8Array(1000));
          await Bun.sleep(20);
        };
        return new Response(new ReadableStream({ pull }));
      }
      if (pathname === "/large")
        return new Response(new ReadableStream({ pull: largeAnswer() }), { headers: { "x-large": "yes" } });
      return new Response(`${req.method} ${pathname}`, { headers: { "x-theirs": "1" } });
    },
  });
});
afterAll(() => service.stop(true));

const LARGE = 200 * 2 ** 20;
/** How much of it the service hasn't given yet. */
let left = 0;
function largeAnswer() {
  left = LARGE;
  return (stream: ReadableStreamDefaultController) => {
    if (left <= 0) return stream.close();
    left -= 2 ** 18;
    stream.enqueue(new Uint8Array(2 ** 18));
  };
}

/** Another service in the place of ours. */
let port: number | undefined;
/** Left out as `node:https` has it by itself, which keeps connections. */
let agent: false | undefined = false;
/** Where each connection went, as the guard pinned it. */
let connected: string[] = [];
/** `node:https`' `request` as far as the address goes, and then to the service that plays them all. */
const request = ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
  const { lookup, hostname, method, path, headers } = options as {
    lookup: (host: string, options: object, found: (error: unknown, address: string) => void) => void;
    hostname: string;
    method: string;
    path: string;
    headers: Record<string, string>;
  };
  lookup(hostname, {}, (_, address) => connected.push(`${hostname} ${address}`));
  const at = hostname === "dead.example.com" ? 1 : (port ?? service.port);
  const to = { hostname: "127.0.0.1", port: at, method, path, headers: { host: hostname, ...headers }, agent };
  return httpRequest(to, onAnswer as never);
}) as unknown as typeof httpsRequest;

let f: Fixture;
let app: { id: string; orgId: string };
let outbound: AppOutbound;
beforeEach(async () => {
  f = await setup();
  const values = { orgId: f.org.id, handle: "orders", name: "Orders", ownerUserId: f.owner.id };
  const [made] = await f.db.insert(schema.workspaceApps).values(values).returning();
  app = { id: made?.id as string, orgId: f.org.id };
  [seen, connected, cutAt] = [[], [], []];
  letGo = Promise.withResolvers<void>();
  outbound = createAppOutbound({
    db: f.db,
    rateLimiter: createMemoryRateLimiter(),
    request,
    resolve: async (host) => {
      const found = DNS[host]?.();
      if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
      return found.map((address) => ({ address, family: isIP(address) }));
    },
  });
});
afterEach(async () => {
  letGo.resolve();
  allowOutbound();
  await outbound.settled();
  await f.close();
});

const host = (name: string, postReads = false) => ({ host: name, postReads });
const approve = (...hosts: ReturnType<typeof host>[]) =>
  f.db.insert(schema.workspaceAppHosts).values(hosts.map((one) => ({ ...one, orgId: app.orgId, appId: app.id })));
const takeBack = (name: string) => f.db.delete(schema.workspaceAppHosts).where(eq(schema.workspaceAppHosts.host, name));
const asking = (hosts: ReturnType<typeof host>[], readOnly = false): OutsideAsking => ({
  hosts,
  ...accountsAsked({ accounts: {} }, { via: "agent" }),
  called: { kind: "tool", name: "send" },
  readOnly,
});
const API = [host("api.example.com")];
const ask = (url: string, init?: RequestInit, as = asking(API)) =>
  outbound.answer(app, as, new Request(url, { redirect: "manual", ...init }));
/** What it came to: the answer's status and words, or what the code of the app meets. */
const outcome = (answer: Promise<Response>) =>
  answer.then(
    async (res) => ({ status: res.status, text: await res.text() }),
    (error) => error.failure ?? { unanswered: error.code },
  );
const written = async () => {
  await outbound.settled();
  return (await f.db.select().from(schema.workspaceAppOutsideCalls).orderBy(schema.workspaceAppOutsideCalls.id)).map(
    ({ host, method, status, error, sentBytes, receivedBytes }) => ({
      host,
      method,
      status,
      error,
      sentBytes,
      receivedBytes,
    }),
  );
};
const until = async (what: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400 && !(await what()); i++) await Bun.sleep(10);
  expect(await what()).toBe(true);
};
const refused = (what: string, more = {}) => ({ code: "host_not_approved", what, retryable: false, ...more });

describe("which hosts", () => {
  test("one that is both declared and approved, and nothing else", async () => {
    expect(await outcome(ask("https://api.example.com/v1"))).toEqual(refused("api.example.com"));
    await approve(...API);
    expect(await outcome(ask("https://api.example.com/v1?page=2"))).toEqual({ status: 200, text: "GET /v1" });
    expect(connected).toEqual([`api.example.com ${PUBLIC}`]);
    for (const [url, what] of [
      ["https://b.example.com/", "b.example.com"],
      ["https://api.example.com:8443/", "api.example.com:8443"],
      ["https://api.example.com.evil.example/", "api.example.com.evil.example"],
    ] as const)
      expect(await outcome(ask(url))).toEqual(refused(what));
    // A Version that declares it no more, though the approval still stands.
    expect(await outcome(ask("https://api.example.com/", {}, asking([])))).toEqual(refused("api.example.com"));
    expect(await outcome(ask("http://api.example.com/"))).toEqual(refused("api.example.com", { reason: "not_https" }));
    expect(seen).toHaveLength(1);
  });

  test("a star is one label", async () => {
    const all = [host("*.example.com")];
    await approve(...all);
    expect(await outcome(ask("https://b.example.com/", {}, asking(all)))).toMatchObject({ status: 200 });
    for (const name of ["example.com", "a.b.example.com"])
      expect(await outcome(ask(`https://${name}/`, {}, asking(all)))).toEqual(refused(name));
  });

  test("another app's approval is that app's alone", async () => {
    const values = { orgId: f.org.id, handle: "other", name: "Other", ownerUserId: f.owner.id };
    const [other] = await f.db.insert(schema.workspaceApps).values(values).returning();
    await approve(...API);
    const theirs = outbound.answer(
      { id: other?.id as string, orgId: app.orgId },
      asking(API),
      new Request("https://api.example.com/"),
    );
    expect(await outcome(theirs)).toEqual(refused("api.example.com"));
  });

  test("a private address is refused, approved or not: by its name, by any of its answers, mapped, and by IP", async () => {
    const inside = Object.keys(DNS).filter((name) => /^(inside|both|mapped|six|metadata)/.test(name));
    const every = [...inside.map((name) => host(name)), host("nas.internal"), host("localhost")];
    await approve(...every);
    for (const { host: name } of every)
      expect(await outcome(ask(`https://${name}/`, {}, asking(every)))).toEqual(refused(name, { reason: "private" }));
    // No approval names an IP, and any public site is none of these.
    const any = [host("*")];
    await approve(...any);
    for (const ip of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "[::1]", "[::ffff:10.0.0.5]", "[fd00::7]"])
      expect(await outcome(ask(`https://${ip}/`, {}, asking(any)))).toMatchObject({
        code: "host_not_approved",
        reason: "private",
      });
    expect(connected).toEqual([]);
  });

  test("a name that changes its answer after the check moves nothing", async () => {
    await approve(...API);
    const answers = [[PUBLIC], ["10.0.0.5"]];
    let asked = 0;
    DNS["api.example.com"] = () => answers[Math.min(asked++, 1)] as string[];
    try {
      expect(await outcome(ask("https://api.example.com/"))).toMatchObject({ status: 200 });
      expect([asked, connected]).toEqual([1, [`api.example.com ${PUBLIC}`]]);
      expect(await outcome(ask("https://api.example.com/"))).toMatchObject({ reason: "private" });
    } finally {
      DNS["api.example.com"] = () => [PUBLIC];
    }
  });

  test("the operator's own network is open to a host approved by name, and never to any public site", async () => {
    allowOutbound({ hosts: ["inside.example.com"], cidrs: ["10.0.0.0/8"] });
    const [named, any] = [[host("inside.example.com")], [host("*")]];
    await approve(...named, ...any);
    expect(await outcome(ask("https://inside.example.com/", {}, asking(named)))).toMatchObject({ status: 200 });
    expect(connected).toEqual(["inside.example.com 10.0.0.5"]);
    expect(await outcome(ask("https://inside.example.com/", {}, asking(any)))).toMatchObject({ reason: "private" });
    expect(await outcome(ask("https://api.example.com/", {}, asking(any)))).toMatchObject({ status: 200 });
  });

  test("a redirect is never followed: the code gets it, and its next hop is asked for like any other", async () => {
    await approve(...API);
    const moved = await ask("https://api.example.com/moved");
    expect([moved.status, moved.headers.get("location")]).toEqual([302, "https://b.example.com/next"]);
    expect(seen).toHaveLength(1);
    expect(await outcome(ask("https://b.example.com/next"))).toEqual(refused("b.example.com"));
  });
});

describe("a read", () => {
  test("only gets, but where a host's POST was approved as one that reads", async () => {
    const both = [host("api.example.com"), host("search.example.com", true)];
    const search = "https://search.example.com/find";
    await approve(host("api.example.com"), host("search.example.com"));
    const read = asking(both, true);
    const post = { method: "POST", body: "{}" };
    for (const method of ["GET", "HEAD"])
      expect(await outcome(ask("https://api.example.com/", { method }, read))).toMatchObject({ status: 200 });
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
      expect(await outcome(ask("https://api.example.com/", { method }, read))).toMatchObject({ code: "read_only" });
    // Declared as one, and approved before it was.
    expect(await outcome(ask(search, post, read))).toMatchObject({ code: "read_only", what: "search.example.com" });
    await f.db
      .update(schema.workspaceAppHosts)
      .set({ postReads: true })
      .where(eq(schema.workspaceAppHosts.host, "search.example.com"));
    expect(await outcome(ask(search, post, read))).toEqual({ status: 200, text: "POST /find" });
    expect(await outcome(ask(search, { method: "DELETE" }, read))).toMatchObject({ code: "read_only" });
    expect(seen.map(({ method }) => method)).toEqual(["GET", "HEAD", "POST"]);
  });
});

describe("limits", () => {
  test("so many requests a minute, refused ones too, with the seconds to wait", async () => {
    for (let i = 0; i < APP_REQUESTS_A_MINUTE; i++) await outcome(ask("https://api.example.com/"));
    const after = await outcome(ask("https://api.example.com/"));
    expect(after).toMatchObject({ code: "rate_limited", retryable: true });
    expect(after.seconds).toBeWithin(1, 61);
    // The ones past it aren't written down, or an app could write without end.
    await outbound.settled();
    expect(await f.db.$count(schema.workspaceAppOutsideCalls)).toBe(APP_REQUESTS_A_MINUTE);
  });

  test("so many open at once, until their answers were passed on", async () => {
    await approve(...API);
    const waiting = Array.from({ length: APP_REQUESTS_OPEN }, () => ask("https://api.example.com/wait"));
    await until(() => seen.length === APP_REQUESTS_OPEN);
    const over = { code: "limit_reached", what: "requests_open", retryable: true };
    expect(await outcome(ask("https://api.example.com/"))).toEqual(over);
    letGo.resolve();
    const answers = await Promise.all(waiting);
    // Answered and not read yet, each still holds its place.
    expect(await outcome(ask("https://api.example.com/"))).toEqual(over);
    await answers[0]?.text();
    expect(await outcome(ask("https://api.example.com/"))).toMatchObject({ status: 200 });
    for (const one of answers.slice(1)) await one.body?.cancel();
  });

  test("a body past its limit is refused, by the length it says or as it comes", async () => {
    await approve(...API);
    const url = "https://api.example.com/upload";
    const headers = { "content-length": String(APP_REQUEST_BYTES + 1) };
    const said = await outcome(ask(url, { method: "POST", body: endless(), headers }));
    expect(said).toMatchObject({ code: "message_too_large", what: "api.example.com" });
    expect(seen).toEqual([]);
    expect(await outcome(ask(url, { method: "POST", body: endless() }))).toMatchObject({ code: "message_too_large" });
    expect(await outcome(ask(url, { method: "POST", body: sized(APP_REQUEST_BYTES) }))).toMatchObject({ status: 200 });
    expect(seen.at(-1)?.bytes).toBe(APP_REQUEST_BYTES);
  }, 30_000);

  test("what is passed on is never held: whoever takes nothing keeps the other side waiting", async () => {
    await approve(...API);
    const answer = await ask("https://api.example.com/large");
    await Bun.sleep(500);
    // What fits in the sockets between them, and no more.
    expect(LARGE - left).toBeLessThan(LARGE / 4);
    let read = 0;
    for await (const piece of answer.body as ReadableStream<Uint8Array>) read += piece.length;
    expect(read).toBe(LARGE);

    const deaf = createServer((socket) => void socket.pause());
    await new Promise<void>((done) => deaf.listen(0, "127.0.0.1", done));
    port = (deaf.address() as AddressInfo).port;
    try {
      let given = 0;
      const body = sized(APP_REQUEST_BYTES, (bytes) => (given += bytes));
      const call = new AbortController();
      const waits = outcome(ask("https://api.example.com/upload", { method: "POST", body, signal: call.signal }));
      await Bun.sleep(500);
      expect(given).toBeWithin(1, APP_REQUEST_BYTES / 4);
      call.abort();
      await waits;
    } finally {
      port = undefined;
      deaf.close();
    }
  }, 30_000);
});

/** `size` bytes, in pieces. */
function sized(size: number, taken: (bytes: number) => void = () => {}): ReadableStream<Uint8Array> {
  let left = size;
  return new ReadableStream({
    pull(stream) {
      if (left <= 0) return stream.close();
      const piece = Math.min(left, 2 ** 18);
      left -= piece;
      taken(piece);
      stream.enqueue(new Uint8Array(piece));
    },
  });
}
const endless = () => sized(Number.POSITIVE_INFINITY);

describe("what goes and what comes back", () => {
  test("the app's own headers and body, but none of the connection's, nor another host", async () => {
    await approve(...API);
    const headers = {
      authorization: "Bearer the-app-s-own",
      cookie: "session=the-app-s-own",
      "x-mine": "yes",
      host: "b.example.com",
      connection: "x-hop",
      "x-hop": "no",
      "proxy-authorization": "Basic no",
      te: "trailers",
      expect: "100-continue",
      "content-type": "application/json",
    };
    const res = await ask("https://api.example.com/v1", { method: "POST", body: '{"a":1}', headers });
    expect([res.headers.get("x-theirs"), await res.text()]).toEqual(["1", "POST /v1"]);
    const got = Object.fromEntries(seen[0]?.headers ?? []);
    expect(got).toMatchObject({
      host: "api.example.com",
      authorization: "Bearer the-app-s-own",
      cookie: "session=the-app-s-own",
      "x-mine": "yes",
      "content-type": "application/json",
    });
    for (const name of ["x-hop", "proxy-authorization", "te", "expect", "x-forwarded-for", "forwarded", "via"])
      expect([name, got[name]]).toEqual([name, undefined]);
    expect(seen[0]?.bytes).toBe(7);
  });

  test("a service that can't be found or doesn't answer is no refusal: the code hears the system's word", async () => {
    const all = [host("dead.example.com"), host("nowhere.example.com")];
    await approve(...all);
    expect(await outcome(ask("https://dead.example.com/", {}, asking(all)))).toEqual({ unanswered: "ECONNREFUSED" });
    expect(await outcome(ask("https://nowhere.example.com/", {}, asking(all)))).toEqual({ unanswered: "ENOTFOUND" });
  });

  test("a line for each: the host, how it ended and its bytes, and never the path or what was in it", async () => {
    await approve(...API);
    await outcome(ask("https://api.example.com/v1?token=abc", { method: "POST", body: "four" }));
    await outcome(ask("https://b.example.com/secret"));
    await outcome(ask("https://api.example.com/", { method: "PROPFIND" }));
    // Left unread by the code: the service did answer.
    await (await ask("https://api.example.com/endless")).body?.cancel();
    const line = { host: "api.example.com", status: 200, error: null };
    expect(await written()).toEqual([
      { ...line, method: "POST", sentBytes: 4, receivedBytes: 8 },
      {
        ...line,
        host: "b.example.com",
        method: "GET",
        status: null,
        error: "host_not_approved",
        sentBytes: 0,
        receivedBytes: 0,
      },
      { ...line, method: "other", sentBytes: 0, receivedBytes: 10 },
      { ...line, method: "GET", sentBytes: 0, receivedBytes: 0 },
    ]);
    const { rows } = (await f.db.execute(
      sql`select to_jsonb(c)::text as line from workspace_app_outside_calls c`,
    )) as unknown as { rows: { line: string }[] };
    for (const { line } of rows) expect(line).not.toMatch(/token|secret|v1/);
  });

  test("a Step's is kept while its execution is in flight, and for its days once that ended", async () => {
    const [version] = await f.db
      .insert(schema.workspaceAppVersions)
      .values({
        orgId: app.orgId,
        appId: app.id,
        number: 1,
        declaration: {},
        pieces: [],
        protocol: 1,
        appPackage: "1",
        compatibilityDate: "2026-01-01",
        compatibilityFlags: [],
        message: "One",
      })
      .returning();
    const own = { orgId: app.orgId, appId: app.id };
    const execution = async (endedAt: SQL | null) => {
      const values = {
        ...own,
        versionId: version?.id as string,
        name: "one",
        input: "{}",
        startedBy: { via: "agent" },
      };
      const state = endedAt ? "done" : "running";
      const [made] = await f.db
        .insert(schema.workspaceAppExecutions)
        .values({ ...values, state, endedAt })
        .returning();
      const step = { orgId: app.orgId, executionId: made?.id as string, kind: "do", name: "sends", nth: 1 } as const;
      const [kept] = await f.db.insert(schema.workspaceAppExecutionSteps).values(step).returning();
      return kept?.id as string;
    };
    const steps = [
      await execution(null),
      await execution(sql`now() - interval '29 days'`),
      await execution(sql`now() - interval '31 days'`),
      Bun.randomUUIDv7(),
    ];
    await approve(...API);
    for (const step of steps) await outcome(ask("https://api.example.com/", {}, { ...asking(API), step: { step } }));
    await outbound.settled();
    await f.db.update(schema.workspaceAppOutsideCalls).set({ at: sql`now() - interval '40 days'` });
    await outbound.sweep();
    const left = await f.db.select().from(schema.workspaceAppOutsideCalls).orderBy(schema.workspaceAppOutsideCalls.id);
    expect(left.map(({ stepId }) => stepId)).toEqual(steps.slice(0, 2));
  });

  test("of an app's lines the newest stay, and a Step's are counted apart", async () => {
    const step = Bun.randomUUIDv7();
    const line = { orgId: app.orgId, appId: app.id, host: "api.example.com", method: "GET", ms: 1 };
    const lines = (count: number, stepId: string | null) =>
      Array.from({ length: count }, (_, sentBytes) => ({ ...line, stepId, sentBytes, receivedBytes: 0 }));
    const all = [...lines(APP_OUTSIDE_CALLS + 2, null), ...lines(3, step)];
    for (let i = 0; i < all.length; i += 2000)
      await f.db.insert(schema.workspaceAppOutsideCalls).values(all.slice(i, i + 2000));
    await outbound.sweep();
    const { stepId, sentBytes } = schema.workspaceAppOutsideCalls;
    const left = await f.db
      .select({ stepId, count: count(), oldest: sql<number>`min(${sentBytes})::int` })
      .from(schema.workspaceAppOutsideCalls)
      .groupBy(stepId);
    expect(left).toContainEqual({ stepId: null, count: APP_OUTSIDE_CALLS, oldest: 2 });
    expect(left).toContainEqual({ stepId: step, count: 3, oldest: 0 });
  });

  test("what is older than its days is forgotten", async () => {
    await approve(...API);
    await outcome(ask("https://api.example.com/old"));
    await outbound.settled();
    await f.db.update(schema.workspaceAppOutsideCalls).set({ at: sql`now() - interval '31 days'` });
    await outcome(ask("https://api.example.com/new"));
    await outbound.settled();
    await outbound.sweep();
    expect(await f.db.$count(schema.workspaceAppOutsideCalls)).toBe(1);
  });
});

describe("while a request is out", () => {
  test("its host taken back cuts it, whether or not its answer began", async () => {
    const both = [host("api.example.com"), host("b.example.com")];
    await approve(...both);
    const waits = outcome(ask("https://api.example.com/wait"));
    const answer = await ask("https://api.example.com/endless");
    const reader = answer.body?.getReader();
    await reader?.read();
    const other = await ask("https://b.example.com/endless", {}, asking(both));
    await takeBack("api.example.com");
    expect(await waits).toEqual(refused("api.example.com"));
    const rest = (async () => {
      while (!(await reader?.read())?.done);
    })();
    await expect(rest).rejects.toThrow();
    await until(() => cutAt.length === 2);
    expect(await other.body?.getReader().read()).toMatchObject({ done: false });
    expect(await written()).toMatchObject([
      { host: "api.example.com", error: "host_not_approved" },
      { host: "api.example.com", error: "host_not_approved" },
    ]);
  });

  test("an upload ends with its answer: none goes on past the limit, what is written down and a host taken back", async () => {
    await approve(...API);
    let got = 0;
    const hasty = createServer((socket) => {
      socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"));
      socket.on("data", (piece) => (got += piece.length));
      socket.on("error", () => {});
    });
    await new Promise<void>((done) => hasty.listen(0, "127.0.0.1", done));
    [port, agent] = [(hasty.address() as AddressInfo).port, undefined];
    const slow = new ReadableStream({
      async pull(stream) {
        await Bun.sleep(20);
        stream.enqueue(new Uint8Array(1000));
      },
    });
    try {
      expect(await outcome(ask("https://api.example.com/upload", { method: "POST", body: slow }))).toEqual({
        status: 200,
        text: "ok",
      });
      await Bun.sleep(100);
      const then = got;
      await Bun.sleep(300);
      expect(got).toBe(then);
    } finally {
      [port, agent] = [undefined, false];
      hasty.close();
    }
  });

  test("the end of its call cuts it at the service too", async () => {
    await approve(...API);
    const call = new AbortController();
    const waits = outcome(ask("https://api.example.com/wait", { signal: call.signal }));
    const answer = await ask("https://api.example.com/endless", { signal: call.signal });
    await answer.body?.getReader().read();
    await until(() => seen.length === 2);
    call.abort();
    expect(await waits).toEqual({ unanswered: "ABORT_ERR" });
    await until(() => cutAt.length === 2);
  });
});

/** An app's own code, from its `fetch` to the service and back. */
describe("an app that calls outside", () => {
  const INDEX = `import { defineApp, durable, mutation, query, z } from "@agenteschat/app";
type Any = any;
const any = z.any();
const get = async (_: Any, { url, ...init }: Any) => {
  try {
    const res = await fetch(url, init);
    return { status: res.status, text: await res.text() };
  } catch (error: Any) {
    return { code: error.code, what: error.what, seconds: error.seconds, cause: error.cause?.code };
  }
};
export default defineApp({ name: "Orders", description: "Keeps orders", language: "en", hosts: ["api.example.com"],
  tools: {
    read: query({ description: "Reads", input: any }, get),
    change: mutation({ description: "Changes", input: any }, get),
    begin: mutation({ description: "Begins", input: any }, (ctx: Any, name: Any) => ctx.durable[name].start({}, {})),
  },
  durable: {
    steps: durable({ input: any }, (step) => step.do("sends", { retries: { limit: 1, delay: "1 second" } }, async (ctx) => {
      const url = "https://api.example.com/orders";
      const res = await fetch(url, { method: "POST", headers: { "idempotency-key": ctx.step.key } });
      if (ctx.step.attempt < 2) throw new Error("it stopped after the order was sent");
      return res.status;
    })),
    body: durable({ input: any }, () => get(null, { url: "https://api.example.com/body" })),
  } });
`;
  const sandbox = createFakeAppSandbox();
  let built: ReturnType<typeof sandbox.build> | undefined;
  afterAll(() => sandbox.close());

  let deps: AppPageDeps & AppVersionDeps;
  let executions: AppExecutions;
  let now: Date;
  beforeEach(async () => {
    setAppsOn(true);
    now = new Date();
    const blobs = singleStoreResolver(createMemoryBlobStore());
    executions = createAppExecutions({
      db: f.db,
      blobs,
      appSandbox: sandbox,
      appDatabases: null,
      outbound,
      now: () => now,
    });
    deps = {
      db: f.db,
      blobs,
      appSandbox: {
        ...sandbox,
        build: (build) => {
          built ??= sandbox.build(build);
          return built;
        },
      },
      executions: executions.deps,
      outbound,
      rateLimiter: createMemoryRateLimiter(),
      watchers: createAppWatchers({ db: f.db, pubsub: f.pubsub, masterSecret: "a stand-in for the server's key" }),
    };
    await approve(...API);
    const by = { userId: f.owner.id };
    const change = {
      orgId: app.orgId,
      appId: app.id,
      base: null,
      files: source({ "index.ts": INDEX }),
      message: "",
      by,
    };
    const kept = await submitAppVersion(deps, change);
    if (!kept.ok || !kept.live) throw new Error(JSON.stringify(kept));
  });
  afterEach(() => setAppsOn(false));

  // biome-ignore lint/suspicious/noExplicitAny: what an app's own tool answers.
  const call = async (tool: string, input: unknown): Promise<any> => {
    const asking = { orgId: app.orgId, userId: f.owner.id, app: "orders" };
    const answer = await callFromPage(deps, asking, { tool, input, watch: false });
    return answer.ok ? answer.value : answer.error;
  };

  test("a tool that reads gets, one that changes posts, and each hears by a code what it may not", async () => {
    const url = "https://api.example.com/v1";
    expect(await call("read", { url })).toEqual({ status: 200, text: "GET /v1" });
    expect(await call("change", { url, method: "POST", body: "{}" })).toEqual({ status: 200, text: "POST /v1" });
    expect(await call("read", { url, method: "POST" })).toEqual({ code: "read_only", what: "api.example.com" });
    const elsewhere = { code: "host_not_approved", what: "b.example.com" };
    expect(await call("change", { url: "https://b.example.com/" })).toEqual(elsewhere);
    // The next hop of a redirect is a call like any other.
    expect(await call("read", { url: "https://api.example.com/moved" })).toEqual(elsewhere);
    expect(seen.map(({ path }) => path)).toEqual(["/v1", "/v1", "/moved"]);
  });

  test("a Paused app reaches nothing outside", async () => {
    await changeAppState(
      { ...deps, pubsub: f.pubsub },
      { orgId: app.orgId, userId: f.owner.id, app: "orders" },
      "pause",
    );
    expect(await call("read", { url: "https://api.example.com/v1" })).toMatchObject({ code: "paused" });
    expect(seen).toEqual([]);
  });

  test("a Step calls outside with the same key at each try, and a body may not", async () => {
    const settle = async () => {
      for (let i = 0; i < 20; i++) {
        await executions.tick();
        if ((await drainOutbox(f.db, { [EXECUTION_JOB]: executions.run }, { now })) === 0) return;
      }
    };
    await call("begin", "steps");
    await call("begin", "body");
    await settle();
    now = new Date(now.getTime() + 60_000);
    await settle();
    const all = await f.db.select().from(schema.workspaceAppExecutions);
    const resultOf = (name: string) => JSON.parse(all.find((one) => one.name === name)?.result ?? "null");
    expect(resultOf("steps")).toBe(200);
    const keys = seen.map(({ path, headers }) => [path, headers.get("idempotency-key")]);
    expect(keys).toEqual([["/orders", expect.any(String)], keys[0] as [string, string]]);
    // Each try's line names its Step.
    await outbound.settled();
    const lines = await f.db.select().from(schema.workspaceAppOutsideCalls);
    expect(lines.map(({ stepId }) => stepId)).toEqual([keys[0]?.[1] as string, keys[0]?.[1] as string]);
    expect(resultOf("body")).toMatchObject({ code: "failed" });
  });
});
