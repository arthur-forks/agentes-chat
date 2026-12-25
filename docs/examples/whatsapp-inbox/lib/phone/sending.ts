/** An answer on its way through the paired phone's connection. */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { AppError, type Ctx, PlatformError, z } from "@agenteschat/app";
import { MEDIA_UPLOAD_PATHS, WaMediaCrypto } from "zapo-js/media";
import { type Proto, proto } from "zapo-js/proto";
import { folderOf } from "../added";
import type { Kind } from "../media";
import { lengthOf } from "../voice";
import { phoneKey } from "./pairing";

/** Refused for good, in words for the team. Any other failure may end by itself. */
export class PhoneRefused extends Error {}
/** Not now. `mayHave`: WhatsApp may have it all the same. */
export class PhoneAway extends Error {
  constructor(
    why: string,
    readonly mayHave = false,
  ) {
    super(why);
  }
}

const AWAY = "The phone's connection is away";
/** Asks the one that has the connection of the phone which `message` is an answer by. */
async function ask(ctx: Ctx, message: string, what: object): Promise<unknown> {
  const { rows } = await ctx.sql.exec<{ number: string }>(
    `select p.number from messages m join conversations c on c.id = m.conversation
    join phones p on p.number = c.phone and p.state = 'paired' where m.id = $1`,
    message,
  );
  const [its] = rows;
  if (!its) throw new PhoneRefused("The phone they wrote to isn't paired");
  try {
    return await ctx.listeners.phone.send(phoneKey(its.number), what);
  } catch (error) {
    if (error instanceof AppError) {
      if (error.code === "refused") throw new PhoneRefused(error.message);
      throw new PhoneAway(error.message, error.code !== "not_connected");
    }
    if (!(error instanceof PlatformError)) throw error;
    // With these nobody was there to take it.
    throw new PhoneAway(AWAY, !["not_running", "stopping", "paused"].includes(error.code));
  }
}

/** One that WhatsApp's own apps could have made, and always the same: given twice, the person gets the answer once. */
const idOf = (tag: string) => `3EB0${createHash("sha256").update(tag).digest("hex").slice(0, 18).toUpperCase()}`;

const Upload = z.object({ auth: z.string(), hosts: z.array(z.string()) });
const Taken = z.object({ url: z.string().optional(), direct_path: z.string() });
/** The hosts a person let this app reach. WhatsApp may name others first, such as one near the server. */
const MAY_REACH = /^[\w-]+(\.cdn)?\.whatsapp\.net$/;
const ANY = "mmg.whatsapp.net";

/** One of the app's files as WhatsApp has it. The person gets nothing of it yet, so doing it twice does no harm. */
export async function giveToPhone(
  ctx: Ctx,
  its: { message: string; path: string; kind: Kind; name: string; type: string; voice: boolean },
) {
  const { auth, hosts } = Upload.parse(await ask(ctx, its.message, { upload: true }));
  const as = its.voice ? "ptt" : its.kind;
  const mediaKey = await WaMediaCrypto.generateMediaKey();
  const file = await ctx.files.read(its.path);
  const plain = Readable.fromWeb(file as never);
  const { encrypted, metadata } = await WaMediaCrypto.encryptReadable(as, mediaKey, plain);
  // Sent as one of the app's own files, so that a large one is never in the memory all of the app shares.
  const closed = `${folderOf("closed")}${its.message}`;
  const [, made] = await Promise.all([
    ctx.files.write(closed, Readable.toWeb(encrypted) as never, { type: "application/octet-stream" }),
    metadata,
  ]);
  try {
    const hash = Buffer.from(made.fileEncSha256).toString("base64url");
    const host = hosts.find((one) => MAY_REACH.test(one)) ?? ANY;
    const answer = await ctx.files.send(
      `https://${host}${MEDIA_UPLOAD_PATHS[as]}/${hash}?auth=${encodeURIComponent(auth)}&token=${hash}`,
      { body: { file: closed, type: its.type }, signal: ctx.signal },
    );
    if (!answer.ok) {
      await answer.body?.cancel();
      throw new PhoneAway(`WhatsApp didn't take the file (error ${answer.status})`);
    }
    const { url, direct_path: directPath } = Taken.parse(await answer.json());
    const { fileSha256, fileEncSha256, plaintextLength: fileLength, streamingSidecar } = made;
    const { width, height, name } = { ...(await ctx.files.stat(its.path)), name: its.name };
    const about = {
      ...{ url, directPath, mediaKey, fileSha256, fileEncSha256, fileLength, mimetype: its.type },
      mediaKeyTimestamp: Math.floor(Date.now() / 1000),
    };
    const whole: Record<Kind, Proto.IMessage> = {
      image: { imageMessage: { ...about, width, height } },
      video: { videoMessage: { ...about, width, height, streamingSidecar } },
      audio: { audioMessage: { ...about, streamingSidecar, ptt: its.voice } },
      document: { documentMessage: { ...about, fileName: name, title: name } },
      sticker: { stickerMessage: { ...about, width, height } },
    };
    if (its.voice) {
      // What makes it a voice message there: its own kind, and how long it is.
      const seconds = lengthOf(await (await ctx.files.read(its.path)).bytes());
      whole.audio = { audioMessage: { ...whole.audio.audioMessage, mimetype: "audio/ogg; codecs=opus", seconds } };
    }
    const source = Buffer.from(proto.Message.encode(whole[its.kind]).finish()).toString("base64");
    // Kept, for whoever asks for the file later.
    await ctx.sql.exec("update media set source = $2 where message = $1", its.message, source);
  } finally {
    // Should this fail, `neverSent` finds it.
    await ctx.files.delete(closed).catch(() => {});
  }
}

const withWords = (message: Proto.IMessage, caption: string): Proto.IMessage => {
  for (const one of [message.imageMessage, message.videoMessage, message.documentMessage])
    if (one) one.caption = caption;
  return message;
};

/** Hands an answer to the connection. Whatever became of it the last time, it is the same message again. */
export async function handToPhone(ctx: Ctx, message: string) {
  const { rows } = await ctx.sql.exec<{ body: string; tag: string; tries: number; to: string; source: string | null }>(
    `select m.body, m.tag, m.tries, c.jid as to, f.source from messages m
    join conversations c on c.id = m.conversation left join media f on f.message = m.id where m.id = $1`,
    message,
  );
  const [one] = rows;
  if (!one) throw new PhoneRefused("It is no longer there");
  const { body, tag, tries, to, source } = one;
  const id = idOf(tag);
  const file = source && (proto.Message.decode(Buffer.from(source, "base64")) as Proto.IMessage);
  const content = file ? withWords(file, body) : { extendedTextMessage: { text: body } };
  // Its id before it leaves: a word on it may be faster than the answer.
  await ctx.sql.exec("update messages set wamid = $2, tries = 1, problem = null where id = $1", message, id);
  try {
    await ask(ctx, message, {
      send: { id, to, message: Buffer.from(proto.Message.encode(content).finish()).toString("base64") },
    });
  } catch (error) {
    const never = error instanceof PhoneAway && !error.mayHave && tries === 0;
    if (never) await ctx.sql.exec("update messages set tries = 0 where id = $1", message);
    throw error instanceof PhoneAway ? new PhoneAway(error.message, !never) : error;
  }
}
