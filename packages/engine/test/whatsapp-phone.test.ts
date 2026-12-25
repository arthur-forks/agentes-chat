/** The paired phone of the WhatsApp inbox (ADR 0407 §9), against the client library's own stand-in for WhatsApp. */
import { expect, setDefaultTimeout, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { WaMediaCrypto } from "zapo-js/media";
import { type Proto, proto } from "zapo-js/proto";
import { connectAppAccount } from "../src/index";
import { filesOf, PNG, recorded } from "./whatsapp-inbox-app";
import { ACCOUNTS } from "./whatsapp-meta";
import { NUMBER } from "./whatsapp-phone";
import { ADA, before, eachWithPhone, hurried, KEY, LEO, MINUTE, now, withThem } from "./whatsapp-phone-app";

// Bun gives a test 5 s but in the first file of a run, and one that is cut off goes on after its database is closed.
setDefaultTimeout(60_000);

const { its, call, state, settle, until, list, read, texts, pairs, moves, metaSays, inApp, files, index } =
  await eachWithPhone();

test("a number is paired by the code its phone is given, and what people write shows", async () => {
  await pairs();
  expect(await state()).toMatchObject({ number: NUMBER, state: "paired", code: null });
  await its.whatsapp.send(ADA, { conversation: "Do you open on Sunday?" }, { name: "Ada Example" });
  const [first] = await until(list, (found) => found.length > 0);
  expect(first).toMatchObject({ name: "Ada Example", number: ADA, waiting: true, last: "Do you open on Sunday?" });
});

test("its history arrives in any order and more than once, and waits for nobody", async () => {
  await pairs();
  const own = await its.whatsapp.own();
  const newer = {
    chunkOrder: 2,
    conversations: [withThem(ADA, [before("B2", "Thank you!", 60), before("B1", "Until six", 61, { fromMe: true })])],
  };
  const older = {
    ...{ chunkOrder: 1, pushnames: [{ id: `${LEO}@s.whatsapp.net`, pushname: "Leo" }] },
    conversations: [
      withThem(ADA, [before("A1", "When do you close?", 62)], "Ada from the shop"),
      withThem(LEO, [before("C1", "Hello", 900)]),
    ],
  };
  for (const part of [newer, older, newer]) await own.sendHistorySync(part);
  await until(list, (found) => found.length === 2);
  await until(
    () => texts(0),
    (all) => all.length === 3,
  );
  expect(await texts(0)).toEqual(["When do you close?", "Until six", "Thank you!"]);
  expect(await list()).toMatchObject([
    { name: "Ada from the shop", waiting: false },
    { name: "Leo", number: LEO, waiting: false },
  ]);
  await until(state, (phone) => phone.history.left === 0);
  expect((await call("inbox.list")).waiting).toBe(0);
});

/** WhatsApp's other name for Ada, which says nothing of the number. */
const LID = "900000000000042";
const mapping = { pnJid: `${ADA}@s.whatsapp.net`, lidJid: `${LID}@lid` };
/** A part of the history as a file, with whatever WhatsApp may put in one. */
async function filed(content: Proto.IHistorySync) {
  const bytes = proto.HistorySync.encode({ syncType: proto.HistorySync.HistorySyncType.RECENT, ...content }).finish();
  await (await its.whatsapp.own()).sendHistorySyncExternal(await its.whatsapp.leaves("history", deflateSync(bytes)));
}
const filedMessage = (remoteJid: string, id: string, conversation: string, minutes: number) => ({
  message: { key: { remoteJid, id }, messageTimestamp: now() - minutes * MINUTE, message: { conversation } },
});

test("somebody known by two names has one conversation once both are learnt together, and still waits", async () => {
  await pairs();
  await its.whatsapp.send(ADA, { conversation: "By the number" }, { name: "Ada Example" });
  await until(list, (found) => found.length === 1);
  await answer("Answered");
  await its.whatsapp.send(`${LID}@lid`, { conversation: "By the other name" }, { t: now() + 1 });
  await until(list, (found) => found.length === 2);
  await filed({ phoneNumberToLidMappings: [mapping] });
  await until(list, (found) => found.length === 1);
  expect(await list()).toMatchObject([{ name: "Ada Example", number: ADA, waiting: true }]);
  expect(await texts()).toEqual(["By the number", "Answered", "By the other name"]);
  // And from then on by either.
  await its.whatsapp.send(`${LID}@lid`, { conversation: "And again" }, { t: now() + 2 });
  await until(texts, (all) => all.length === 4);
  expect(await list()).toHaveLength(1);
});

test("both names in one part of the history are one conversation, whichever comes first", async () => {
  await pairs();
  const byLid = { id: mapping.lidJid, messages: [filedMessage(mapping.lidJid, "N1", "One", 60)] };
  const byBoth = { id: mapping.pnJid, ...mapping, messages: [filedMessage(mapping.pnJid, "N2", "Two", 50)] };
  await filed({ conversations: [byLid, byBoth] });
  await until(list, (found) => found.length > 0);
  // With one message more, which says that this part came too.
  const again = { ...byBoth, messages: [...byBoth.messages, filedMessage(mapping.pnJid, "N3", "Three", 40)] };
  await filed({ conversations: [again], phoneNumberToLidMappings: [mapping] });
  await until(texts, (all) => all.includes("Three"));
  await until(state, ({ history }) => history.left === 0);
  expect(await list()).toHaveLength(1);
  expect(await texts()).toEqual(["One", "Two", "Three"]);
  expect((await state()).history).toEqual({ left: 0, lost: 0 });
});

async function answer(text: string, more: object = {}) {
  const { conversation, seen } = await read();
  return call("inbox.answer", { conversation: conversation.id, text, seen, ...more });
}

test("an answer goes out by the phone, once whatever becomes of it, and says how far it came", async () => {
  await pairs();
  await its.whatsapp.send(ADA, { conversation: "Do you open on Sunday?" }, { t: now() - 3 * 24 * 60 * MINUTE });
  await until(list, (found) => found.length > 0);
  // By Meta's rule it would be too late.
  await answer("Yes, until six");
  const newest = async () => (await read()).messages.at(-1);
  await until(newest, ({ state }) => state === "sent");
  const { id, message } = await its.whatsapp.lastTo(ADA);
  expect(message?.extendedTextMessage?.text).toBe("Yes, until six");
  expect(await list()).toMatchObject([{ waiting: false, mine: true }]);
  await its.whatsapp.receipt(ADA, id, "read");
  await until(newest, ({ state }) => state === "read");
});

const { add, opened } = filesOf(
  () => ({ pages: its.h.deps, asking: its.h.asking }) as never,
  () => read(),
);
/** A voice message as the person's phone gets it: what the service was given, opened by the key in the message. */
async function heardIn({ audioMessage }: Proto.IMessage) {
  const { mediaKey, fileSha256, fileEncSha256 } = audioMessage ?? {};
  const left = its.whatsapp.server.capturedMediaUploadSnapshot().at(-1);
  if (!mediaKey || !fileSha256 || !fileEncSha256 || !left) throw new Error("no sound was sent");
  const file = await WaMediaCrypto.decryptBytes("ptt", mediaKey, left.encryptedBytes, fileSha256, fileEncSha256);
  return file.plaintext;
}

test("pictures and voice messages come and go, sealed as WhatsApp has them", async () => {
  await pairs();
  const { whatsapp } = its;
  await whatsapp.send(ADA, {
    imageMessage: { ...(await whatsapp.leaves("image", PNG)), mimetype: "image/png", caption: "This one?" },
  });
  const newest = async () => (await read()).messages.at(-1);
  await until(
    () => list(),
    (found) => found.length > 0,
  );
  const { text, file } = await until(newest, ({ file }) => file?.kept != null);
  expect({ text, kind: file.kind }).toEqual({ text: "This one?", kind: "image" });
  expect(await opened(file)).toEqual(PNG);

  await answer("Listen", { files: [await add("recording.m4a", await recorded("chromium.mp4"))] });
  await until(newest, ({ state, file }) => state === "sent" && file?.kind === "audio");
  const { message } = await whatsapp.lastTo(ADA);
  expect(message.audioMessage).toMatchObject({ ptt: true, mimetype: "audio/ogg; codecs=opus" });
  expect(Number(message.audioMessage?.seconds)).toBeGreaterThan(0);
  expect(whatsapp.files.at(-1)).toStartWith("POST media-far-1.cdn.whatsapp.net/mms/ptt/");
  expect(new TextDecoder().decode((await heardIn(message)).subarray(0, 4))).toBe("OggS");
});

test("a new Version goes live between two messages, and both are there once", async () => {
  await pairs();
  await its.whatsapp.send(ADA, { conversation: "One" });
  await until(
    () => texts(),
    (all) => all.length === 1,
  );
  const kept = await its.h.submit({ ...files, "index.ts": index.replace("The team reads", "Everyone reads") }, 1);
  expect(kept).toMatchObject({ ok: true });
  await its.whatsapp.send(ADA, { conversation: "Two" }, { t: now() + 1 });
  await until(
    () => texts(),
    (all) => all.length === 2,
  );
  expect(await texts()).toEqual(["One", "Two"]);
  expect(await state()).toMatchObject({ state: "paired" });
  expect(its.whatsapp.logins).toBeGreaterThan(1);
});

test("a new Version goes live while the history and new messages come in, and each is there once", async () => {
  await pairs();
  const { whatsapp } = its;
  const own = await whatsapp.own();
  const said: string[] = [];
  const old: string[] = [];
  let left = 20;
  const comesIn = (async () => {
    for (; left > 0; await Bun.sleep(100)) {
      if (its.whatsapp.logins > 1) left--;
      said.push(`New ${said.length}`);
      await whatsapp.send(ADA, { conversation: said.at(-1) }, { t: now() + said.length });
      if (said.length % 4 > 0) continue;
      const part = Array.from({ length: 50 }, (_, nth) => `Old ${old.length + nth}`);
      const messages = part.map((words, nth) => before(`V${old.length + nth}`, words, 90_000 - old.length - nth));
      old.push(...part);
      await own.sendHistorySync({ conversations: [withThem(LEO, messages)] });
    }
  })();
  try {
    const next = { ...files, "index.ts": index.replace("The team reads", "Everyone reads") };
    expect(await its.h.submit(next, 1)).toMatchObject({ ok: true });
    await until(async () => whatsapp.logins > 1);
  } catch (error) {
    left = 0;
    throw error;
  } finally {
    await comesIn;
  }
  const all = async (number: string) => {
    const { id } = (await list({ search: number }))[0] ?? {};
    const found: string[] = [];
    for (let before: string | undefined; id; ) {
      const { messages, earlier } = await call("inbox.read", { conversation: id, ...(before && { before }) });
      found.unshift(...messages.map(({ text }: { text: string }) => text));
      if (!earlier) break;
      before = messages[0].id;
    }
    return found;
  };
  await until(state, ({ history }) => history.left === 0);
  await until(
    () => all(ADA),
    (found) => found.length >= said.length,
  );
  expect(await all(ADA)).toEqual(said);
  expect(await all(LEO)).toEqual(old);
  expect((await state()).history.lost).toBe(0);
}, 90_000);

test("a connection that ends before the code was typed says so, and another code can be asked for at once", async () => {
  await call("phone.pair", { number: NUMBER });
  for (let i = 0; i < 6; i++) {
    await until(state, ({ code }) => code !== null);
    its.whatsapp.away();
    expect((await until(state, ({ state }) => state === "over")).problem).toContain("before the code was typed");
    its.whatsapp.away(false);
    // Six in a row: one that failed as often as that would be Halted, with nobody told on the page.
    await call("phone.pair", { number: NUMBER });
  }
  await its.whatsapp.type((await until(state, ({ code }) => code !== null)).code);
  await until(async () => (await its.h.account(KEY))?.connectedAs);
});

test("a sign-out that failed never touches the phone that is being paired since", async () => {
  await pairs();
  its.whatsapp.away();
  await call("phone.unpair");
  await until(state, (phone) => phone.state === "leaving");
  await until(async () => (await its.h.row(KEY)).stoppedAt);
  // Somebody removed it on the phone instead.
  await call("phone.forget");
  its.whatsapp.away(false);
  await call("phone.pair", { number: NUMBER });
  await until(state, ({ code }) => code !== null);
  its.h.later(60 * 60_000);
  for (let i = 0; i < 10; i++) await settle();
  expect(await state()).toMatchObject({ state: "asked" });
});

test("whoever wrote to another phone isn't answered by the one that is paired now", async () => {
  await pairs();
  await its.whatsapp.send(ADA, { conversation: "Hi" });
  await until(list, (found) => found.length > 0);
  expect((await read()).conversation.paired).toBe(true);
  await inApp("update conversations set phone = '15550109999'");
  expect((await read()).conversation.paired).toBe(false);
  expect(await answer("From a stranger").catch(({ failure }) => failure)).toMatchObject({ appCode: "not_paired" });
  expect(its.whatsapp.sent).toEqual([]);
});

test("disconnected here, it leaves the phone's list, and another can be paired", async () => {
  await pairs();
  expect(its.whatsapp.linked()).toHaveLength(1);
  await its.whatsapp.send(ADA, { conversation: "Hi" });
  await until(list, (found) => found.length > 0);
  await call("phone.unpair");
  await until(state, (phone) => phone === null);
  expect(its.whatsapp.loggedOut()).toBe(1);
  expect(await answer("Too late").catch(({ failure }) => failure)).toMatchObject({ appCode: "not_paired" });
  await pairs();
  await answer("Back again");
  await until(
    async () => (await read()).messages.at(-1),
    ({ state }) => state === "sent",
  );
});

test("removed on the phone, it says so, asks for a new sign-in and forgets its keys", async () => {
  await pairs();
  await its.whatsapp.removeApp();
  const phone = await until(state, ({ state }) => state === "over");
  expect(phone.problem).toBe("The phone removed this app from its linked devices");
  expect(await until(async () => (await its.h.account(KEY))?.brokenAt)).toBeTruthy();
  await until(async () => (await its.h.row(KEY)).stoppedAt);
});

test("nobody types the code: it is over, keeps nothing, and can be asked for again", async () => {
  const quick = { ...files, "lib/phone/line.ts": hurried("lib/phone/line.ts", { CODE_MS: 1_500 }), "index.ts": index };
  expect(await its.h.submit(quick, 1)).toMatchObject({ ok: true });
  await call("phone.pair", { number: NUMBER });
  await until(state, ({ code }) => code !== null);
  expect(await until(state, ({ state }) => state === "over")).toMatchObject({
    ...{ code: null, problem: "Nobody typed the code on the phone in time" },
  });
  await until(async () => (await its.h.row(KEY)).stoppedAt);
  await pairs();
});

test("while WhatsApp can't be reached people see so, and what is written meanwhile goes out after", async () => {
  await pairs();
  const { whatsapp } = its;
  await whatsapp.send(ADA, { conversation: "Hi" });
  await until(list, (found) => found.length > 0);
  whatsapp.away();
  moves();
  await until(state, ({ downSince }) => downSince !== null);
  await answer("I'll look");
  const newest = async () => (await read()).messages.at(-1);
  await until(newest, ({ problem }) => problem === "The phone's connection is away for a moment");
  whatsapp.away(false);
  await until(state, ({ downSince }) => downSince === null);
  its.h.later(MINUTE * 1000);
  await until(newest, ({ state }) => state === "sent");
  expect(whatsapp.sent).toHaveLength(1);
});

test("an answer whose fate nobody told is sent again as the same message", async () => {
  await pairs();
  const { whatsapp } = its;
  await whatsapp.send(ADA, { conversation: "Hi" });
  await until(list, (found) => found.length > 0);
  whatsapp.swallows();
  await answer("Once");
  const newest = async () => (await read()).messages.at(-1);
  await until(newest, ({ problem }) => problem !== null);
  // The connection is back, and then it is tried again.
  await until(
    () => {
      its.h.later(10_000);
      return newest();
    },
    ({ state }) => state === "sent",
  );
  // By its id WhatsApp's own apps show it once.
  expect(new Set(whatsapp.sent.map(({ attrs }) => attrs.id)).size).toBe(1);
  expect(whatsapp.sent.length).toBeGreaterThan(1);
});

test("what somebody answers on the phone itself is in the conversation, which waits no more", async () => {
  await pairs();
  const { whatsapp } = its;
  await whatsapp.send(ADA, { conversation: "Hi" }, { t: now() });
  await until(list, (found) => found[0]?.waiting === true);
  const own = await whatsapp.own();
  const destinationJid = `${ADA}@s.whatsapp.net`;
  await own.sendMessage(
    { deviceSentMessage: { destinationJid, message: { conversation: "On my way" } } },
    { t: now() + 1 },
  );
  await until(list, (found) => found[0]?.waiting === false);
  expect(await list()).toHaveLength(1);
  expect((await read()).messages.at(-1)).toMatchObject({ incoming: false, text: "On my way", by: "On the phone" });
});

test("somebody who wrote to Meta's number and to the phone has one conversation, answered the way they wrote last", async () => {
  for (const [account, fields] of Object.entries(ACCOUNTS))
    await connectAppAccount(its.h.deps as never, its.h.asking, account, { over: null, fields });
  await pairs();
  const from = { name: "Ada Example", number: ADA };
  await metaSays(its.meta.message("By Meta", { from, at: new Date(Date.now() - 5000) }));
  await its.whatsapp.send(ADA, { conversation: "By the phone" }, { t: now() });
  await until(
    () => texts(),
    (all) => all.length === 2,
  );
  expect(await list()).toHaveLength(1);
  expect(await texts()).toEqual(["By Meta", "By the phone"]);
  await answer("Here");
  await until(
    async () => (await read()).messages.at(-1),
    ({ state }) => state === "sent",
  );
  expect(its.whatsapp.sent).toHaveLength(1);
});

test("a part of the history that WhatsApp keeps as a file is fetched, tried again, and given up in the end", async () => {
  await pairs();
  const { whatsapp } = its;
  const part = (id: string, words: string) => ({
    conversations: [{ id: mapping.pnJid, messages: [filedMessage(mapping.pnJid, id, words, 150)] }],
  });
  whatsapp.nextFile.push(500, 500);
  await filed(part("H1", "From a file"));
  await until(
    () => texts(),
    (all) => all.length === 1,
  );
  expect(await texts()).toEqual(["From a file"]);
  whatsapp.nextFile.push(...Array(20).fill(404));
  await filed(part("H2", "Never seen"));
  await until(state, ({ history }) => history.lost === 1);
  expect(await state()).toMatchObject({ history: { left: 0, lost: 1 } });
});

test("a file from before the pairing comes once somebody asks for it", async () => {
  await pairs();
  const { whatsapp } = its;
  const imageMessage = { ...(await whatsapp.leaves("image", PNG)), mimetype: "image/png" };
  await (await whatsapp.own()).sendHistorySync({
    conversations: [withThem(ADA, [before("P1", "", 60, { message: { imageMessage } })])],
  });
  await until(list, (found) => found.length > 0);
  const newest = async () => (await read()).messages.at(-1);
  const { id, file } = await newest();
  expect(file).toMatchObject({ kept: null, again: true });
  expect(whatsapp.files).toEqual([]);
  await call("inbox.fetch", { message: id });
  expect(await opened((await until(newest, ({ file }) => file.kept !== null)).file)).toEqual(PNG);
});
