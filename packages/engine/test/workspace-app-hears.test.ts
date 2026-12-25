/**
 * Every message of a channel an app reads, as its code is told of it (ADR 0406 §6, §7), end to end on the fakes. What is
 * answered under its own posts is in `workspace-app-messages.test.ts`, with how one is tried.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CARD_META_KEYS } from "@agenteschat/adapters";
import { and, eq, isNull, schema } from "@agenteschat/db";
import {
  appAccess,
  appActivity,
  changeAppAccess,
  changeAppState,
  decideReachRequest,
  markThreadConfidential,
  postPersonMessage,
  setAppHold,
} from "../src/index";
import { DAY, executionsApp, executionsSandbox, MINUTE } from "./executions-app";
import { channel, folder as driveFolder, message, placesSource } from "./places-app";
import { HEARS, type HearingApp, hearing, hearingApp, READS } from "./posts-app";

const { messages, notifications } = schema;
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

let p: HearingApp;
beforeEach(async () => {
  p = await hearingApp(sandbox, { needs: READS });
});
afterEach(() => p.a.close());

const change = (id: string, set: Partial<typeof messages.$inferInsert>) =>
  p.f.db.update(messages).set(set).where(eq(messages.id, id));

test("a message of a channel it reads is told once, with every way it came", async () => {
  const { f } = p;
  const { places } = await appAccess(f.db, p.a.asking);
  expect(places.map(({ need, hears }) => [need, hears]).sort()).toEqual(
    ["again", "desk", "results"].map((need) => [need, true]),
  );
  const said = await postPersonMessage(f, f.owner.id, f.org.id, p.results, { body: "Two lamps are missing" });
  const { id: post } = await p.act(`return ctx.needs.results.post({ text: "14 invoices are ready" })`);
  await p.settle();
  const answer = await p.reply(post, "The third is wrong");
  await p.settle();
  await p.settle();
  const ways = [{ need: "again" }, { need: "results" }];
  expect(await p.told()).toMatchObject([
    {
      ...{ id: said.id, ways, thread: null, text: "Two lamps are missing", at: said.createdAt },
      author: { type: "person", id: f.owner.id, name: f.owner.name },
    },
    { id: answer, ways, thread: post, text: "The third is wrong" },
  ]);
  expect(await p.waiting()).toEqual([]);
});

const said = async (body: string, more: Partial<typeof messages.$inferInsert> = {}) =>
  (await p.said({ body, ...more })).id;
const act = (what: Parameters<typeof changeAppState>[2]) => changeAppState(p.a.deps as never, p.a.asking, what);
/** What the inboxes say open of an app's work that failed. */
const inbox = async () =>
  (
    await p.f.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.kind, "workspace_app_halted"), isNull(notifications.doneAt)))
  ).map(({ latest, waiting }) => ({ ...(latest as object), waiting }));
const told = async () => (await p.told()).map(({ id, text, change }) => ({ id, text, change }));

test("an edit and a deletion are told, also of what it never was told of and may have read from the history", async () => {
  // Before the app was given the channels: it reads the desk's with its history, and the results' from then on.
  const before = { createdAt: new Date(Date.now() - DAY) };
  const [old, older] = [await said("Old", { channelId: p.desk, ...before }), await said("Older", before)];
  await p.f.db.delete(schema.workspaceAppHeard);
  const kept = await said("The third is wrong");
  await p.settle();
  for (const id of [old, older, kept]) await change(id, { body: "It is right" });
  await p.settle();
  for (const id of [old, older, kept]) await change(id, { deletedAt: new Date() });
  // Gone before it was told: a page may have read it from the channel meanwhile.
  const brief = await said("Never mind");
  await change(brief, { deletedAt: new Date() });
  await p.settle();
  const [first, ...rest] = await told();
  expect(first).toEqual({ id: kept, text: "The third is wrong", change: undefined });
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  const all = (text: string, change: string, ids: string[]) => ids.map((id) => ({ id, text, change })).sort(byId);
  expect(rest.slice(0, 2).sort(byId)).toEqual(all("It is right", "edited", [old, kept]));
  expect(rest.slice(2).sort(byId)).toEqual(all("", "deleted", [old, kept, brief]));
});

describe("whatever it reads, it is never told", () => {
  const never: Record<string, () => Promise<unknown>> = {
    "of its own posts, nor another app's": async () => {
      await p.act(`await ctx.needs.results.post({ text: "Mine" })`);
      await said("Another app's", { authorType: "app", authorUserId: null, meta: { app: { id: "x", name: "Bot" } } });
    },
    "of a card or a notice of the server's": async () => {
      for (const key of CARD_META_KEYS) await said("May I?", { meta: { [key]: crypto.randomUUID() } });
    },
    "of an empty message": () => said(""),
    "of a confidential thread, nor of one that turned confidential once it was noted": async () => {
      const root = await said("It holds a secret");
      await said("So does this", { threadId: root });
      expect(await p.waiting()).toHaveLength(2);
      await markThreadConfidential(p.f.db, { orgId: p.f.org.id, channelId: p.results, rootId: root });
      await said("And this", { threadId: root });
      await change(root, { body: "Another secret" });
    },
    "of what is said in a channel nobody gave it": async () =>
      said("Elsewhere", { channelId: (await p.channel({})).id }),
    "of what it was noted of in a place that was taken back since": async () => {
      await said("Too late");
      await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOut: ["results", "again"] });
      await said("Later still");
    },
  };
  for (const [what, says] of Object.entries(never))
    test(what, async () => {
      await says();
      await p.settle();
      expect(await p.told()).toEqual([]);
      expect(await p.waiting()).toEqual([]);
    });
});

describe("a place that is taken back", () => {
  const takeBack = (...placesOut: string[]) => changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOut });

  /** The desk's channel is over, and a person gives the app another in its place. */
  const giveAnotherDesk = async () => {
    await p.f.db.update(schema.channels).set({ archivedAt: new Date() }).where(eq(schema.channels.id, p.desk));
    const { request } = await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesAgain: ["desk"] });
    const { id: channel } = await p.channel({ name: "new-desk" });
    await decideReachRequest(p.a.deps, { ...p.a.asking, request: request?.id ?? "" }, [
      { id: "place:desk", place: { channel } },
    ]);
    return channel;
  };

  test("is told to its code, once, by the name its code gave it", async () => {
    await takeBack("desk", "results");
    await p.settle();
    await p.settle();
    expect((await p.lost()).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { need: "desk" },
      { need: "results" },
    ]);
  });

  test("while the app is Paused or its channel is private already, as soon as the app acts again", async () => {
    await p.f.db.update(schema.channels).set({ visibility: "private" }).where(eq(schema.channels.id, p.results));
    await p.settle();
    // It may still be let read there: nothing was taken back.
    expect(await p.lost()).toEqual([]);
    await act("pause");
    await takeBack("results");
    await p.later(30 * DAY);
    await p.messages.sweep();
    await act("resume");
    await p.settle();
    expect(await p.lost()).toEqual([{ need: "results" }]);
  });

  test("and another channel given in its place: its code is told that it lost the first before it hears the second", async () => {
    await said("At the new desk", { channelId: await giveAnotherDesk() });
    await p.settle();
    expect(await p.lost()).toEqual([{ need: "desk" }]);
    expect(await p.told()).toMatchObject([{ text: "At the new desk", ways: [{ need: "desk" }] }]);
    expect((await p.a.notes()).map((what) => what.startsWith("taken back"))).toEqual([true, false]);
  });

  test("is told to its code only once what it was handling is over, which may have written a copy down", async () => {
    await p.waits(true);
    await said("Two lamps are missing");
    const handled = p.settle();
    while (!(await p.hasBegun())) await Bun.sleep(10);
    // The same channel is its by another Need still, so nothing cuts the handler short.
    await takeBack("again");
    const later = await said("A mug too");
    await p.settle();
    expect(await p.lost()).toEqual([]);
    await p.waits(false);
    await handled;
    await p.settle();
    const notes = (await p.a.notes()).filter((what) => !what.includes("waits"));
    expect(notes.map((what) => what.startsWith("taken back"))).toEqual([false, true, false]);
    expect(await p.told()).toMatchObject([
      { ways: [{ need: "again" }, { need: "results" }] },
      { id: later, ways: [{ need: "results" }] },
    ]);
  });

  test("whose code never took that hears nothing of what was given in its place, until it does", async () => {
    await p.clears(false);
    await said("At the new desk", { channelId: await giveAnotherDesk() });
    const heard = await said("Two lamps are missing");
    for (const ms of [0, 10_000, MINUTE, 5 * MINUTE, 15 * MINUTE, DAY]) await p.later(ms);
    expect(await p.told()).toMatchObject([{ id: heard }]);
    await p.clears(true);
    await p.messages.resume(p.a.asking);
    await p.settle();
    expect((await p.a.notes()).slice(-2).map((what) => what.startsWith("taken back"))).toEqual([true, false]);
    expect((await p.told()).at(-1)).toMatchObject({ text: "At the new desk", ways: [{ need: "desk" }] });
  });

  test("is told again where its code fails, five times, and its owner reads that it never took it", async () => {
    await p.clears(false);
    await takeBack("desk");
    for (const ms of [0, 10_000, MINUTE, 5 * MINUTE]) await p.later(ms);
    expect(await inbox()).toEqual([]);
    await p.later(15 * MINUTE);
    await p.later(3000);
    expect(await inbox()).toMatchObject([{ takenBack: true, halted: 1, waiting: false }]);
    await p.later(DAY);
    // Its messages go on, and another place that is taken back is told of by itself.
    await p.clears(true);
    await takeBack("again");
    await said("Two lamps are missing");
    await p.settle();
    expect(await p.lost()).toEqual([{ need: "again" }]);
    expect(await p.told()).toHaveLength(1);
    // Whoever looks after it reads why, and has its code told once more.
    const needs = async () => (await appActivity(p.a.deps, p.a.asking)).needs;
    const failure = { cause: "threw", error: { message: expect.stringContaining("It has no such table") } };
    expect(await needs()).toMatchObject({ rows: [{ kind: "taken_back", need: "desk", failure }], count: 1 });
    await p.messages.resume(p.a.asking);
    await p.settle();
    expect(await p.lost()).toEqual([{ need: "again" }, { need: "desk" }]);
    expect(await needs()).toEqual({ rows: [], count: 0 });
    await p.later(3000);
    expect(await inbox()).toEqual([]);
  });
});

describe("what was said while it couldn't be told is told after, edits and deletions too, up to 7 days back", () => {
  const hold = (held: boolean) =>
    setAppHold({ db: p.f.db, pubsub: p.f.pubsub, appSandbox: null }, p.f.org.id, p.a.app.id, {
      ...{ held, reason: "It asks people for their passwords", notice: "silent" },
    });
  const sandboxIs = (state: "on" | "away") =>
    Object.assign(p.messages.deps, {
      appSandbox: { ...p.a.appSandbox, status: async () => ({ ...(await p.a.appSandbox.status()), state }) },
    });
  const private_ = (visibility: "private" | "public") =>
    p.f.db.update(schema.channels).set({ visibility }).where(eq(schema.channels.id, p.results));
  const stops: Record<string, [stops: () => Promise<unknown> | unknown, goesOn: () => Promise<unknown> | unknown]> = {
    "Paused by a person": [() => act("pause"), () => act("resume")],
    "Archived, and restored": [() => act("archive"), () => act("restore")],
    "held by agentes.chat": [() => hold(true), () => hold(false)],
    "with the App sandbox down": [() => sandboxIs("away"), () => sandboxIs("on")],
    "while its channel was private, once a person let it hear there again": [
      () => private_("private"),
      async () => {
        await private_("public");
        await changeAppAccess(p.a.deps, p.a.asking, { changes: [], placesOn: ["results", "again"] });
      },
    ],
  };
  for (const [what, [stop, goOn]] of Object.entries(stops))
    test(what, async () => {
      const [edited, deleted] = [await said("The third is wrong"), await said("Never mind")];
      await p.settle();
      await stop();
      await said("Long ago");
      await p.later(8 * DAY);
      await p.messages.sweep();
      const at = { createdAt: p.a.now() };
      await said("Meanwhile", at);
      await change(edited, { body: "The fourth is wrong" });
      await change(deleted, { deletedAt: new Date() });
      await p.settle();
      expect(await p.waiting()).toHaveLength(3);
      await goOn();
      await p.settle();
      const after = (await p.told()).slice(2);
      expect(after.map(({ text, change }) => `${change ?? "said"}: ${text}`).sort()).toEqual([
        "deleted: ",
        "edited: The fourth is wrong",
        "said: Meanwhile",
      ]);
      expect(after.some(({ gap }) => gap)).toBe(true);
      await said("And again", at);
      await p.settle();
      expect((await p.told()).at(-1)).not.toHaveProperty("gap");
    });
});

test("a folder that was deleted, with the files that everyone sees given in its place, is told as lost too", async () => {
  let folder = "";
  const papers = `papers: need.folder({ label: "Invoices" }),`;
  const files = placesSource(papers);
  const a = await executionsApp(
    sandbox,
    { ...files, "index.ts": files["index.ts"].replace("needs: {", `${HEARS} needs: {`) },
    undefined,
    (f) => f.artifactDeps.blobs,
    async (f, pieces) => {
      folder = (await driveFolder(f, "Invoices")).id;
      return pieces.map(({ id }) => ({ id, place: { folder } }));
    },
  );
  await a.f.db.delete(schema.driveFolders).where(eq(schema.driveFolders.id, folder));
  const { request } = await changeAppAccess(a.deps, a.asking, { changes: [], placesAgain: ["papers"] });
  await decideReachRequest(a.deps, { ...a.asking, request: request?.id ?? "" }, [
    { id: "place:papers", place: { folder: "everyone" } },
  ]);
  await hearing(a).settle();
  expect(await a.notes()).toEqual([`taken back: ${JSON.stringify({ need: "papers" })}`]);
  await a.close();
});

test("the Building guide's own example keeps what is missing, follows its edits, and lets go of all once its channel is taken back", async () => {
  const guide = await Bun.file(new URL("../../app/skills/messages.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  let shops = "";
  const a = await executionsApp(
    sandbox,
    { "index.ts": index, "migrations/0001_missing.sql": tables },
    undefined,
    (f) => f.artifactDeps.blobs,
    async (f, pieces) => {
      shops = (await channel(f, { name: "shops" })).id;
      return pieces.map(({ id }) => ({ id, place: { channel: shops } }));
    },
  );
  const { settle } = hearing(a);
  const say = (body: string) => message(a.f, { channelId: shops, body });
  const become = (id: string, set: Partial<typeof messages.$inferInsert>) =>
    a.f.db.update(messages).set(set).where(eq(messages.id, id));
  const [lamps, mugs] = [await say("Missing: two lamps"), await say("missing: mugs")];
  const [found] = [await say("missing: a ladder"), await say("Good morning")];
  await settle();
  await become(lamps.id, { body: "Missing: three lamps" });
  await become(mugs.id, { deletedAt: new Date() });
  await become(found.id, { body: "We found the ladder" });
  await settle();
  const listed = async () => (await a.call("missing", {})) as { who: string; what: string }[];
  expect(await listed()).toEqual([{ who: a.f.owner.name, what: "three lamps" }]);
  await changeAppAccess(a.deps, a.asking, { changes: [], placesOut: ["shops"] });
  await settle();
  expect(await listed()).toEqual([]);
  await a.close();
});
