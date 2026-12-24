/**
 * What is said in a recording (ADR 0415 §4), from the engines the chat's voice messages use. It is paid once: the words
 * stay on the file's row, whoever asks meanwhile waits for them, and who pays is the workspace, by its voice minutes.
 * Nothing of a recording or of its words goes in a log.
 */
import {
  APP_WORDS_AGAIN_MS,
  APP_WORDS_AT_ONCE,
  APP_WORDS_BEAT_MS,
  APP_WORDS_BYTES,
  APP_WORDS_LEASE_MS,
  APP_WORDS_MS,
  firstWords,
  type SpeechEngine,
} from "@agenteschat/adapters";
import { and, eq, schema, sql } from "@agenteschat/db";
import { soundLengthMs } from "../../sound-length";
import { heardAs, hedgeAfterMs, orgVoiceMsLeft, speechCost, type VoiceLimits } from "../../voice";
import type { AppRef } from "../database";
import { addUse, dayOf } from "../usage/store";
import { places, readWhole } from "./bytes";
import { type AppFileDeps, FILES_WATCH, fileNow, isLive, type StoredFile } from "./records";

const { workspaceAppStoredFiles: files, workspaceAppVoiceUses: uses } = schema;

/** Who turns speech into text on this server, and what a workspace may use of it. */
export interface AppSpeech {
  engines: () => SpeechEngine[];
  /** Null: no limit, as on a server of one's own. */
  limits: VoiceLimits | null;
}
/** `not_asked`: what was called only reads, and nobody had the recording heard yet. */
export type WordsWhy = "no_engine" | "no_minutes" | "too_large" | "not_made_out" | "not_asked";
export type AppWords = { text: string } | { text: null; why: WordsWhy };
type Deps = AppFileDeps & { speech?: AppSpeech | null };

const none = (why: WordsWhy): AppWords => ({ text: null, why });
/** How often another's hearing is looked at. */
const LOOK_MS = 500;

/** What the row says by itself. `busy`: somebody has it heard now. Null: nobody has, or whoever had ended in the middle. */
function kept(row: StoredFile): AppWords | "busy" | null {
  if (row.words !== null) return { text: row.words };
  const isUntil = row.wordsUntil !== null && row.wordsUntil.getTime() > Date.now();
  if (row.wordsFailed) return row.wordsUntil === null || isUntil ? none("not_made_out") : null;
  return isUntil ? "busy" : null;
}

/** What this process has heard now, or in line for it, by file, with the calls that wait for it. */
const hearing = new Map<string, { words: Promise<AppWords>; askers: (AbortSignal | undefined)[] }>();
const withEar = places(APP_WORDS_AT_ONCE);

/**
 * `readOnly`: what asks may only read, so it gets the words there are. Once a recording is on its way to an engine it is
 * heard to its end, also after `over`: it is paid, and who asks next gets it.
 */
export async function wordsIn(
  deps: Deps,
  app: AppRef,
  row: StoredFile,
  { readOnly, over }: { readOnly: boolean; over?: AbortSignal },
): Promise<AppWords> {
  const known = kept(row);
  if (known && known !== "busy") return known;
  if (readOnly) return none("not_asked");
  const { speech } = deps;
  if (!speech || speech.engines().length === 0) return none("no_engine");
  if (row.size > APP_WORDS_BYTES) return none("too_large");
  if (row.size === 0) return none("not_made_out");
  const its = hearing.get(row.id);
  if (its) {
    its.askers.push(over);
    return its.words;
  }
  const askers = [over];
  const words = withEar(app.id, () => {
    // Everybody left while it stood in line, so nobody pays for it.
    if (askers.every((one) => one?.aborted)) {
      hearing.delete(row.id);
      return Promise.resolve(none("not_made_out"));
    }
    return hear({ ...deps, speech }, app, row.id);
  }).finally(() => hearing.delete(row.id));
  hearing.set(row.id, { words, askers });
  return words;
}

async function hear(deps: Deps & { speech: AppSpeech }, app: AppRef, id: string): Promise<AppWords> {
  for (;;) {
    const row = await fileNow(deps.db, app, id);
    // Replaced or deleted while it waited.
    if (!row) return none("not_made_out");
    const known = kept(row);
    if (known === "busy") {
      await Bun.sleep(LOOK_MS);
      continue;
    }
    if (known) return known;
    const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
    const audio = await readWhole(store, row.blobKey, 0, row.size - 1);
    const claimed = await claim(deps, app, row, audio);
    if (claimed === "again") continue;
    return "useId" in claimed ? listen(deps, app, row, audio, claimed) : claimed;
  }
}

/** Kilobits a second: the most Opus has, and what speech has at the least where nothing says how long it is. */
const [DENSEST, THINNEST] = [512, 16];
/**
 * For how long a recording counts. Never shorter than so many bytes can be, whatever they say: the app may have written
 * them itself. What isn't compressed has more bytes than that, and its length is in their number.
 */
function countedMs(bytes: number, contentType: string, read: number | null): number {
  if (read === null) return Math.ceil((bytes * 8) / THINNEST);
  const isPacked = contentType.startsWith("audio/") && !/^audio\/(wav|flac)$/.test(contentType);
  return Math.max(read, isPacked ? Math.ceil((bytes * 8) / DENSEST) : 0);
}

interface Claimed {
  useId: string;
  durationMs: number;
}
/** Takes the recording and its minutes, in one transaction: no two hear it, and no two take the last of the minutes. */
async function claim(
  { db, speech }: Deps & { speech: AppSpeech },
  app: AppRef,
  { id }: StoredFile,
  audio: Uint8Array,
): Promise<Claimed | AppWords | "again"> {
  const read = soundLengthMs(audio);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`voice-minutes:${app.orgId}`}))`);
    const [row] = await tx
      .select()
      .from(files)
      .where(and(eq(files.id, id), isLive))
      .for("update");
    if (!row || kept(row)) return "again";
    const durationMs = countedMs(audio.byteLength, row.contentType, read);
    if (durationMs > (await orgVoiceMsLeft(tx, speech.limits, app.orgId))) return none("no_minutes");
    const [made] = await tx.insert(uses).values({ orgId: app.orgId, appId: app.id, durationMs }).returning();
    if (!made) throw new Error("a recording's minutes were not kept");
    const wordsUntil = new Date(Date.now() + APP_WORDS_LEASE_MS);
    await tx
      .update(files)
      .set({ durationMs: read ?? 0, wordsFailed: false, wordsUntil })
      .where(eq(files.id, id));
    return { useId: made.id, durationMs };
  });
}

async function listen(
  deps: Deps & { speech: AppSpeech },
  app: AppRef,
  { id, contentType }: StoredFile,
  audio: Uint8Array,
  { useId, durationMs }: Claimed,
): Promise<AppWords> {
  const { db, speech, appDatabases } = deps;
  const write = (its: Partial<Pick<StoredFile, "words" | "wordsFailed" | "wordsUntil">>) =>
    db
      .update(files)
      .set(its)
      .where(and(eq(files.id, id), isLive));
  const beat = setInterval(() => {
    write({ wordsUntil: new Date(Date.now() + APP_WORDS_LEASE_MS) }).catch(() => {});
  }, APP_WORDS_BEAT_MS);
  // No name of the workspace's goes with it: what comes back is the app's, whose people may not see them all.
  const input = { audio, contentType: heardAs(contentType), language: null, terms: [], orgId: app.orgId, durationMs };
  let late: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, no) => {
    late = setTimeout(() => no(new Error("no engine answered in time")), APP_WORDS_MS);
  });
  const said = await Promise.race([firstWords(speech.engines(), input, hedgeAfterMs(durationMs)), tooLate])
    // Every engine was away or busy: another time may end otherwise.
    .catch(() => "away" as const)
    .finally(() => {
      clearInterval(beat);
      clearTimeout(late);
    });
  if (said === "away") {
    await db.delete(uses).where(eq(uses.id, useId));
    await write({ wordsFailed: true, wordsUntil: new Date(Date.now() + APP_WORDS_AGAIN_MS) });
  } else if (said) {
    const { engine, text } = said;
    await db.transaction(async (tx) => {
      await tx
        .update(uses)
        .set({ engine: engine.id, costNanoUsd: speechCost(engine, durationMs) })
        .where(eq(uses.id, useId));
      await addUse(tx, [{ orgId: app.orgId, appId: app.id, day: dayOf(new Date()), measure: "recordings", amount: 1 }]);
    });
    await write({ words: text, wordsUntil: null });
  } else await write({ wordsFailed: true, wordsUntil: null });
  // A page that shows them reads them now.
  appDatabases?.changed?.(app, [FILES_WATCH]);
  return said && said !== "away" ? { text: said.text } : none("not_made_out");
}
