/** Pictures, recordings and files in the WhatsApp inbox of `docs/examples/whatsapp-inbox`, and who is told of what waits. */
import { beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createPostgresBlobStore, singleStoreResolver } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  changeAppState,
  connectAppAccount,
  openPageFile,
  pageUpload,
  setOrgLimits,
  startPageUpload,
  storageUsage,
} from "../src/index";
import { addMember } from "./fixtures";
import type { WebhooksApp } from "./webhooks-app";
import { eachWithInbox, MINUTE } from "./whatsapp-inbox-app";
import { ACCOUNTS, type standInForMeta } from "./whatsapp-meta";

const { its, list, read, hears, refusal, answer, later, told, schedules } = eachWithInbox();
let a: WebhooksApp;
let meta: ReturnType<typeof standInForMeta>;
beforeEach(() => {
  ({ a, meta } = its);
});

const recorded = (name: string) => Bun.file(join(import.meta.dir, "fixtures/sounds", name)).bytes();
const PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNoUBAAIgYIBQAVDgLBZdObVwAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PDF = new TextEncoder().encode("%PDF-1.7 made up");
const NONE = {
  ...{ members: null, membersMax: null, payerUserId: null, storageBytes: null, uploadBytesPerDay: null },
  ...{ platformUsdPerMonth: null, connectorUsdPerMonth: null, mcpCallsPer10Min: null },
};
const DAY = 24 * 60 * MINUTE;
const last = async () => (await read()).messages.at(-1);
/** What a person's viewer is handed for what the page shows. */
const opened = async ({ kept }: { kept: { ref: string } }) => {
  const { read, size } = await openPageFile(a.pages, a.asking, kept.ref);
  return new Uint8Array(await new Response(await read(0, size)).arrayBuffer());
};

describe("what people send", () => {
  test("a picture, a voice message and a file open on the page, with the words that came with them", async () => {
    const sound = await recorded("firefox.ogg");
    await hears(
      meta.file("image", { type: "image/png", body: PNG, caption: "It came broken" }),
      meta.file("audio", { type: "audio/ogg; codecs=opus", body: sound }),
      meta.file("document", { type: "application/pdf", body: PDF, filename: "../../invoice 42.pdf" }),
    );
    const { messages } = await read();
    expect(messages).toMatchObject([
      { text: "It came broken", file: { kind: "image", kept: { type: "image/png", width: 2 } } },
      { text: "", file: { kind: "audio", kept: { type: "audio/ogg" } } },
      { file: { kind: "document", name: ".._.._invoice 42.pdf", kept: { type: "application/pdf" } } },
    ]);
    expect(await opened(messages[0].file)).toEqual(PNG);
    expect(await opened(messages[1].file)).toEqual(sound);
    expect(await list()).toMatchObject({ waiting: 1, conversations: [{ last: "File" }] });
  });

  test("a call that comes twice brings a file once", async () => {
    const photo = meta.file("image", { type: "image/png", body: PNG });
    await hears(photo);
    await hears(photo);
    expect((await read()).messages).toHaveLength(1);
    expect(meta.asked.filter((one) => one.includes("/whatsapp_business/"))).toHaveLength(1);
  });

  test("an address that ended before the file was read is asked for anew", async () => {
    meta.ends.next = 2;
    await hears(meta.file("image", { type: "image/png", body: PNG }));
    expect(await last()).toMatchObject({ file: { kept: null, problem: null } });
    await later(MINUTE);
    await later(2 * MINUTE);
    expect(await opened((await last()).file)).toEqual(PNG);
  });

  test("a file that Meta no longer has says so, and one that never came can be fetched again", async () => {
    meta.nextFile.push({ status: 400, code: 100, details: "The media has expired" });
    await hears(meta.file("image", { type: "image/png", body: PNG, caption: "Look" }));
    const { id, file, text } = await last();
    expect(text).toBe("Look");
    expect(file).toMatchObject({ kept: null, problem: expect.stringContaining("The media has expired") });
    await a.call("inbox.fetch", { message: id });
    await a.settle();
    expect(await opened((await last()).file)).toEqual(PNG);
    expect(await refusal("inbox.fetch", { message: id })).toBe("nothing_to_fetch");
  });

  test("with a token that is over a file waits for the new one, and what was written shows meanwhile", async () => {
    await a.call("setup.turnOn");
    meta.nextFile.push({ status: 401, code: 190 });
    await hears(meta.file("image", { type: "image/png", body: PNG, caption: "Look" }));
    const { id, file, text } = await last();
    expect([text, file.problem]).toEqual(["Look", "The WhatsApp number needs reconnecting"]);
    expect(await a.call("setup.state")).toMatchObject({ accounts: { number: "broken" } });
    const [broken] = await a.f.db
      .select({ over: schema.workspaceAppAccounts.revision })
      .from(schema.workspaceAppAccounts)
      .where(eq(schema.workspaceAppAccounts.account, "number"));
    await connectAppAccount(a.deps as never, a.asking, "number", {
      over: broken?.over ?? null,
      fields: ACCOUNTS.number,
    });
    await a.call("inbox.fetch", { message: id });
    await a.settle();
    expect(await opened((await last()).file)).toEqual(PNG);
  });

  test("a file larger than the workspace has room for says so, and its message still waits", async () => {
    const { usedBytes } = await storageUsage(a.f.db, a.f.org.id);
    await setOrgLimits(a.f.db, a.f.org.id, { ...NONE, storageBytes: usedBytes + 100_000 });
    const body = new Uint8Array(200_000);
    body.set(PDF);
    await hears(meta.file("document", { type: "application/pdf", body, filename: "plan.pdf" }));
    expect(await last()).toMatchObject({
      file: { name: "plan.pdf", kept: null, problem: "The workspace has no room left for files" },
    });
    expect(await list()).toMatchObject({ waiting: 1 });
  });

  test("a file larger than the server keeps is left where it is, and says why", async () => {
    // A server without a store for files keeps them in PostgreSQL, and there none over 8 MB.
    Object.assign(a.deps.blobs, singleStoreResolver(createPostgresBlobStore(a.f.db)));
    const body = new Uint8Array(8 * 1024 * 1024 + 1);
    body.set(PDF);
    await hears(meta.file("document", { type: "application/pdf", body, filename: "plan.pdf" }));
    const { file } = await last();
    expect(file).toMatchObject({ kept: null, again: true, problem: "It is larger than this server keeps for an app" });
    // Trying again by itself would give the same.
    await later(DAY);
    expect(meta.asked.filter((one) => one.includes("/whatsapp_business/"))).toHaveLength(1);
  });
});

/** Adds a file as a person does on the page, and answers its path. */
const add = async (name: string, data: Uint8Array): Promise<string> => {
  const { addTo } = await read();
  const up = await startPageUpload(a.pages, a.asking, { to: addTo, name, size: data.length });
  await pageUpload(a.pages, a.asking, up.id).take(1, async () => data);
  return (await pageUpload(a.pages, a.asking, up.id).finish()).path;
};

describe("a file in an answer", () => {
  beforeEach(() => hears(meta.message("Hi")));

  test("a screenshot goes as a picture with its words, and shows in the conversation", async () => {
    await answer("Like this", { files: [await add("Screenshot.png", PNG)] });
    expect(meta.taken).toMatchObject([
      { text: "Like this", file: { kind: "image", name: "picture.png", type: "image/png", bytes: PNG } },
    ]);
    const sent = await last();
    expect(sent).toMatchObject({ text: "Like this", state: "sent", file: { kind: "image" } });
    expect(await opened(sent.file)).toEqual(PNG);
    expect(await list()).toMatchObject({ waiting: 0, conversations: [{ last: "Picture: Like this" }] });
  });

  test("several go one to a message and in their order, each once though the answer is given twice", async () => {
    const files = [await add("a.png", PNG), await add("terms.pdf", PDF)];
    for (let i = 0; i < 2; i++) await answer("Both", { files, attempt: "one-press-of-the-button" });
    expect(meta.taken.map(({ text, file }) => [text, file?.kind, file?.filename])).toEqual([
      ["Both", "image", undefined],
      ["", "document", "terms.pdf"],
    ]);
  });

  test("what a browser recorded arrives as a voice message, and an iPhone's as a sound", async () => {
    const ios = await recorded("chromium.mp4");
    ios.set(new TextEncoder().encode("mp4a"), Buffer.from(ios).indexOf("Opus"));
    const files = [
      await add("recording.m4a", await recorded("chromium.mp4")),
      await add("recording.ogg", await recorded("firefox.ogg")),
      await add("recording.m4a", ios),
    ];
    await answer("Listen", { files });
    expect(meta.taken.map(({ text, file }) => [text, file?.kind, file?.voice, file?.type, file?.name])).toEqual([
      ["Listen", undefined, undefined, undefined, undefined],
      ["", "audio", true, "audio/ogg", "voice.ogg"],
      ["", "audio", true, "audio/ogg", "voice.ogg"],
      ["", "audio", undefined, "audio/mp4", "recording.m4a"],
    ]);
    const made = meta.taken[1]?.file?.bytes ?? new Uint8Array();
    expect(new TextDecoder().decode(made.subarray(0, 4))).toBe("OggS");
    // The page plays what was recorded.
    expect(await opened((await read()).messages[2].file)).toEqual(await recorded("chromium.mp4"));
  });

  test("a voice message Meta didn't take leaves none of its new wrapping behind", async () => {
    meta.nextFile.push({ status: 400, code: 100, details: "Not now" });
    await answer("", { files: [await add("recording.m4a", await recorded("chromium.mp4"))] });
    expect(await last()).toMatchObject({ state: "failed", problem: expect.stringContaining("Not now") });
    const { id, seen } = { id: (await last()).id, seen: (await read()).seen };
    await a.call("inbox.again", { message: id, seen });
    await a.settle();
    expect(meta.taken).toMatchObject([{ file: { voice: true, type: "audio/ogg" } }]);
    const kept = await a.f.db
      .select({ path: schema.workspaceAppStoredFiles.path, state: schema.workspaceAppStoredFiles.state })
      .from(schema.workspaceAppStoredFiles);
    expect(kept.filter(({ state }) => state === "live").map(({ path }) => path.split("/").at(-1))).toEqual([
      "recording.m4a",
    ]);
  });

  test("a picture too large for one goes as a file, and what no message takes isn't sent", async () => {
    const big = new Uint8Array(5_000_001);
    big.set(PNG);
    const path = await add("photo.png", big);
    const { conversation, seen } = await read();
    expect(await a.call("inbox.added", { conversation: conversation.id, paths: [path] })).toMatchObject({
      files: [{ kind: "document", kept: { name: "photo.png" } }],
    });
    await answer("", { files: [path] });
    expect(meta.taken).toMatchObject([{ file: { kind: "document", filename: "photo.png" } }]);
    // WhatsApp refuses a WebP longer than 4,096 on a side as a picture.
    const long = new Uint8Array(Buffer.from("RIFF\x16\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\0\x10\0\x09\0\0", "latin1"));
    const paths = [await add("long.webp", long)];
    expect(await a.call("inbox.added", { conversation: conversation.id, paths })).toMatchObject({
      files: [{ kind: "document", kept: { type: "image/webp", width: 4097 } }],
    });
    // Another conversation's, or any other file of the app's.
    for (const other of ["in/1/1/photo.png", path.replace(/\/\d+\/([^/]+)$/, "/999/$1"), `${path}/../x`])
      expect(await refusal("inbox.answer", { conversation: conversation.id, text: "", seen, files: [other] })).toBe(
        "no_such_file",
      );
    expect(meta.taken).toHaveLength(1);
  });

  test("a send that fails after its upload is tried with the file Meta has, and sent again with a new one", async () => {
    const path = await add("a.png", PNG);
    meta.next.push({ status: 429, code: 130429 }, { status: 400, code: 131053, details: "Unsupported media" });
    await answer("Look", { files: [path] });
    expect([meta.taken.length, meta.uploads.size]).toEqual([0, 1]);
    await later(MINUTE);
    expect(meta.uploads.size).toBe(1);
    const { id, state, problem } = await last();
    expect([state, problem]).toEqual(["failed", "Unsupported media (error 131053)"]);
    await a.call("inbox.again", { message: id, seen: (await read()).seen });
    await a.settle();
    expect(await last()).toMatchObject({ state: "sent", problem: null, text: "Look", file: { kind: "image" } });
    expect(meta.uploads.size).toBe(2);
    expect(meta.taken).toMatchObject([{ text: "Look", file: { kind: "image" } }]);
  });

  test("an upload Meta never confirmed is made again, for nobody got anything of it", async () => {
    meta.nextFile.push({ status: 503, code: 2 });
    await answer("Look", { files: [await add("a.png", PNG)] });
    expect(await last()).toMatchObject({ state: "sending", problem: "WhatsApp didn't take the file" });
    await later(MINUTE);
    expect(meta.taken).toHaveLength(1);
    expect(await last()).toMatchObject({ state: "sent" });
  });

  test("a voice message somebody listened to is read", async () => {
    await answer("", { files: [await add("recording.ogg", await recorded("firefox.ogg"))] });
    await hears(meta.status(meta.taken[0] as never, "played"));
    expect(await last()).toMatchObject({ state: "read" });
  });

  test("what was added and never sent is gone after two days, and what was sent stays", async () => {
    const [sent, left] = [await add("sent.png", PNG), await add("left.png", PNG)];
    await answer("", { files: [sent] });
    const { conversation } = await read();
    const kept = async () => {
      const { files } = await a.call("inbox.added", { conversation: conversation.id, paths: [sent, left] });
      return files.map(({ kept }: { kept: object | null }) => kept !== null);
    };
    await schedules(DAY);
    expect(await kept()).toEqual([true, true]);
    await schedules(2 * DAY);
    expect(await kept()).toEqual([true, false]);
  });
});

describe("who is on duty", () => {
  const colleague = async (name: string) => {
    const { id } = await addMember(a.f.db, a.f.org.id, "member", name as never);
    await a.f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: a.f.org.id, appId: a.app.id, userId: id, level: "use" });
    return id;
  };
  const goes = (on: boolean, userId?: string) => a.call("duty.set", { on }, userId);
  const WAITS = "Ada Example waits for an answer";

  test("is told of each conversation that waits, once, until somebody answers it", async () => {
    const [bia, caio] = [await colleague("Bia"), await colleague("Caio")];
    await goes(true, bia);
    await goes(true, caio);
    await hears(meta.message("Hi"));
    await hears(meta.message("Are you there?"));
    const both = [bia, caio].map((userId) => ({ userId, title: WAITS }));
    const all = await told();
    expect(all).toHaveLength(2);
    expect(all).toEqual(expect.arrayContaining(both));
    // Whoever answers, on duty or not.
    await answer("Hello Ada");
    expect(await told()).toEqual([]);
    await hears(meta.message("One more thing"));
    expect(await told()).toHaveLength(2);
    const { conversation, seen } = await read();
    await a.call("inbox.done", { conversation: conversation.id, seen });
    expect(await told()).toEqual([]);
  });

  test("hears of what waited before they came, and of nothing once they are off", async () => {
    await hears(meta.message("Hi"));
    expect(await told()).toEqual([]);
    const bia = await colleague("Bia");
    await goes(true, bia);
    expect(await told()).toEqual([{ userId: bia, title: WAITS }]);
    await goes(false, bia);
    expect(await told()).toEqual([]);
    expect(await a.call("duty.who")).toEqual({ people: [] });
  });

  test("is told again of what waits after the app was away, though the platform had taken their notice", async () => {
    const bia = await colleague("Bia");
    await goes(true, bia);
    await hears(meta.message("Hi"));
    expect(await told()).toHaveLength(1);
    for (const act of ["archive", "restore"] as const) {
      await changeAppState(a.deps as never, a.asking, act);
      await later(MINUTE);
    }
    expect(await told()).toEqual([]);
    await schedules(2 * 60 * MINUTE);
    expect(await told()).toEqual([{ userId: bia, title: WAITS }]);
  });

  test("ends for somebody the app is no longer open to", async () => {
    const bia = await colleague("Bia");
    await goes(true, bia);
    await a.f.db.delete(schema.workspaceAppAudience);
    await hears(meta.message("Hi"));
    expect(await a.call("duty.who")).toEqual({ people: [] });
    expect(await list()).toMatchObject({ waiting: 1 });
  });

  test("an answer that didn't arrive puts the conversation back among theirs", async () => {
    const bia = await colleague("Bia");
    await goes(true, bia);
    await hears(meta.message("Hi"));
    meta.next.push({ status: 400, code: 131026, details: "Message undeliverable" });
    await answer("Hello Ada");
    expect(await told()).toContainEqual({ userId: bia, title: WAITS });
  });

  test("everyone sees who has a conversation: whoever took it or answered first, until it is done", async () => {
    await hears(meta.message("Hi"));
    const bia = await colleague("Bia");
    const has = async () => [(await list()).conversations[0].has?.id, (await read()).conversation.has?.id];
    const { conversation } = await read();
    await answer("Hello Ada");
    expect(await has()).toEqual([a.f.owner.id, a.f.owner.id]);
    await a.call("inbox.take", { conversation: conversation.id, take: true }, bia);
    await answer("Still me");
    expect(await has()).toEqual([bia, bia]);
    await a.call("inbox.done", { conversation: conversation.id, seen: (await read()).seen });
    expect(await has()).toEqual([undefined, undefined]);
  });
});
