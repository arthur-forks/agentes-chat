/** What an outside service hears as it calls a Workspace app, and what becomes of its call (ADR 0406 §3 to §7). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { type AppSandboxStatus, createMemoryRateLimiter } from "@agenteschat/adapters";
import { and, eq, isNull, schema, sql } from "@agenteschat/db";
import {
  appActivity,
  appVersionPage,
  appWebhookCalls,
  appWebhookPage,
  changeAppAccess,
  changeAppState,
  connectAppAccount,
  decideCalls,
  newWebhookAddress,
  resumeWebhook,
  setOrgStanding,
} from "../src/index";
import { DAY, executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { declares, sha256Of, type WebhooksApp, webhooksApp } from "./webhooks-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: WebhooksApp;
afterEach(() => a.close());

test("the Building guide's own example answers Meta's check and keeps a message once", async () => {
  const guide = await Bun.file(new URL("../../app/skills/webhooks.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, file = "", text = ""] = /```sql\n-- migrations\/(\S+)\n([\s\S]*?)```/.exec(guide) ?? [];
  a = await webhooksApp(sandbox, index, {
    // Beside the tables of every app of these tests.
    files: { [`migrations/${file.replace("0001", "0002")}`]: text },
  });
  const fields = { app_secret: { value: "a-made-up-app-secret" }, verify_token: { value: "a-made-up-token" } };
  await connectAppAccount(a.deps as never, a.asking, "meta", { over: null, unchecked: true, fields });
  const check = (token: string) =>
    a.send("whatsapp", { method: "GET", query: `hub.challenge=1158201444&hub.verify_token=${token}` });
  expect(await check("a-made-up-token")).toMatchObject({ status: 200, body: "1158201444" });
  expect(await check("another")).toMatchObject({ status: 403 });
  // As https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples has it, a status update beside.
  const update = (value: object) => ({ id: "0", changes: [{ field: "messages", value }] });
  const messages = [
    { from: "16315551234", id: "wamid.ID", timestamp: "1603059201", type: "text", text: { body: "Hi" } },
  ];
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [update({ messages }), update({ statuses: [] })],
  });
  const signed = { body, headers: { "x-hub-signature-256": `sha256=${sha256Of("a-made-up-app-secret", body)}` } };
  for (let i = 0; i < 2; i++) expect(await a.send("whatsapp", signed)).toMatchObject({ status: 200 });
  await a.settle();
  expect((await a.rows()).map(({ state }) => state)).toEqual(["answered", "answered", "handled", "handled"]);
  expect(await a.call("list")).toEqual([{ said: "Hi" }]);
});

describe("Meta's webhooks", () => {
  /** As its documentation has it: https://developers.facebook.com/docs/graph-api/webhooks/getting-started */
  const PAYLOAD =
    '{"entry":[{"time":1520383571,"changes":[{"field":"photos","value":{"verb":"update","object_id":"10211885744794461"}}],"id":"10210299214172187","uid":"10210299214172187"}],"object":"user"}';
  const APP_SECRET = "a-made-up-app-secret";
  const VERIFY = "a-made-up-verify-token";
  const META = declares(
    `{ meta: webhook({
      methods: ["GET", "POST"],
      signature: hmac({ header: "X-Hub-Signature-256", prefix: "sha256=", secret: "meta.app" }),
      respond: { GET: async (ctx: Any, { query }: Any) => {
        const { verify } = await ctx.accounts.meta.get();
        return query["hub.mode"] === "subscribe" && query["hub.verify_token"] === verify
          ? { status: 200, body: query["hub.challenge"] } : { status: 403 };
      } },
      handle: async (ctx: Any, call: Any) => note(ctx, call.json().object + " " + call.json().entry[0].changes[0].field),
    }) }`,
    `accounts: { meta: account({ scope: "app", hosts: ["graph.example.com"],
      auth: secrets({ app: secret({ label: "App secret" }), verify: secret({ label: "Verify token", readable: true }) }) }) }`,
  );
  const open = async () => {
    a = await webhooksApp(sandbox, META);
    const fields = { app: { value: APP_SECRET }, verify: { value: VERIFY } };
    await connectAppAccount(a.deps as never, a.asking, "meta", { over: null, unchecked: true, fields });
  };

  test("its check is answered with the challenge, and a stranger's is not", async () => {
    await open();
    const query = (token: string) => `hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${token}`;
    expect(await a.send("meta", { method: "GET", query: query(VERIFY) })).toMatchObject({
      status: 200,
      body: "1158201444",
    });
    expect(await a.send("meta", { method: "GET", query: query("another") })).toMatchObject({ status: 403 });
  });

  test("a signed POST is answered at once, and handled after", async () => {
    await open();
    const headers = { "x-hub-signature-256": `sha256=${sha256Of(APP_SECRET, PAYLOAD)}` };
    expect(await a.send("meta", { body: PAYLOAD, headers })).toMatchObject({ status: 200, body: null });
    expect(await a.notes()).toEqual([]);
    expect(await a.room()).toMatchObject({ calls: 1, bodies: 1 });
    await a.settle();
    expect(await a.notes()).toEqual(["user photos"]);
    expect(await a.rows()).toMatchObject([{ method: "POST", state: "handled", status: 200 }]);
    // What it brought is gone the moment it is handled.
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
  });
});

const HOOKS = declares(
  `{
    plain: webhook({ methods: ["POST", "PUT"], signature: none(), deliveryId: { header: "X-Delivery" }, handle: work }),
    other: webhook({ methods: ["POST"], signature: none(), handle: work }),
    signed: webhook({ methods: ["POST"], signature: standardWebhooks({ secret: generated() }), deliveryId: { header: "webhook-id" }, handle: work }),
    hashed: webhook({ methods: ["GET", "POST"], signature: hmac({ header: "X-Signature", prefix: "sha256=", secret: generated() }), maxBody: "1 KiB", deliveryId: { header: "X-Delivery" }, handle: work }),
    answers: webhook({ methods: ["POST"], signature: none(), deliveryId: { header: "X-Delivery" }, handle: work,
      respond: { POST: async (ctx: Any, call: Any) => { await note(ctx, "answered"); await work(ctx, call); return call.json(); } } }),
  }`,
  "",
  `{ asks: durable({ input: any }, (step) => step.do("asks", { retries: { limit: 0 } }, async (ctx) => {
    if (!(await isNoted(ctx, "open"))) throw new AppError("closed", "It is closed");
  })), sleeps: durable({ input: any }, (step) => step.sleep("long", "60 days")) }`,
);
const open = async (more?: Parameters<typeof webhooksApp>[2]) => {
  a = await webhooksApp(sandbox, HOOKS, more);
};
const state = (act: "pause" | "resume" | "archive" | "restore") => changeAppState(a.deps as never, a.asking, act);
/** Has every handler that fails work from now on. */
const mend = () => a.call("note", { what: "open" });
const states = async (webhook?: string) => (await a.rows(webhook)).map((row) => row.state);

describe("who is let in", () => {
  beforeEach(() => open());

  test("nobody listens at an address that isn't one, wasn't approved, or whose app is Archived: all hear the same", async () => {
    const address = await a.addressed("plain");
    const heard = [
      await a.at("/api/app-hooks/nobody"),
      await a.at("/api/app-hooks/"),
      // One letter of it is another.
      await a.at(address.slice(0, -1) + (address.endsWith("A") ? "B" : "A")),
      await a.at(address.slice(0, -4)),
    ];
    await changeAppAccess(a.deps as never, a.asking, { changes: [], webhooksOut: ["plain"] });
    heard.push(await a.at(address), await a.at(address, { method: "TRACE" }));
    const other = await a.addressed("other");
    await state("archive");
    heard.push(await a.at(other));
    for (const answer of heard) expect(answer).toEqual(heard[0] as never);
    expect(heard[0]).toMatchObject({ status: 404, body: null });
    await a.hooks.settled();
    expect(await a.rows()).toEqual([]);
  });

  test("a method it doesn't declare, a body over its limit, by what it says or by what it is", async () => {
    expect(await a.send("plain", { method: "DELETE" })).toMatchObject({ status: 405, headers: { allow: "POST, PUT" } });
    const said = await a.send("hashed", { headers: { "content-length": "1025" }, body: "small" });
    expect(said.status).toBe(413);
    // It never says how large it is, and never ends.
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(to) {
        sent += 512;
        to.enqueue(new Uint8Array(512));
      },
    });
    expect((await a.send("hashed", { body: endless })).status).toBe(413);
    expect(sent).toBeLessThan(8 * 512);
    await a.settle();
    expect(await a.notes()).toEqual([]);
    expect(await a.rows()).toMatchObject([
      { state: "refused", why: "method", status: 405, times: 1 },
      { state: "refused", why: "too_large", status: 413, times: 2 },
    ]);
  });

  const sign = (secret: string, id: string, at: Date, body: string) => {
    const timestamp = String(Math.floor(at.getTime() / 1000));
    const key = Buffer.from(secret.replace("whsec_", ""), "base64");
    const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
    return { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` };
  };

  test("the example of Standard Webhooks' own documentation is what `sign` above makes", () => {
    // https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
    const body = '{"test": 2432232314}';
    const at = new Date(1614265330_000);
    expect(sign("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", at, body)).toMatchObject({
      "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    });
  });

  test("Standard Webhooks: signed is taken, and what is old, of another call or of no secret is refused", async () => {
    const early = await a.send("signed", { body: "{}" });
    expect(early).toMatchObject({ status: 503, headers: { "retry-after": "60" } });
    const secret = await a.secret("signed");
    const good = sign(secret, "msg_1", a.now(), "one");
    const given = (more: Record<string, string>, body = "one") =>
      a.send("signed", { body, headers: { ...good, ...more } });
    const refusals = [
      await a.send("signed", { body: "one" }),
      await given({}, "two"),
      await given({ "webhook-id": "msg_2" }),
      await given({ "webhook-signature": good["webhook-signature"].slice(0, -2) }),
      await given({ "webhook-signature": good["webhook-signature"].replace("v1,", "v2,") }),
      await given(sign(secret, "msg_1", new Date(a.now().getTime() - 6 * MINUTE), "one")),
      await given(sign(secret, "msg_1", new Date(a.now().getTime() + 6 * MINUTE), "one")),
    ];
    expect(refusals.map(({ status }) => status)).toEqual(refusals.map(() => 401));
    // A service that changes its secret sends two for a while.
    const both = { "webhook-signature": `v1,${"A".repeat(43)}= ${good["webhook-signature"]}` };
    expect((await given(both)).status).toBe(200);
    // One made anew stops the one before.
    await a.secret("signed");
    expect((await given({ "webhook-id": "msg_3" })).status).toBe(401);
    await a.settle();
    expect(await a.notes()).toEqual(["one"]);
  });

  test("an HMAC in a header: missing, wrong, cut short or sent twice, it is refused before any code runs", async () => {
    const secret = await a.secret("hashed");
    const good = `sha256=${sha256Of(secret, "one")}`;
    const given = async (signature?: string, body = "one") => {
      const headers = new Headers(signature === undefined ? {} : { "x-signature": signature });
      return (await a.send("hashed", { body, headers: Object.fromEntries(headers) })).status;
    };
    const twice = new Headers([
      ["x-signature", good],
      ["x-signature", good],
    ]).get("x-signature") as string;
    for (const bad of [
      undefined,
      "",
      "sha256=",
      good.slice(0, -1),
      good.slice(7),
      twice,
      `sha256=${sha256Of("another", "one")}`,
    ])
      expect(await given(bad)).toBe(401);
    expect(await given(good, "One")).toBe(401);
    await a.settle();
    expect(await a.notes()).toEqual([]);
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
    expect(await a.rows()).toMatchObject([{ state: "refused", why: "signature", status: 401, times: 8 }]);
    expect(await given(good)).toBe(200);
  });

  test("bad signatures past the rate of one caller hear 429, and nobody else does", async () => {
    const secret = await a.secret("hashed");
    const bad = () => a.send("hashed", { body: "one", ip: "192.0.2.66" });
    for (let i = 0; i < 30; i++) expect((await bad()).status).toBe(401);
    expect(await bad()).toMatchObject({ status: 429, headers: { "retry-after": "60" } });
    const headers = { "x-signature": `sha256=${sha256Of(secret, "one")}` };
    // Even from the same address, for a service shares its own with others.
    expect((await a.send("hashed", { body: "one", headers, ip: "192.0.2.66" })).status).toBe(200);
    expect((await a.send("hashed", { body: "one" })).status).toBe(401);
  });
});

test("past a webhook's, an app's or a workspace's rate the service is told to come back, and what was refused counts for none", async () => {
  const limiter = createMemoryRateLimiter();
  const limits: Record<string, number> = {};
  const consume: typeof limiter.consume = (key, { limit, windowMs }) =>
    limiter.consume(key, { limit: limits[key.split(":")[0] as string] ?? limit, windowMs });
  await open({ deps: { rateLimiter: { ...limiter, consume, release: (key) => limiter.release(key) } } });
  const three = async (webhook: string) => {
    const heard = [];
    for (let i = 0; i < 3; i++) heard.push((await a.send(webhook, { body: `{"status":20${i}}` })).status);
    return heard;
  };
  limits["app-webhook"] = 2;
  limits["app-webhook-app"] = 4;
  expect(await three("plain")).toEqual([200, 200, 429]);
  expect(await three("other")).toEqual([200, 200, 429]);
  // Its own rate has room, and the app's has none.
  expect(await a.send("answers", { body: '{"status":200}' })).toMatchObject({
    status: 429,
    headers: { "retry-after": "60" },
  });
  limits["app-webhook-app"] = 6;
  limits["app-webhook-org"] = 5;
  expect(await three("answers")).toEqual([200, 429, 429]);
});

describe("a repeat", () => {
  beforeEach(() => open());
  const headers = { "x-delivery": "d-1" };

  test("is answered 200 and not handled again, as it waits, once it is handled, and two at once", async () => {
    const twice = await Promise.all([
      a.send("plain", { body: "one", headers }),
      a.send("plain", { body: "one", headers }),
    ]);
    expect(twice.map(({ status }) => status)).toEqual([200, 200]);
    await a.settle();
    expect(await a.send("plain", { body: "one", headers })).toMatchObject({ status: 200 });
    // It is known by webhook: another service may count the same way.
    await a.send("answers", { body: '{"status":202}', headers });
    await a.settle();
    expect(await a.notes()).toEqual(["one", "answered", '{"status":202}']);
    a.later(DAY + MINUTE);
    await a.send("plain", { body: "one", headers });
    await a.settle();
    expect(await a.notes()).toHaveLength(4);
  });

  test("of one its code answers itself is answered 200 too, and one that failed is done again", async () => {
    const call = { body: '{"status":201,"body":"made"}', headers };
    expect(await a.send("answers", { ...call, path: "fail" })).toMatchObject({ status: 500, body: null });
    await mend();
    expect(await a.send("answers", { ...call, path: "fail" })).toMatchObject({ status: 201, body: "made" });
    expect(await a.send("answers", { ...call, path: "fail" })).toMatchObject({ status: 200, body: null });
    expect(await a.notes()).toEqual(["answered", "open", "answered", "fail"]);
  });

  test("is no repeat of a call nobody signed: whoever has the address can't have a signed one passed over", async () => {
    const headers = { "x-delivery": "7" };
    expect((await a.send("hashed", { method: "GET", path: "stranger", headers })).status).toBe(200);
    const secret = await a.secret("hashed");
    const signed = { body: "it", headers: { ...headers, "x-signature": `sha256=${sha256Of(secret, "it")}` } };
    expect((await a.send("hashed", signed)).status).toBe(200);
    await a.settle();
    expect((await a.notes()).sort()).toEqual(["it", "stranger"]);
    expect(await states()).toEqual(["handled", "handled"]);
  });

  test("is told 200 also when there is no room for more", async () => {
    await state("pause");
    const sent = { body: "one", headers: { "x-delivery": "7" } };
    expect((await a.send("plain", sent)).status).toBe(200);
    await a.f.db.update(schema.workspaceAppWebhookRoom).set({ calls: 10_000 });
    expect((await a.send("plain", sent)).status).toBe(200);
    expect((await a.send("plain", { body: "two" })).status).toBe(503);
  });
});

describe("an answer the app's code gives", () => {
  beforeEach(() => open());
  const answers = (answer: unknown) => a.send("answers", { body: JSON.stringify(answer) });

  test("goes out as nothing a browser runs", async () => {
    const page = "<script>alert(1)</script>";
    expect(await answers({ status: 200, body: page })).toEqual({
      status: 200,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex",
      },
      body: page,
    });
    expect(
      await answers({
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-7", "X-Their-Id": "7" },
        body: "{}",
      }),
    ).toMatchObject({
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-their-id": "7",
        "x-content-type-options": "nosniff",
      },
    });
    expect(await answers({ status: 204 })).toMatchObject({ status: 204, body: null });
  });

  test("that could act as ours, or isn't one, is a 500 that says nothing, and its owner reads why", async () => {
    const bad = [
      { status: 200, headers: { "content-type": "text/html" }, body: "<b>" },
      { status: 200, headers: { "content-type": "image/svg+xml" }, body: "<svg/>" },
      { status: 302, headers: { location: "https://example.com" } },
      { status: 101 },
      { status: 200, headers: { "set-cookie": "session=1" } },
      { status: 200, headers: { "content-security-policy": "default-src *" } },
      { status: 200, headers: { "access-control-allow-origin": "*" } },
      { status: 200, headers: { "clear-site-data": "*" } },
      { status: 200, headers: { "x-accel-redirect": "/etc/passwd" } },
      { status: 200, headers: { "x-one": "a\r\nset-cookie: b" } },
      { status: 200, headers: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`x-${i}`, "1"])) },
      { status: 200, headers: { "x-long": "a".repeat(8 * 1024) } },
      { status: 200, body: "a".repeat(64 * 1024 + 1) },
      { status: 200, body: { not: "text" } },
      {},
    ];
    for (const answer of bad)
      expect(await answers(answer)).toEqual({ ...(await answers({})), status: 500, body: null });
    await a.hooks.settled();
    const errors = (await a.rows("answers")).map(({ error }) => error?.message);
    expect(errors[0]).toContain("the content type text/html");
    expect(await states("answers")).not.toContain("answered");
  });
});

describe("a call whose handler fails", () => {
  beforeEach(() => open());
  const { notifications } = schema;
  const inbox = (kind: string) =>
    a.f.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.kind, kind), isNull(notifications.doneAt)));
  const fail = async (webhook = "plain") => {
    await a.send(webhook, { path: "fail", body: "it" });
    await a.settle();
  };
  /** Its four waits: 10 s, 1 min, 5 min and 15 min. */
  const WAITS = [10_000, MINUTE, 5 * MINUTE, 15 * MINUTE];
  const waitItOut = async () => {
    // And a little for the inboxes.
    for (const wait of [...WAITS, 3000]) {
      a.later(wait);
      await a.settle();
    }
  };

  test("is tried again after its waits, then Halts, and the owner is told", async () => {
    await fail();
    for (const [i, wait] of WAITS.entries()) {
      expect(await a.rows()).toMatchObject([{ state: "kept", attempts: i + 1, error: { appCode: "closed" } }]);
      a.later(wait - 1000);
      await a.settle();
      expect(await a.rows()).toMatchObject([{ attempts: i + 1 }]);
      a.later(1000);
      await a.settle();
    }
    expect(await a.rows()).toMatchObject([{ state: "halted", attempts: 5, why: "failed" }]);
    a.later(3000);
    await a.settle();
    expect(await inbox("workspace_app_halted")).toMatchObject([
      { userId: a.f.owner.id, waiting: true, latest: { webhook: "plain", reason: "failed", halted: 1 } },
    ]);
    // What it brought waits with it.
    expect(await a.room()).toMatchObject({ calls: 1, bodies: 1 });
  });

  test("nobody decided on in 30 days, it is dropped with its body, and the owner is told", async () => {
    await fail();
    await waitItOut();
    // One reminder first, after a day, as of a Durable execution.
    for (const wait of [DAY, 29 * DAY]) {
      expect(await states()).toEqual(["halted"]);
      a.later(wait);
      await a.executions.sweep();
      await a.hooks.sweep();
      a.later(3000);
      await a.settle();
    }
    expect(await states()).toEqual(["discarded"]);
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
    expect(await inbox("workspace_app_halted")).toEqual([]);
    const [over] = await a.f.db.select().from(notifications).where(eq(notifications.kind, "workspace_app_halted_over"));
    expect(over).toMatchObject({ userId: a.f.owner.id, latest: { webhook: "plain", halted: 1 } });
  });

  test("Halted ones are decided on by what they failed with, or all at once", async () => {
    const ask = { ...a.asking, webhook: "plain" };
    await fail();
    await fail();
    await waitItOut();
    const page = await appWebhookPage(a.f.db, ask);
    expect(page.halted).toMatchObject({
      count: 2,
      groups: [{ why: "failed", count: 2, failure: { cause: "refused", error: { appCode: "closed" } } }],
    });
    expect(await inbox("workspace_app_halted")).toHaveLength(1);
    const what = page.halted.groups[0]?.what as string;
    expect(await decideCalls(a.deps, ask, { act: "retry", what: "another" })).toEqual({ count: 0 });
    await mend();
    expect(await decideCalls(a.deps, ask, { act: "retry", what })).toEqual({ count: 2 });
    a.later(3000);
    await a.settle();
    expect(await states()).toEqual(["handled", "handled"]);
    expect(await inbox("workspace_app_halted")).toEqual([]);
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
  });

  test("needs a person in the Activity tab, and outside the audience nobody reads what the app's code said", async () => {
    for (let i = 0; i < 5; i++) await fail();
    await waitItOut();
    const activity = async (userId: string) => appActivity({ db: a.f.db }, { ...a.asking, userId });
    const read = async (userId: string) => {
      const ask = { ...a.asking, userId, webhook: "plain" };
      const [page, { calls }] = [await appWebhookPage(a.f.db, ask), await appWebhookCalls(a.f.db, ask)];
      return { readsAll: page.readsAll, failures: [...page.halted.groups, ...calls].map(({ failure }) => failure) };
    };
    const { needs, webhooks } = await activity(a.f.owner.id);
    expect(needs).toMatchObject({
      count: 1,
      rows: [{ kind: "webhook", webhook: "plain", halted: 5, pausedAt: expect.any(Date) }],
    });
    expect(webhooks.filter(({ lastCallAt }) => lastCallAt).map(({ webhook }) => webhook)).toEqual(["plain"]);
    const manager = await addMember(a.f.db, a.f.org.id, "admin");
    expect((await activity(manager.id)).needs).toEqual(needs);
    expect(await read(a.f.owner.id)).toMatchObject({
      readsAll: true,
      failures: [{ error: { appCode: "closed" } }, {}, {}, {}, {}, {}],
    });
    expect(await read(manager.id)).toEqual({
      readsAll: false,
      failures: Array(6).fill({ cause: "refused", error: null }),
    });
  });

  test("discarded, it is never handled, and its body is gone", async () => {
    await fail();
    await waitItOut();
    expect(await decideCalls(a.deps, { ...a.asking, webhook: "plain" }, { act: "discard" })).toEqual({ count: 1 });
    await mend();
    await a.settle();
    expect(await states()).toEqual(["discarded"]);
    expect(await a.notes()).toEqual(["open"]);
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
  });

  test("five in a row pause that webhook alone, and it says so. What comes meanwhile is kept, and handled once it goes on", async () => {
    for (let i = 0; i < 5; i++) await fail();
    // Those of another are its own.
    await fail("other");
    await waitItOut();
    const page = () => appWebhookPage(a.f.db, { ...a.asking, webhook: "plain" });
    expect(await page()).toMatchObject({
      pausedAt: expect.any(Date),
      halted: { count: 5 },
      standing: { state: "live" },
    });
    expect(await inbox("workspace_app_paused")).toMatchObject([
      { userId: a.f.owner.id, waiting: true, latest: { webhook: "plain", reason: "webhook" } },
    ]);
    expect((await a.send("plain", { body: "meanwhile" })).status).toBe(200);
    await a.send("other", { body: "goes on" });
    await a.settle();
    expect(await a.notes()).toEqual(["goes on"]);
    expect(await page()).toMatchObject({ waiting: 1 });

    await resumeWebhook(a.deps, { ...a.asking, webhook: "plain" });
    await a.settle();
    expect(await a.notes()).toEqual(["goes on", "meanwhile"]);
    expect(await inbox("workspace_app_paused")).toEqual([]);
    // Its count starts over.
    await fail();
    await waitItOut();
    expect(await page()).toMatchObject({ pausedAt: null, halted: { count: 6 } });
  });

  test("one that is handled among them starts the count again", async () => {
    for (let i = 0; i < 4; i++) await fail();
    await waitItOut();
    await a.send("plain", { body: "fine" });
    await a.settle();
    for (let i = 0; i < 4; i++) await fail();
    await waitItOut();
    expect(await appWebhookPage(a.f.db, { ...a.asking, webhook: "plain" })).toMatchObject({
      pausedAt: null,
      halted: { count: 8 },
    });
  });

  test("whose executions all Halted counts as failed, once they came to rest", async () => {
    for (let i = 0; i < 5; i++) await a.send("plain", { path: "start" });
    await a.settle();
    expect(await states()).toEqual(Array(5).fill("handled"));
    const page = () => appWebhookPage(a.f.db, { ...a.asking, webhook: "plain" });
    expect(await page()).toMatchObject({ pausedAt: null });
    await a.hooks.sweep();
    expect(await page()).toMatchObject({ pausedAt: expect.any(Date), halted: { count: 0 } });
  });

  test("whose executions were cut by an archive and a restore doesn't count", async () => {
    for (let i = 0; i < 5; i++) await a.send("plain", { path: "sleep" });
    await a.settle();
    await changeAppState(a.deps as never, a.asking, "archive");
    await changeAppState(a.deps as never, a.asking, "restore");
    await a.hooks.sweep();
    expect(await appWebhookPage(a.f.db, { ...a.asking, webhook: "plain" })).toMatchObject({ pausedAt: null });
  });
});

describe("while the app is stopped", () => {
  test("calls are kept, handled oldest first once it goes on, and one that comes then doesn't wait behind them", async () => {
    await open();
    await state("pause");
    for (let i = 0; i < 25; i++) expect((await a.send("plain", { body: `kept ${i}` })).status).toBe(200);
    expect(await a.send("answers", { body: '{"status":200}' })).toMatchObject({
      status: 503,
      headers: { "retry-after": "60" },
    });
    await a.settle();
    expect(await a.notes()).toEqual([]);
    expect(await a.room()).toMatchObject({ calls: 25, bodies: 25 });

    await state("resume");
    await a.hooks.goOn(a.app);
    await a.send("plain", { body: "live" });
    await a.hooks.settled();
    // Ten of them have a place, the oldest, and the live one has its own.
    const placed = (await a.rows()).filter((row) => row.queuedAt).map((row) => row.live);
    expect(placed).toEqual([...Array(10).fill(false), true]);
    await a.settle();
    const notes = await a.notes();
    expect(notes).toHaveLength(26);
    expect(notes.indexOf("live")).toBeLessThan(11);
    expect(new Set(notes.slice(0, 11))).toEqual(
      new Set(["live", ...Array.from({ length: 10 }, (_, i) => `kept ${i}`)]),
    );
    expect(await a.room()).toEqual({ calls: 0, bytes: 0, bodies: 0 });
  });

  test("one that arrived as the app ran stays ahead of those, whatever else changes of the app", async () => {
    await open();
    for (let i = 0; i < 15; i++) await a.send("plain", { body: `live ${i}` });
    await a.hooks.settled();
    await a.hooks.goOn(a.app);
    expect((await a.rows()).map((row) => row.live)).toEqual(Array(15).fill(true));
    // Stopped, those that wait still do so among what is kept.
    await state("pause");
    await a.hooks.goOn(a.app);
    expect((await a.rows()).filter((row) => !row.queuedAt).map((row) => row.live)).toEqual(Array(5).fill(false));
  });

  test("past what is kept of an app the service is told to come back, and nothing of the call is", async () => {
    await open();
    await state("pause");
    await a.send("plain", { body: "one" });
    const { workspaceAppWebhookRoom: room } = schema;
    await a.f.db.update(room).set({ calls: 9_999 });
    expect((await a.send("plain", { body: "two" })).status).toBe(200);
    expect(await a.send("plain", { body: "three" })).toMatchObject({ status: 503, headers: { "retry-after": "60" } });
    await a.f.db.update(room).set({ calls: 2, bytes: 256 * 1024 * 1024 - 100 });
    expect((await a.send("plain", { body: "a".repeat(200) })).status).toBe(503);
    await a.hooks.settled();
    expect(await a.rows()).toMatchObject([
      { state: "kept" },
      { state: "kept" },
      { state: "refused", why: "full", times: 2 },
    ]);
    expect(await a.room()).toMatchObject({ bodies: 2 });
  });

  test("a workspace on hold keeps its calls for when the hold lifts, and a suspended one answers nobody", async () => {
    await open();
    const stands = (to: "active" | "hold" | "suspended") =>
      setOrgStanding({ db: a.f.db, pubsub: a.f.pubsub }, a.f.org.id, { state: to, reason: null, notice: "silent" });
    await stands("hold");
    expect((await a.send("plain", { body: "held" })).status).toBe(200);
    await a.settle();
    expect(await a.notes().catch(() => "no tools now")).not.toEqual(["held"]);
    const address = await a.addressed("plain");
    await stands("suspended");
    expect((await a.at(address, { body: "turned away" })).status).toBe(404);
    await stands("active");
    a.later(MINUTE);
    await a.settle();
    expect(await a.notes()).toEqual(["held"]);
    expect(await states()).toEqual(["handled"]);
  });

  test("Archived and then restored, what was kept waits for a person", async () => {
    await open();
    await state("pause");
    await a.send("plain", { body: "one" });
    await state("archive");
    await state("restore");
    await a.settle();
    expect(await a.rows()).toMatchObject([{ state: "halted", why: "restored" }]);
    expect(await a.notes()).toEqual([]);
  });

  test("as the App sandbox is away, what comes is kept and nothing is counted against it", async () => {
    let status: AppSandboxStatus["state"] = "on";
    const away = {
      ...sandbox,
      status: async () => ({ ...(await sandbox.status()), state: status }) as AppSandboxStatus,
    };
    const call: typeof sandbox.call = async (asked) =>
      status === "on" ? sandbox.call(asked) : { ok: false, error: { code: "unreachable", retryable: true }, logs: [] };
    await open({ deps: { appSandbox: { ...away, call } } });
    status = "unreachable";
    await a.send("plain", { body: "one" });
    await a.settle();
    await a.send("plain", { body: "two" });
    await a.settle();
    expect(await a.rows()).toMatchObject([
      { state: "kept", attempts: 0 },
      { state: "kept", attempts: 0 },
    ]);
    status = "on";
    a.later(MINUTE);
    await a.settle();
    expect((await a.notes()).sort()).toEqual(["one", "two"]);
  });
});

describe("its address", () => {
  beforeEach(() => open());

  test("is the same for whatever Version is live, and a new one stops the one before at once", async () => {
    const before = await a.addressed("plain");
    const again = await a.submit({ "index.ts": `${HOOKS}// Another\n`, ...(await tables()) }, 1);
    expect(again).toMatchObject({ ok: true, live: true });
    expect(await a.addressed("plain")).toBe(before);
    expect(await a.addressed("other")).not.toBe(before);
    const { address } = await newWebhookAddress(a.deps, { ...a.asking, webhook: "plain" });
    const after = new URL(address).pathname;
    expect((await a.at(before, { body: "one" })).status).toBe(404);
    expect((await a.at(after, { body: "one" })).status).toBe(200);
  });

  test("a call for a webhook the live Version has no more waits for a person, and its address answers nobody", async () => {
    await state("pause");
    await a.send("other", { body: "one" });
    await state("resume");
    const without = HOOKS.replace(/other: webhook.*\n/, "");
    expect(await a.submit({ "index.ts": without, ...(await tables()) }, 1)).toMatchObject({ ok: true, live: true });
    expect((await a.send("other", { body: "two" })).status).toBe(404);
    await a.settle();
    expect(await a.rows()).toMatchObject([{ state: "halted", why: "not_declared" }]);
    await expect(decideCalls(a.deps, { ...a.asking, webhook: "other" }, { act: "retry" })).rejects.toMatchObject({
      code: "workspace_app.webhook_not_live",
    });
  });

  test("one more method, or no signature any more, is approved before it is", async () => {
    const more = HOOKS.replace(
      'methods: ["POST"], signature: none(), handle',
      'methods: ["POST", "DELETE"], signature: none(), handle',
    );
    expect(await a.submit({ "index.ts": more, ...(await tables()) }, 1)).toMatchObject({ ok: true, live: false });
    expect((await a.send("other", { method: "DELETE" })).status).toBe(405);
  });

  test("whoever makes one live reads which addresses answer from then on, and which do already", async () => {
    const more = HOOKS.replace(
      "    plain:",
      '    late: webhook({ methods: ["PUT", "GET"], signature: none(), handle: work }), plain:',
    );
    await a.submit({ "index.ts": more, ...(await tables()) }, 1);
    const page = (number: number) => appVersionPage(a.deps as never, a.asking, number);
    expect((await page(2)).opens).toEqual([{ webhook: "late", methods: ["GET", "PUT"], unsigned: true }]);
    expect((await page(1)).opens).toEqual([]);
  });
});
const tables = async () => (await import("./executions-app")).TABLES;

describe("a handler", () => {
  const SELF = declares(
    `{ self: webhook({ methods: ["POST"], signature: none(), handle: async (ctx: Any, { path }: Any) => {
      if (path === "address") return note(ctx, await ctx.webhooks.self.url("a client/of ours"));
      const { token } = await ctx.accounts.shop.get();
      throw new AppError("refused", "The shop refused " + token);
    } }) }`,
    `accounts: { shop: account({ scope: "app", hosts: ["shop.example.com"],
      auth: secrets({ token: secret({ label: "Token", readable: true }) }) }) }`,
  );

  test("reads the address it is called at, to give it to a service itself", async () => {
    a = await webhooksApp(sandbox, SELF);
    await a.send("self", { path: "address" });
    await a.settle();
    const [url = ""] = await a.notes();
    expect(new URL(url).pathname).toBe(`${await a.addressed("self")}/a%20client/of%20ours`);
    // And what it says is where it is called.
    expect((await a.at(await a.addressed("self"), { path: "a client/of ours" })).status).toBe(200);
  });

  test("that fails with a secret of an account in its words leaves none of it behind", async () => {
    a = await webhooksApp(sandbox, SELF);
    const fields = { token: { value: "made-up-shop-token-1234" } };
    await connectAppAccount(a.deps as never, a.asking, "shop", { over: null, unchecked: true, fields });
    await a.send("self", { path: "shop" });
    await a.settle();
    const [row] = await a.rows();
    expect(row).toMatchObject({ state: "kept", attempts: 1, error: { appCode: "refused" } });
    expect(JSON.stringify(row)).toContain("The shop refused");
    expect(JSON.stringify(row)).not.toContain("made-up-shop-token");
  });

  test("isn't run for a call that was still coming in as its webhook was taken back, or its app's workspace suspended", async () => {
    await open();
    const coming = async (webhook: string, meanwhile: () => Promise<unknown>) => {
      const address = await a.addressed(webhook);
      const more = Promise.withResolvers<void>();
      const began = Promise.withResolvers<void>();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          began.resolve();
          await more.promise;
          controller.enqueue(new TextEncoder().encode('{"status":200}'));
          controller.close();
        },
      });
      const answer = a.at(address, { body });
      await began.promise;
      await meanwhile();
      more.resolve();
      return (await answer).status;
    };
    const taken = () => changeAppAccess(a.deps as never, a.asking, { changes: [], webhooksOut: ["answers"] });
    expect(await coming("answers", taken)).toBe(404);
    const suspend = () =>
      setOrgStanding({ db: a.f.db, pubsub: a.f.pubsub }, a.f.org.id, {
        ...{ state: "suspended", reason: null, notice: "silent" },
      });
    expect(await coming("plain", suspend)).toBe(404);
    await a.settle();
    expect(await a.rows()).toEqual([]);
  });

  test("that answers is cut off once its webhook is taken back", async () => {
    a = await webhooksApp(
      sandbox,
      declares(`{ slow: webhook({ methods: ["POST"], signature: none(), handle: work, respond: { POST: async (ctx: Any) => {
        await note(ctx, "began");
        await new Promise((done) => setTimeout(done, 4000));
        return { status: 200, body: "too late" };
      } } }) }`),
    );
    const answer = a.send("slow");
    while ((await a.notes()).length === 0) await Bun.sleep(20);
    await changeAppAccess(a.deps as never, a.asking, { changes: [], webhooksOut: ["slow"] });
    expect(await answer).toMatchObject({ status: 404, body: null });
    await a.hooks.settled();
    expect(await states()).toEqual(["unanswered"]);
  });

  test("whose execution fails with the address in its words leaves none of it behind", async () => {
    a = await webhooksApp(
      sandbox,
      declares(
        `{ self: webhook({ methods: ["POST"], signature: none(), handle: (ctx: Any) => of(ctx, "tells").start({}) }) }`,
        "",
        `{ tells: durable({ input: any }, (step) => step.do("tells", { retries: { limit: 0 } }, async (ctx: Any) => {
          throw new AppError("refused", "Not registered: " + (await ctx.webhooks.self.url()));
        })) }`,
      ),
    );
    await a.send("self");
    await a.settle();
    const token = (await a.addressed("self")).split("/").at(-1) as string;
    const kept = JSON.stringify([
      await a.f.db.select().from(schema.workspaceAppExecutions),
      await a.f.db.select().from(schema.workspaceAppExecutionSteps),
    ]);
    expect(kept).toContain("Not registered");
    expect(kept).not.toContain(token);
  });

  test("whose server ended as it ran is started again, and its call is not lost", async () => {
    await open();
    await a.send("plain", { body: "one" });
    await a.hooks.settled();
    // As a server that ended leaves it: the call taken, and its job gone.
    await a.f.db.update(schema.workspaceAppWebhookCalls).set({ claim: crypto.randomUUID() });
    await a.f.db.delete(schema.outbox);
    a.later(2 * MINUTE);
    await a.hooks.sweep();
    await a.settle();
    expect(await a.notes()).toEqual(["one"]);
    expect(await states()).toEqual(["handled"]);
  });
});

test("nothing of a call's path, query, headers or body, nor an address, is in the record or in what is logged", async () => {
  const logged: unknown[] = [];
  await open({ deps: { log: { warn: (...said: unknown[]) => void logged.push(said) } } });
  const address = await a.addressed("answers");
  const secrets = { path: "p-secret", query: "q=q-secret", headers: { "x-any": "h-secret" }, body: '"b-secret"' };
  await a.send("answers", secrets);
  await a.send("hashed", secrets);
  await a.send("plain", { ...secrets, method: "DELETE" });
  await a.send("plain", secrets);
  await a.settle();
  const all = JSON.stringify([
    logged,
    await a.rows(),
    await appWebhookCalls(a.f.db, { ...a.asking, webhook: "plain" }),
  ]);
  expect(all).not.toMatch(/[pqhb]-secret/);
  expect(all).not.toContain(address.split("/").at(-1) as string);
  expect(await a.f.db.$count(schema.workspaceAppWebhookBodies)).toBe(0);
});

test("where the database can't keep a call the service comes again, and the log says nothing of what it brought", async () => {
  const logged: unknown[] = [];
  await open({ deps: { log: { warn: (...said: unknown[]) => void logged.push(...said) } } });
  await a.f.db.execute(sql`alter table workspace_app_webhook_bodies rename to gone`);
  const sent = { path: "p-secret", query: "q=q-secret", headers: { "x-any": "h-secret" }, body: "b-secret" };
  expect(await a.send("plain", sent)).toMatchObject({ status: 503, headers: { "retry-after": "60" } });
  await a.f.db.execute(sql`alter table gone rename to workspace_app_webhook_bodies`);
  expect(logged.length).toBeGreaterThan(0);
  expect(JSON.stringify(logged)).not.toMatch(/[pqhb]-secret/);
  expect(await a.rows()).toEqual([]);
});
