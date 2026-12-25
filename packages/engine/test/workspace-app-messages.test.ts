/**
 * What is answered under a Workspace app's own posts, as its code is told of it (ADR 0406 §6, §7), end to end on the fakes: a
 * message is written as the chat writes it, and an app's real handler takes it.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, isNull, schema, sql } from "@agenteschat/db";
import {
  appActivity,
  changeAppAccess,
  changeAppState,
  deleteMessage,
  editMessage,
  markThreadConfidential,
  postPersonMessage,
  restoreMessage,
} from "../src/index";
import { executionsApp, executionsSandbox, MINUTE } from "./executions-app";
import { channel, message } from "./places-app";
import { type HearingApp, hearing, hearingApp } from "./posts-app";

const { messages, notifications, workspaceAppHearing } = schema;
const DAY = 24 * 60 * MINUTE;
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

let p: HearingApp;
beforeEach(async () => {
  p = await hearingApp(sandbox);
});
afterEach(() => p.a.close());

const post = async (text = "14 invoices are ready"): Promise<string> =>
  (await p.act(`return ctx.needs.results.post({ text: ${JSON.stringify(text)} })`)).id;
const texts = async () => (await p.told()).map(({ text }) => text);
const change = (id: string, set: Partial<typeof messages.$inferInsert>) =>
  p.f.db.update(messages).set(set).where(eq(messages.id, id));
/** The open rows of the inboxes of a kind, as each says it. */
const inbox = async (kind: "workspace_app_halted" | "workspace_app_paused") =>
  (
    await p.f.db
      .select({ latest: notifications.latest, waiting: notifications.waiting })
      .from(notifications)
      .where(and(eq(notifications.kind, kind), isNull(notifications.doneAt)))
  ).map(({ latest, waiting }) => ({ ...(latest as object), waiting }));

test("a person's answer under its post is told once, with who said it, and what is said elsewhere never is", async () => {
  const { f } = p;
  const id = await post();
  await postPersonMessage(f, f.owner.id, f.org.id, p.results, { body: "In the channel, under no post" });
  const said = await postPersonMessage(f, f.owner.id, f.org.id, p.results, {
    body: "The third is wrong",
    threadId: id,
  });
  await p.settle();
  await p.settle();
  expect(await p.told()).toEqual([
    {
      id: said.id,
      ways: [{ need: "results" }],
      thread: id,
      author: { type: "person", id: f.owner.id, name: f.owner.name },
      text: "The third is wrong",
      replyTo: null,
      at: said.createdAt,
      files: [],
    },
  ]);
  expect(await p.waiting()).toEqual([]);
});

test("an answer that was told is told again as it is edited or deleted, and one that went before never is", async () => {
  const id = await post();
  const kept = await p.reply(id, "The third is wrong");
  await p.settle();
  await change(kept, { body: "The fourth is wrong" });
  await p.settle();
  await change(kept, { deletedAt: new Date() });
  const unsaid = await p.reply(id, "Never mind");
  await change(unsaid, { deletedAt: new Date() });
  await p.settle();
  expect((await p.told()).map(({ id, text, change }) => ({ id, text, change }))).toEqual([
    { id: kept, text: "The third is wrong", change: undefined },
    { id: kept, text: "The fourth is wrong", change: "edited" },
    { id: kept, text: "", change: "deleted" },
  ]);
});

test("a person who edits, deletes and brings back their answer has each told", async () => {
  const { f } = p;
  const id = await post();
  const said = await p.reply(id, "The third is wrong");
  await p.settle();
  await editMessage(f, f.owner.id, f.org.id, said, { body: "The fourth is wrong" });
  await p.settle();
  await deleteMessage(f, f.owner.id, f.org.id, said);
  await p.settle();
  await restoreMessage(f, f.owner.id, f.org.id, said);
  await p.settle();
  expect((await p.told()).map(({ id, text, change }) => ({ id, text, change }))).toEqual([
    { id: said, text: "The third is wrong", change: undefined },
    { id: said, text: "The fourth is wrong", change: "edited" },
    { id: said, text: "", change: "deleted" },
    // Its code let go of it, so it comes back as one that was just said.
    { id: said, text: "The fourth is wrong", change: undefined },
  ]);
});

test("one edited as its code takes it is told of once more", async () => {
  const id = await post();
  const said = await p.reply(id, "The third is wrong");
  // The handler has it, and what it was given is what the message was.
  await p.f.db.execute(sql`create function edits() returns trigger language plpgsql as $f$ begin
    if new.claim is not null and old.claim is null and old.rev = 1 then
      update messages set body = 'The fourth is wrong' where id = new.message_id; end if; return null; end $f$`);
  await p.f.db.execute(
    sql`create trigger edits after update on workspace_app_heard for each row execute function edits()`,
  );
  await p.settle();
  const told = await p.told();
  expect(told.at(-1)).toMatchObject({ id: said, text: "The fourth is wrong", change: "edited" });
  expect(told).toHaveLength(2);
  expect(await p.waiting()).toEqual([]);
});

describe("it is never told", () => {
  test("of its own answers, another app's, a card, nor of a thread that turned confidential", async () => {
    const id = await post();
    await p.act(`await ctx.needs.results.reply("${id}", { text: "Mine" })`);
    await p.reply(id, "Another app's", {
      authorType: "app",
      authorUserId: null,
      meta: { app: { id: "x", name: "Bot" } },
    });
    await p.reply(id, "May I?", { meta: { approvalId: crypto.randomUUID() } });
    await p.reply(id, "It holds a secret");
    await markThreadConfidential(p.f.db, { orgId: p.f.org.id, channelId: p.results, rootId: id });
    await p.reply(id, "So does this");
    await p.settle();
    expect(await p.told()).toEqual([]);
    expect(await p.waiting()).toEqual([]);
  });

  test("once the place was taken back, whatever was on its way", async () => {
    const id = await post();
    await p.reply(id, "Too late");
    await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOut: ["results"] });
    await p.settle();
    await p.reply(id, "Later still");
    await p.settle();
    expect(await p.told()).toEqual([]);
  });
});

describe("while it can't be told, what is said waits", () => {
  test("while the app is Paused, and then comes in the order it was said", async () => {
    const id = await post();
    await changeAppState(p.a.deps as never, p.a.asking, "pause");
    for (const text of ["One", "Two", "Three"]) await p.reply(id, text);
    await p.settle();
    expect(await p.told()).toEqual([]);
    await changeAppState(p.a.deps as never, p.a.asking, "resume");
    await p.settle();
    expect((await texts()).sort()).toEqual(["One", "Three", "Two"]);
    expect((await p.told()).some(({ gap }) => gap)).toBe(false);
  });

  test("for 7 days: past them the next one says that some never came", async () => {
    const id = await post();
    await changeAppState(p.a.deps as never, p.a.asking, "pause");
    await p.reply(id, "Long ago");
    await p.later(8 * DAY);
    await p.messages.sweep();
    await changeAppState(p.a.deps as never, p.a.asking, "resume");
    // Said as the test's clock has it.
    await p.reply(id, "Today");
    await p.settle();
    await p.reply(id, "And again");
    await p.settle();
    expect(await p.told()).toMatchObject([{ text: "Today", gap: true }, { text: "And again" }]);
    expect((await p.told())[1]).not.toHaveProperty("gap");
  });

  test("for its turn, past so many a minute", async () => {
    const id = await post();
    let left = 2;
    Object.assign(p.messages.deps, {
      rateLimiter: { consume: async () => ({ allowed: left-- > 0, remaining: 0, resetAt: new Date() }) },
    });
    for (const text of ["One", "Two", "Three"]) await p.reply(id, text);
    await p.settle();
    expect((await texts()).sort()).toEqual(["One", "Two"]);
    left = 10;
    await p.settle();
    expect(await texts()).toHaveLength(3);
  });
});

describe("one that its code keeps failing on", () => {
  /** Through every wait between its tries. */
  const throughTries = async () => {
    for (const ms of [0, 10_000, MINUTE, 5 * MINUTE, 15 * MINUTE]) await p.later(ms);
  };
  const hearing = async () => (await p.f.db.select().from(workspaceAppHearing))[0];

  test("is tried five times, then skipped, and its owner told, until one goes well", async () => {
    const id = await post();
    await p.fails("It is closed");
    await p.reply(id, "One");
    await p.later(0);
    for (const ms of [10_000, MINUTE, 5 * MINUTE]) await p.later(ms);
    expect(await p.waiting()).toMatchObject([{ attempts: 4 }]);
    expect(await hearing()).toBeUndefined();
    await p.later(15 * MINUTE);
    expect(await p.waiting()).toEqual([]);
    expect(await hearing()).toMatchObject({
      skipped: 1,
      failedInARow: 1,
      pausedAt: null,
      error: { message: expect.stringContaining("It is closed") },
    });
    await p.later(3000);
    expect(await inbox("workspace_app_halted")).toMatchObject([{ messages: true, halted: 1, waiting: false }]);
    await p.fails(null);
    await p.reply(id, "Two");
    await p.settle();
    await p.later(3000);
    expect(await texts()).toEqual(["Two"]);
    expect(await inbox("workspace_app_halted")).toEqual([]);
    expect(await hearing()).toMatchObject({ skipped: 1, failedInARow: 0 });
  });

  test("five in a row pause its messages alone, and a person has them go on with what waited", async () => {
    const id = await post();
    await p.fails("It is closed");
    for (let i = 1; i <= 5; i++) await p.reply(id, `${i}`);
    await throughTries();
    await p.later(3000);
    const { pausedAt } = (await hearing()) ?? {};
    expect(pausedAt).toBeInstanceOf(Date);
    expect(await inbox("workspace_app_paused")).toMatchObject([{ reason: "messages", waiting: true }]);
    expect(await inbox("workspace_app_halted")).toEqual([]);
    const needs = async () => (await appActivity(p.a.deps, p.a.asking)).needs;
    expect(await needs()).toMatchObject({ rows: [{ kind: "messages", since: pausedAt }] });
    await p.fails(null);
    await p.reply(id, "It waits");
    await p.settle();
    expect(await p.told()).toEqual([]);
    // The app's own tools go on meanwhile.
    await post("Another");
    await p.messages.resume(p.a.asking);
    await p.later(3000);
    expect(await texts()).toEqual(["It waits"]);
    expect(await inbox("workspace_app_paused")).toEqual([]);
    expect(await needs()).toMatchObject({ rows: [] });
  });
});

test("the Building guide's own example posts each return with its label, keeps the answers, and edits what it posted", async () => {
  const guide = await Bun.file(new URL("../../app/skills/posts.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  let team = "";
  const a = await executionsApp(
    sandbox,
    { "index.ts": index, "migrations/0001_returns.sql": tables },
    undefined,
    (f) => f.artifactDeps.blobs,
    async (f, pieces) => {
      team = (await channel(f, { name: "team" })).id;
      return pieces.map(({ id }) => ({ id, ...(id === "place:team" ? { place: { channel: team } } : {}) }));
    },
  );
  const { settle } = hearing(a);
  const { id } = await a.call("add", { shop: "North shop", what: "two lamps" });
  await a.settle();
  const posted = () =>
    a.f.db
      .select()
      .from(messages)
      .where(and(eq(messages.channelId, team), isNull(messages.threadId)));
  const [post] = await posted();
  expect(post).toMatchObject({ body: "**North shop** sends back two lamps", authorType: "app" });
  expect(post?.meta).toMatchObject({ artifacts: [{ title: `${id}.txt` }] });
  await message(a.f, { channelId: team, threadId: post?.id ?? "", body: "I'll fetch them" });
  await settle();
  expect(await a.call("answers", { id })).toEqual([{ who: a.f.owner.name, text: "I'll fetch them" }]);
  await a.call("arrived", { id });
  expect((await posted()).map(({ body }) => body)).toEqual(["**North shop** sent back two lamps. It arrived."]);
  await a.close();
});
