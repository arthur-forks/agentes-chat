/** `ctx.files.words` (ADR 0415 §4): what is said in an app's recording, from stand-ins for the speech engines. */
import { afterAll, afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { APP_WORDS_BYTES, type SpeechEngine, SpeechError, type SpeechFileInput } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { pageUpload, startPageUpload, voiceAllowed } from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox, PRELUDE, TABLES } from "./executions-app";

const { voiceClips, workspaceAppUsageDays, workspaceAppVoiceUses, workspaceAppStoredFiles } = schema;
const INDEX = `${PRELUDE}
const files = z.object({ paths: z.array(z.string()) });
const words = (ctx: Any, { paths }: Any) => Promise.all(paths.map((path: string) => ctx.files.words(path)));
Object.assign(tools, {
  words: mutation({ description: "Listens", input: files }, words),
  known: query({ description: "What was heard", input: files }, words),
  put: mutation({ description: "Writes", input: z.object({ path: z.string(), base64: z.string() }) },
    (ctx, { path, base64 }) => ctx.files.write(path, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))),
  copy: mutation({ description: "Copies", input: named }, (ctx, { name, id }) => ctx.files.write(id, { file: name })),
  drop: mutation({ description: "Deletes", input: named }, (ctx, { name }) => ctx.files.delete(name)),
  move: mutation({ description: "Moves", input: named }, (ctx, { name, id }) => ctx.files.move(name, id)),
});
export default app({
  listen: durable({ input: any }, async (step, input: Any) =>
    step.do("listen", { retries: { limit: 1, delay: 1 } }, (ctx) => ctx.files.words(input.path))),
});
`;

const TONE = await Bun.file(join(import.meta.dir, "fixtures/sounds/firefox.ogg")).bytes();
const SAID = { text: "The boiler leaks again, third floor." };

/** What each engine was sent, and what it says. */
let heard: SpeechFileInput[] = [];
let say: (input: SpeechFileInput) => Promise<string> = async () => SAID.text;
let engines: SpeechEngine[] = [];
const engine = {
  id: "groq",
  minBilledSeconds: 0,
  nanoUsdPerHour: 3600 * 1000,
  file: async (input: SpeechFileInput) => {
    heard.push(input);
    return { text: await say(input) };
  },
} as unknown as SpeechEngine;

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());
let a: ExecutionsApp;
const open = async (minutes: number | null = null) => {
  const limits =
    minutes === null ? null : { personMinutesPerDay: 60, orgMinutesPerMember: 0.001, orgMinMinutesPerDay: minutes };
  a = await executionsApp(sandbox, { "index.ts": INDEX, ...TABLES }, undefined, undefined, undefined, {
    engines: () => engines,
    limits,
  });
  await put("calls/a.ogg");
};
const put = (path: string, bytes: Uint8Array = TONE) =>
  a.call("put", { path, base64: Buffer.from(bytes).toString("base64") });
const words = async (path = "calls/a.ogg") => (await a.call("words", { paths: [path] }))[0];
const known = async (path = "calls/a.ogg") => (await a.call("known", { paths: [path] }))[0];
const minutes = async () =>
  (await a.f.db.select().from(workspaceAppVoiceUses)).reduce((sum, { durationMs }) => sum + durationMs, 0) / 60_000;

afterEach(async () => {
  heard = [];
  say = async () => SAID.text;
  engines = [engine];
  await a?.close();
});
engines = [engine];

test("the words of a recording, paid once however often they are asked for, with the workspace's names told to nobody", async () => {
  await open();
  expect(await words()).toEqual(SAID);
  expect(await words()).toEqual(SAID);
  expect(heard).toHaveLength(1);
  expect(heard[0]).toMatchObject({ contentType: "audio/ogg", orgId: a.app.orgId, terms: [] });
  expect(heard[0]?.audio).toEqual(TONE);
  expect(Math.abs((heard[0]?.durationMs ?? 0) - 2995)).toBeLessThan(20);
  const [row] = await a.f.db.select().from(workspaceAppVoiceUses);
  expect(row).toMatchObject({ orgId: a.app.orgId, appId: a.app.id, engine: "groq" });
  expect(row?.costNanoUsd).toBeGreaterThan(2900);
  // Its owner reads it among what the app used (ADR 0413 §3).
  const counted = await a.f.db
    .select()
    .from(workspaceAppUsageDays)
    .where(eq(workspaceAppUsageDays.measure, "recordings"));
  expect(counted.map(({ appId, amount }) => ({ appId, amount }))).toEqual([{ appId: a.app.id, amount: 1 }]);
});

test("asked twice at once, by a call and by two Steps, it is heard once", async () => {
  await open();
  const { promise, resolve } = Promise.withResolvers<string>();
  say = () => promise;
  const ids = [await a.start("listen", { path: "calls/a.ogg" }), await a.start("listen", { path: "calls/a.ogg" })];
  const [both, call] = [a.settle(), a.call("words", { paths: ["calls/a.ogg", "calls/a.ogg"] })];
  await Bun.sleep(300);
  resolve(SAID.text);
  expect(await call).toEqual([SAID, SAID]);
  await both;
  for (const id of ids) expect((await a.row(id)).result).toEqual(SAID);
  expect(heard).toHaveLength(1);
});

test("another server's hearing is waited for, and one that ended in the middle of it is done again", async () => {
  await open();
  const its = eq(workspaceAppStoredFiles.path, "calls/a.ogg");
  await a.f.db
    .update(workspaceAppStoredFiles)
    .set({ wordsUntil: new Date(Date.now() + 60_000) })
    .where(its);
  const asked = words();
  await Bun.sleep(300);
  expect(heard).toHaveLength(0);
  await a.f.db.update(workspaceAppStoredFiles).set({ words: "heard elsewhere", wordsUntil: null }).where(its);
  expect(await asked).toEqual({ text: "heard elsewhere" });

  await a.f.db
    .update(workspaceAppStoredFiles)
    .set({ words: null, wordsUntil: new Date(Date.now() - 1) })
    .where(its);
  expect(await words()).toEqual(SAID);
});

test("they go with the file: replaced or deleted, nothing of them is left, and moved, they are still there", async () => {
  await open();
  await words();
  await a.call("move", { name: "calls/a.ogg", id: "b.ogg" });
  expect(await words("b.ogg")).toEqual(SAID);
  expect(heard).toHaveLength(1);
  const left = async () => (await a.f.db.select().from(workspaceAppStoredFiles)).filter((row) => row.words !== null);
  say = async () => "Something else.";
  await put("b.ogg");
  expect(await left()).toEqual([]);
  expect(await words("b.ogg")).toEqual({ text: "Something else." });
  await a.call("drop", { name: "b.ogg", id: "" });
  expect(await left()).toEqual([]);
});

test("a file replaced while it is heard: its own words are told, and the new one doesn't get them", async () => {
  await open();
  const { promise, resolve } = Promise.withResolvers<string>();
  say = () => promise;
  const asked = words();
  await Bun.sleep(300);
  await put("calls/a.ogg");
  resolve(SAID.text);
  expect(await asked).toEqual(SAID);
  expect(await known()).toEqual({ text: null, why: "not_asked" });
});

test("a read spends nothing: it gets what was heard, or that nobody asked", async () => {
  await open();
  expect(await known()).toEqual({ text: null, why: "not_asked" });
  expect(heard).toHaveLength(0);
  await words();
  expect(await known()).toEqual(SAID);
});

test("why there are none is an answer: no engine, too large, or no engine that could make it out", async () => {
  await open();
  engines = [];
  expect(await words()).toEqual({ text: null, why: "no_engine" });
  engines = [engine];
  await a.f.db.update(workspaceAppStoredFiles).set({ size: APP_WORDS_BYTES + 1 });
  expect(await words()).toEqual({ text: null, why: "too_large" });
  await a.f.db.update(workspaceAppStoredFiles).set({ size: TONE.length });
  expect(heard).toHaveLength(0);

  // Every engine refuses the file itself: no other try would end otherwise.
  say = async () => {
    throw new SpeechError("refused", "no sound in it");
  };
  expect(await words()).toEqual({ text: null, why: "not_made_out" });
  say = async () => SAID.text;
  expect(await words()).toEqual({ text: null, why: "not_made_out" });
  expect(heard).toHaveLength(1);
  expect(await words("none.ogg").catch(({ failure }) => failure.code)).toBe("failed");
});

test("an engine that is away costs nothing, and is asked again after a moment", async () => {
  await open(1);
  say = async () => {
    throw new SpeechError("busy", "come back later");
  };
  expect(await words()).toEqual({ text: null, why: "not_made_out" });
  expect(await words()).toEqual({ text: null, why: "not_made_out" });
  expect(heard).toHaveLength(1);
  expect(await minutes()).toBe(0);
  await a.f.db.update(workspaceAppStoredFiles).set({ wordsUntil: new Date(Date.now() - 1) });
  say = async () => SAID.text;
  expect(await words()).toEqual(SAID);
});

test("they are the workspace's voice minutes, and no person's", async () => {
  await open(0.12);
  await put("calls/b.ogg");
  await put("calls/c.ogg");
  const allowed = () =>
    voiceAllowed(
      { db: a.f.db, limits: { personMinutesPerDay: 0.01, orgMinutesPerMember: 0.001, orgMinMinutesPerDay: 0.09 } },
      a.f.owner.id,
      a.app.orgId,
    );
  expect(await words("calls/a.ogg")).toEqual(SAID);
  expect(await allowed()).toBe(true);
  expect(await words("calls/b.ogg")).toEqual(SAID);
  // Six of its seven seconds are used, and the third recording has three.
  expect(await words("calls/c.ogg")).toEqual({ text: null, why: "no_minutes" });
  expect(heard).toHaveLength(2);
  expect(await allowed()).toBe(false);
  // What was heard stays heard, and what a file that is gone took stays taken.
  expect(await words("calls/a.ogg")).toEqual(SAID);
  await a.call("drop", { name: "calls/a.ogg", id: "" });
  expect(await words("calls/c.ogg")).toEqual({ text: null, why: "no_minutes" });
});

test("what the chat's voice messages took is gone for the apps too", async () => {
  await open(1);
  await a.f.db.insert(voiceClips).values({
    ...{ orgId: a.app.orgId, channelId: a.f.general.id, userId: a.f.owner.id, clientId: "one", blobKey: "voice/one" },
    ...{ contentType: "audio/ogg", size: 1, durationMs: 58_000, peaks: [] },
  });
  expect(await words()).toEqual({ text: null, why: "no_minutes" });
  await a.f.db.delete(voiceClips);
  expect(await words()).toEqual(SAID);
});

test("a recording whose length its bytes hide is counted for as long as so many bytes may last", async () => {
  await open(0.3);
  // Said to be nothing at all, and more bytes than 18 seconds of the slowest speech have.
  await put("calls/hidden.ogg", new Uint8Array([...TONE.subarray(0, 47), ...new Uint8Array(40_000)]));
  expect(await words("calls/hidden.ogg")).toEqual({ text: null, why: "no_minutes" });
  expect(await words()).toEqual(SAID);
});

test("one that says it lasts for a century is heard, and counts for what its bytes may last", async () => {
  await open();
  const box = (type: string, body: number[]) => {
    const size = 8 + body.length;
    return [0, 0, size >> 8, size & 255, ...new TextEncoder().encode(type), ...body];
  };
  // A tick a second, and nearly all the ticks that fit.
  const says = [...new Uint8Array(12), 0, 0, 0, 1, 0xff, 0xff, 0xff, 0xf0];
  const brand = [...new TextEncoder().encode("M4A "), 0, 0, 0, 0];
  const file = [...box("ftyp", brand), ...box("moov", box("mvhd", says)), ...box("mdat", Array(5940).fill(0))];
  await put("calls/century.m4a", new Uint8Array(file));
  expect(await words("calls/century.m4a")).toEqual(SAID);
  expect(await minutes()).toBeCloseTo(file.length / 2000 / 60, 3);
});

test("the Building guide's page of voice notes keeps what a person records, and writes down what it says", async () => {
  const guide = await Bun.file(join(import.meta.dir, "../../app/skills/files.md")).text();
  const block = (kind: string, at: number) =>
    [...guide.matchAll(new RegExp(`\`\`\`${kind}\\n([\\s\\S]*?)\`\`\``, "g"))][at]?.[1] ?? "";
  const source = {
    ...{ "index.ts": block("ts", 2), "page.tsx": block("tsx", 1) },
    "migrations/0001_notes.sql": block("sql", 1),
  };
  a = await executionsApp(sandbox, source, undefined, undefined, undefined, { engines: () => engines, limits: null });
  const { recordTo } = await a.call("notes", {});
  const record = async () => {
    const up = await startPageUpload(a.deps, a.asking, { to: recordTo, name: "recording.ogg", size: TONE.length });
    await pageUpload(a.deps, a.asking, up.id).take(1, async () => TONE);
    const { path } = await pageUpload(a.deps, a.asking, up.id).finish();
    await a.call("keep", { path });
    return path;
  };
  const path = await record();
  expect((await a.call("notes", {})).notes).toMatchObject([{ id: path, says: "Being written down…" }]);
  await a.settle();
  expect((await a.call("notes", {})).notes).toMatchObject([
    { id: "notes/recording.ogg", says: SAID.text, kept: { ref: expect.any(String), type: "audio/ogg" } },
  ]);
  say = async () => Promise.reject(new SpeechError("refused", "no sound in it"));
  const second = await record();
  await a.settle();
  const { notes } = await a.call("notes", {});
  expect(notes.find(({ id }: { id: string }) => id === second).says).toStartWith("Its words aren't available");
});
