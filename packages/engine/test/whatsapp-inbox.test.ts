/**
 * The WhatsApp inbox of `docs/examples/whatsapp-inbox`, whole and as a person would take it, against a stand-in for Meta:
 * what the team reads as Meta repeats itself, comes in another order, or never answers.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { Glob } from "bun";
import { connectAppAccount, createAppSchedules, drainOutbox, FIRING_JOB } from "../src/index";
import { executionsSandbox } from "./executions-app";
import { type WebhooksApp, webhooksApp } from "./webhooks-app";
import { FIELDS, standInForMeta, VERIFY_TOKEN } from "./whatsapp-meta";

const HERE = new URL("../../../docs/examples/whatsapp-inbox/", import.meta.url).pathname;
const SOURCE: Record<string, string> = {};
for (const path of new Glob("**/*").scanSync(HERE)) SOURCE[path] = await Bun.file(HERE + path).text();
// Nobody waits 20 seconds for a stand-in that never answers.
SOURCE["lib/limits.ts"] = (SOURCE["lib/limits.ts"] as string).replace("META_MS = 20_000", "META_MS = 300");

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: WebhooksApp;
let meta: ReturnType<typeof standInForMeta>;
beforeEach(async () => {
  meta = standInForMeta();
  a = await webhooksApp(sandbox, SOURCE, { outside: meta.outside });
  await connectAppAccount(a.deps as never, a.asking, "meta", { over: null, fields: FIELDS });
});
afterEach(async () => {
  await a.close();
  meta.close();
});

/** Meta calls the webhook, and the app does what there is to do of it. */
const hears = async (...parts: object[]) => {
  expect(await a.send("whatsapp", meta.call(...parts))).toMatchObject({ status: 200 });
  await a.settle();
};
const list = (input: object = {}) => a.call("inbox.list", input);
/** The conversation somebody opens first, as they read it. */
const read = async (at = 0) => a.call("inbox.read", { conversation: (await list()).conversations[at].id });
/** The app's own word for why it won't. */
const refusal = (tool: string, input: object) => a.call(tool, input).catch(({ failure }) => failure.appCode);
const answer = async (text: string) => {
  const { conversation, messages } = await read();
  const made = await a.call("inbox.answer", { conversation: conversation.id, text, seen: messages.at(-1).id });
  await a.settle();
  return made;
};

describe("the inbox", () => {
  test("a person writes, the team answers, and each reads how the answer stands", async () => {
    await hears(meta.message("Is my order on its way?"));
    expect(await list()).toMatchObject({
      waiting: 1,
      conversations: [{ name: "Ada Example", number: "15550100001", waiting: true, last: "Is my order on its way?" }],
    });
    await answer("It leaves today.");
    expect(meta.taken).toMatchObject([{ to: "15550100001", text: "It leaves today." }]);
    const said = async () => (await read()).messages.at(-1);
    expect(await said()).toMatchObject({ text: "It leaves today.", state: "sent", by: a.f.owner.name });
    expect(await list()).toMatchObject({ waiting: 0 });
    for (const status of ["delivered", "read"] as const) {
      await hears(meta.status(meta.taken[0] as never, status));
      expect(await said()).toMatchObject({ state: status });
    }
  });
});

const texts = async (at?: number) => (await read(at)).messages.map(({ text }: { text: string }) => text);
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
const bruno = { name: "Bruno Example", number: "15550100002" };

describe("what Meta's calls may do", () => {
  test("the same call twice is one message, and doesn't bring back a conversation somebody finished", async () => {
    const said = meta.message("Hello?");
    await hears(said);
    const { conversation, messages } = await read();
    await a.call("inbox.done", { conversation: conversation.id, seen: messages[0].id });
    await hears(said);
    expect(await texts()).toEqual(["Hello?"]);
    expect(await list()).toMatchObject({ waiting: 0 });
  });

  test("messages out of order stand in the order they were written, and one that came late waits and says so", async () => {
    await hears(meta.message("And the invoice?", { at: ago(10) }));
    await answer("Which order is it?");
    await hears(meta.message("Hi, about order 42", { at: ago(12) }));
    const { messages } = await read();
    expect(messages).toMatchObject([
      { text: "Hi, about order 42", late: expect.any(String) },
      { text: "And the invoice?" },
      { text: "Which order is it?" },
    ]);
    // Nobody had it on screen as they answered.
    expect(await list()).toMatchObject({ waiting: 1, conversations: [{ waiting: true, last: "Which order is it?" }] });
  });

  test("two at once from one person are two messages of one conversation, whichever call comes first", async () => {
    const both = [meta.message("One"), meta.message("Two")];
    await Promise.all(both.map((one) => a.send("whatsapp", meta.call(one))));
    await a.settle();
    await hears(meta.message("Three"), meta.message("Hi", { from: bruno }));
    const { conversations } = await list();
    expect(conversations.map(({ name }: { name: string }) => name).sort()).toEqual(["Ada Example", "Bruno Example"]);
    const [ada] = (await list({ search: "ada" })).conversations;
    const { messages } = await a.call("inbox.read", { conversation: ada.id });
    expect(messages.map(({ text }: { text: string }) => text).sort()).toEqual(["One", "Three", "Two"]);
  });

  test("a word on an answer that comes before Meta's own answer is kept, and an earlier one never undoes it", async () => {
    await hears(meta.message("Hi"));
    meta.next.push("takes it and says nothing");
    await answer("Hello Ada");
    const [taken] = meta.taken;
    const state = async () => (await read()).messages.at(-1).state;
    expect(await state()).toBe("sending");
    for (const [status, shown] of [
      ["read", "read"],
      ["sent", "read"],
      ["delivered", "read"],
    ] as const) {
      await hears(meta.status(taken as never, status));
      expect(await state()).toBe(shown);
    }
  });

  test("a call the app fails on is tried again, and what was good in it is there once", async () => {
    const odd = { contacts: [], messages: [{ id: "wamid.odd", type: "text" }] };
    await hears(meta.message("I can be read"), odd);
    expect(await texts()).toEqual(["I can be read"]);
    expect((await a.rows("whatsapp")).at(-1)).toMatchObject({ state: "kept", attempts: 1 });
    for (let i = 0; i < 6; i++) {
      a.later(30 * MINUTE);
      await a.settle();
    }
    // After its last try it stays with the webhook, for whoever looks after the app.
    expect((await a.rows("whatsapp")).at(-1)).toMatchObject({
      state: "halted",
      error: { appCode: "not_understood" },
    });
    expect(await texts()).toEqual(["I can be read"]);
  });

  test("a call that failed for the platform's fault goes through on the next try", async () => {
    const run = a.databases.run;
    let isDown = true;
    a.deps.appDatabases = {
      ...a.databases,
      run: (...asked) => (isDown ? Promise.reject(new Error("down")) : run(...asked)),
    } as never;
    await a.send("whatsapp", meta.call(meta.message("Are you there?")));
    await a.settle();
    isDown = false;
    expect(await list()).toMatchObject({ conversations: [] });
    a.later(5 * MINUTE);
    await a.settle();
    expect(await texts()).toEqual(["Are you there?"]);
  });
});

describe("an answer", () => {
  const last = async () => (await read()).messages.at(-1);
  /** What stands in people's inbox of it. */
  const told = async () => {
    // Its jobs are due by the database's own clock, which the test's stands behind.
    a.later(MINUTE);
    await a.settle();
    return (await a.f.db.select().from(schema.notifications)).map(({ userId, latest }) => ({
      userId,
      title: latest.title,
    }));
  };
  beforeEach(() => hears(meta.message("Hi")));

  test("Meta took and never confirmed is sent once, and Meta's later word settles it", async () => {
    meta.next.push("takes it and says nothing");
    await answer("Hello Ada");
    // A minute for Meta's word, which doesn't come.
    a.later(2 * MINUTE);
    await a.settle();
    expect(await last()).toMatchObject({ state: "unsure", sentAgain: false });
    expect(await list()).toMatchObject({ waiting: 1 });
    expect(meta.taken).toHaveLength(1);
    await hears(meta.status(meta.taken[0] as never, "delivered"));
    expect(await last()).toMatchObject({ state: "delivered" });
    const { id } = await last();
    expect(await refusal("inbox.again", { message: id, seen: id })).toBe("not_to_send_again");
  });

  test("whose Step is cut off after Meta took it is not sent a second time", async () => {
    // The server ends before anything of the call was written down, and does the Step again.
    const { run } = a.databases;
    a.executions.deps.appDatabases = {
      ...a.databases,
      run: (...asked) => {
        if (meta.taken.length === 1) {
          a.executions.deps.appDatabases = a.databases;
          return Promise.reject(new Error("the server ended"));
        }
        return run(...asked);
      },
    };
    await answer("Hello Ada");
    a.later(MINUTE);
    await a.settle();
    a.later(2 * MINUTE);
    await a.settle();
    expect(meta.taken).toHaveLength(1);
    expect(await last()).toMatchObject({ state: "unsure" });
  });

  test("Meta refuses says why, tells whoever wrote it, and can be sent again once", async () => {
    meta.next.push({ status: 400, code: 131026, details: "Message undeliverable" });
    await answer("Hello Ada");
    expect(await last()).toMatchObject({ state: "failed", problem: "Message undeliverable (error 131026)" });
    expect(await list()).toMatchObject({ waiting: 1 });
    expect(await told()).toEqual([{ userId: a.f.owner.id, title: "Your answer to Ada Example was not sent" }]);
    const { id } = await last();
    const twice = await Promise.allSettled([1, 2].map(() => a.call("inbox.again", { message: id, seen: id })));
    expect(twice.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    await a.settle();
    expect(await last()).toMatchObject({ text: "Hello Ada", state: "sent" });
    expect(meta.taken).toHaveLength(1);
  });

  test("that failed at the person's phone after Meta took it waits again", async () => {
    await answer("Hello Ada");
    await hears(meta.status(meta.taken[0] as never, "failed", { code: 131026, details: "Message undeliverable" }));
    expect(await last()).toMatchObject({ state: "failed", problem: "Message undeliverable (error 131026)" });
    expect(await list()).toMatchObject({ waiting: 1 });
    expect(await told()).toHaveLength(1);
  });

  test("goes out later, and after the one before it, while Meta takes no more", async () => {
    meta.next.push({ status: 429, code: 130429 });
    await answer("First");
    await answer("Second");
    expect(await last()).toMatchObject({ state: "sending" });
    expect(meta.taken).toEqual([]);
    a.later(MINUTE);
    await a.settle();
    expect(meta.taken.map(({ text }) => text)).toEqual(["First", "Second"]);
  });

  test("is given up after a quarter of an hour of a Meta that takes nothing, and says so", async () => {
    meta.next.push(...Array.from({ length: 9 }, () => ({ status: 429, code: 130429 })));
    await answer("Hello Ada");
    expect(await last()).toMatchObject({ state: "sending", problem: "WhatsApp takes no more messages for a moment" });
    for (let i = 0; i < 5; i++) {
      a.later(9 * MINUTE);
      await a.settle();
    }
    expect(await last()).toMatchObject({ state: "failed" });
    expect(meta.asked.filter((one) => one.endsWith("/messages"))).toHaveLength(6);
  });

  test("written down as the server stopped is set off by the next look at them", async () => {
    const { db } = a.executions.deps;
    Object.assign(a.executions.deps, { db: null });
    const { conversation, messages } = await read();
    await a.call("inbox.answer", { conversation: conversation.id, text: "Hello Ada", seen: messages[0].id });
    Object.assign(a.executions.deps, { db });
    await a.settle();
    expect(meta.taken).toEqual([]);
    // The app's database has the real clock.
    const its = await a.f.pglite?.query<{ of: string }>(
      "select nspname as of from pg_namespace where nspname ~ '^app_'",
    );
    await a.f.pglite?.exec(`update ${its?.rows[0]?.of}.messages set came_at = came_at - interval '2 minutes'`);
    const schedules = createAppSchedules({
      ...a.deps,
      appSandbox: sandbox,
      appDatabases: a.databases,
      now: a.now,
    } as never);
    a.later(6 * MINUTE);
    await schedules.tick();
    await drainOutbox(a.f.db, { [FIRING_JOB]: schedules.run }, { now: a.now() });
    await a.settle();
    expect(meta.taken).toMatchObject([{ text: "Hello Ada" }]);
  });

  test("with a token that is over asks for the account to be connected again", async () => {
    meta.next.push({ status: 401, code: 190 });
    await answer("Hello Ada");
    expect(await last()).toMatchObject({ state: "failed", problem: "The WhatsApp number needs reconnecting" });
    expect(await a.call("setup.state")).toMatchObject({ account: "broken" });
  });

  test("is refused once the person last wrote more than 24 hours ago", async () => {
    await hears(meta.message("Yesterday", { from: bruno, at: ago(25 * 60) }));
    const [, old] = (await list()).conversations;
    const { conversation, messages } = await read(1);
    expect(Date.parse(conversation.until)).toBeLessThan(Date.now());
    const said = { conversation: old.id, text: "Too late", seen: messages.at(-1).id };
    expect(await refusal("inbox.answer", said)).toBe("window_closed");
    expect(meta.taken).toEqual([]);
  });

  test("leaves the conversation waiting where the person wrote again meanwhile", async () => {
    const { conversation, messages } = await read();
    await hears(meta.message("Are you there?"));
    await a.call("inbox.answer", { conversation: conversation.id, text: "Hello", seen: messages.at(-1).id });
    expect(await list()).toMatchObject({ waiting: 1 });
  });
});

describe("setting the number up", () => {
  const check = (query: Record<string, string>) =>
    a.send("whatsapp", { method: "GET", query: new URLSearchParams(query).toString() });

  test("Meta's check of the address is answered with its challenge, and a stranger's is not", async () => {
    const asked = { "hub.mode": "subscribe", "hub.challenge": "1158201444", "hub.verify_token": VERIFY_TOKEN };
    expect(await check(asked)).toMatchObject({ status: 200, body: "1158201444" });
    expect(await check({ ...asked, "hub.verify_token": "a guess" })).toMatchObject({ status: 403 });
  });

  test("a call signed with another secret is turned away, and nothing of it is kept", async () => {
    const forged = meta.signed(JSON.parse(meta.call(meta.message("Hi")).body), "another secret");
    expect(await a.send("whatsapp", forged)).toMatchObject({ status: 401 });
    await a.settle();
    expect(await list()).toMatchObject({ conversations: [] });
  });

  test("turning it on registers the number once, and a Watch reads it from then on", async () => {
    expect(await a.call("setup.state")).toEqual({
      ...{ account: "connected", number: null, name: null },
      on: false,
      heard: false,
    });
    for (let i = 0; i < 2; i++) await a.call("setup.turnOn");
    expect(meta.asked.filter((one) => one.endsWith("/register"))).toHaveLength(1);
    expect(meta.number).toMatchObject({ status: "CONNECTED", subscribed: true, pin: FIELDS.pin.value });
    await hears(meta.message("Hello"));
    expect(await a.call("setup.state")).toMatchObject({ number: "+1 555-010-0000", on: true, heard: true });
  });

  test("what is of another number, or of a group, stays out", async () => {
    const other = { field: "messages", value: meta.value(meta.message("For somebody else"), "123456123") };
    await a.send(
      "whatsapp",
      meta.signed({ entry: [{ id: "1", changes: [other, { field: "account_update", value: {} }] }] }),
    );
    await hears(meta.message("In a group", { group_id: "a-group" }));
    expect(await list()).toMatchObject({ conversations: [] });
    expect((await a.rows("whatsapp")).map(({ state }) => state)).toEqual(["handled", "handled"]);
  });

  test("a message this inbox can't show says what it was, with the words that came with it", async () => {
    await hears(
      meta.message("", { type: "image", text: undefined, image: { id: "1", caption: "It came broken" } }),
      meta.message("", { type: "a_new_kind", text: undefined }),
    );
    expect(await texts()).toEqual([
      "[Sent a picture that this inbox can't show]\nIt came broken",
      "[Sent something that this inbox can't show]",
    ]);
    expect(await list()).toMatchObject({ waiting: 1 });
  });
});
