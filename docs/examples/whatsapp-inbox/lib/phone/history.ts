/**
 * What WhatsApp gives of the time before a number was paired: files of it, in any order, some of them more than once. Where
 * each is was kept with the keys that opened the message about it, so whatever cuts this off, it is done again from there.
 * The Listener itself does it, and no Durable function: some of it is the library's to keep among its keys, and those have
 * one writer.
 */
import { pipeline, Readable } from "node:stream";
import { createUnzip } from "node:zlib";
import type { Ctx } from "@agenteschat/app";
import { WaMediaTransferClient } from "zapo-js/media";
import { type Proto, proto } from "zapo-js/proto";
import { acquainting, inPartsOf, keeping, keepingStatuses, kept, type NewMessage } from "../incoming";
import { HISTORY_TRIES } from "../limits";
import { inWeightOf } from "./kept";
import { digitsOf, lidOf, personOf, read } from "./reading";

/** What such a file may weigh as it comes, and one conversation of it unpacked: all of the app's code shares its memory. */
const MOST_BYTES = 32_000_000;
/** Messages in one transaction, and what they may weigh: each stands in five of its statements, and it takes 4 MB. */
const AT_ONCE = 100;
const WEIGHT = 500_000;

const { ERROR, DELIVERY_ACK, READ, PLAYED } = proto.WebMessageInfo.Status;
const farOf = (status: number | null | undefined): NewMessage["mine"] => {
  if (status === ERROR) return "failed";
  if (status === READ || status === PLAYED) return "read";
  return status === DELIVERY_ACK ? "delivered" : "sent";
};

/** What the library calls the one of its tokens that is no person's. */
const SALT = "__nct_salt__";

/** One field at the top of the unpacked file. The rest of it isn't needed, and one part at a time stays small. */
type Part = Pick<Proto.IHistorySync, "conversations" | "pushnames" | "phoneNumberToLidMappings" | "nctSalt">;

/** The file as it comes: small, and here at once, so that WhatsApp isn't kept waiting while its messages are written. */
async function packed(notice: Proto.Message.IHistorySyncNotification, signal: AbortSignal): Promise<Buffer> {
  const { directPath, mediaKey, fileSha256, fileEncSha256, initialHistBootstrapInlinePayload: inline } = notice;
  if (inline?.length) return Buffer.from(inline);
  if (!directPath || !mediaKey || !fileSha256 || !fileEncSha256) throw new Error("WhatsApp didn't say where it is");
  const { plaintext } = await new WaMediaTransferClient().downloadAndDecryptStream({
    ...{ directPath, mediaType: "history", mediaKey, fileSha256, fileEncSha256, signal },
  });
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of plaintext) {
    parts.push(part);
    size += part.length;
    if (size > MOST_BYTES) throw new Error(TOO_LARGE);
  }
  return Buffer.concat(parts);
}
const TOO_LARGE = "It is larger than this app can take in";

/** Where the field that begins at `at` ends. Null: that isn't here yet. */
function endOf(file: Buffer, at: number): number | null {
  const number = (from: number): [value: number, end: number] | null => {
    let [value, by] = [0, 1];
    for (let i = from; i < file.length; i++) {
      const byte = file[i] ?? 0;
      value += (byte & 127) * by;
      by *= 128;
      if (byte < 128) return [value, i + 1];
    }
    return null;
  };
  const tag = number(at);
  if (!tag) return null;
  const wire = tag[0] & 7;
  if (wire === 1 || wire === 5) return tag[1] + (wire === 1 ? 8 : 4);
  const its = number(tag[1]);
  return its && (wire === 2 ? its[1] + its[0] : its[1]);
}

/** The file field by field, so that no more of it is unpacked at once than one of them. */
async function* partsOf(file: Buffer): AsyncGenerator<Part> {
  const unzip = createUnzip({ chunkSize: 262_144 });
  pipeline(Readable.from([file]), unzip, () => {});
  let [have, size, need]: [Buffer[], number, number] = [[], 0, 1];
  for await (const some of unzip as AsyncIterable<Buffer>) {
    have.push(some);
    size += some.length;
    if (size < need) continue;
    const here = Buffer.concat(have);
    let at = 0;
    for (;;) {
      const end = endOf(here, at);
      need = end === null ? here.length - at + 1 : end - at;
      if (need > MOST_BYTES) throw new Error(TOO_LARGE);
      if (end === null || end > here.length) break;
      yield proto.HistorySync.decode(here.subarray(at, end));
      at = end;
    }
    [have, size] = [[here.subarray(at)], here.length - at];
  }
  if (size > 0) throw new Error("It ended too soon");
}

/** Where what is learnt of the library's own goes: it is needed to write to whom it is about. */
export interface Learns {
  tokens(records: { jid: string; tcToken?: Uint8Array; nctSalt?: Uint8Array; updatedAtMs: number }[]): Promise<void>;
  /** Resolves once what was given is in the tables. */
  kept(): Promise<void>;
}
type Whom = { own: (string | null)[]; phone: string; pairedAt: Date };

/** Takes in one file of it. Twice is the same as once. */
async function takeIn(ctx: Ctx, file: Buffer, whose: Whom, learns: Learns, signal: AbortSignal) {
  const { own, phone, pairedAt } = whose;
  const names = new Map<string, string>();
  const now = Date.now();
  let messages: NewMessage[] = [];
  const keep = async () => {
    for (const some of inPartsOf(AT_ONCE, messages).flatMap((part) => inWeightOf(WEIGHT, part))) {
      signal.throwIfAborted();
      const far = some.flatMap(({ wamid, mine }) =>
        mine ? [{ wamid, tag: null, state: mine, problem: mine === "failed" ? "WhatsApp refused it" : null }] : [],
      );
      await ctx.sql.batch([...keeping(some), ...keepingStatuses(far)]);
    }
    messages = [];
  };
  for await (const { conversations, pushnames, phoneNumberToLidMappings, nctSalt } of partsOf(file)) {
    signal.throwIfAborted();
    if (nctSalt?.length) await learns.tokens([{ jid: SALT, nctSalt: nctSalt.slice(), updatedAtMs: now }]);
    for (const { id, pushname } of pushnames ?? []) if (id && pushname) names.set(id, kept(pushname));
    const both = (phoneNumberToLidMappings ?? []).map(({ pnJid, lidJid }) => ({
      number: digitsOf(pnJid),
      lid: lidOf(lidJid),
    }));
    if (both.length > 0) await ctx.sql.batch(acquainting(both));
    for (const { id, pnJid, lidJid, displayName, name, messages: its, tcToken } of conversations ?? []) {
      if (id && tcToken?.length) await learns.tokens([{ jid: id, tcToken: tcToken.slice(), updatedAtMs: now }]);
      const whom = personOf(own, id, pnJid, lidJid);
      if (!whom) continue;
      const called = kept(displayName || name || "") || null;
      for (const { message: one } of its ?? []) {
        const said = one?.message && one.key?.id ? read(one.message) : null;
        if (!said || !one?.key?.id) continue;
        const { fromMe } = one.key;
        const at = new Date(Number(one.messageTimestamp ?? 0) * 1000);
        messages.push({
          ...{ ...whom, ...said, wamid: one.key.id, at: at.toISOString(), way: "phone", phone, old: at < pairedAt },
          ...{
            name: called ?? ((!fromMe && kept(one.pushName ?? "")) || null),
            mine: fromMe ? farOf(one.status) : null,
          },
          ...{ theirs: !fromMe, asks: said.asks && !fromMe },
        });
      }
      if (messages.length >= AT_ONCE) await keep();
    }
  }
  await keep();
  for (const some of inPartsOf(500, [...names]))
    await ctx.sql.exec(
      `update conversations c set name = n.name from jsonb_to_recordset($1::jsonb) as n (number text, lid text, name text)
      where c.name is null and (c.number = n.number or c.lid = n.lid)`,
      JSON.stringify(some.map(([jid, name]) => ({ number: digitsOf(jid), lid: lidOf(jid), name }))),
    );
}

/** Takes in what is there and not done yet, one after another. True: something is left for a later try. */
export async function takeInHistory(ctx: Ctx, phone: string, whom: Whom, learns: Learns, signal: AbortSignal) {
  while (!signal.aborted) {
    const { rows } = await ctx.sql.exec<{ id: string; notice: string }>(
      `select id, notice from phone_history where phone = $1 and done_at is null and tries < ${HISTORY_TRIES}
      order by tries, came_at limit 1`,
      phone,
    );
    const [one] = rows;
    if (!one) break;
    let problem: string | null = null;
    try {
      const notice = proto.Message.HistorySyncNotification.decode(Buffer.from(one.notice, "base64"));
      await takeIn(ctx, await packed(notice, signal), whom, learns, signal);
      await learns.kept();
      signal.throwIfAborted();
    } catch (error) {
      // Cut off, which says nothing of the file: the next copy begins it anew.
      if (signal.aborted) return true;
      problem = (error as Error).message.replace(/https?:\S+/g, "WhatsApp's address").slice(0, 300);
      console.warn("a part of the history wasn't taken in", problem);
    }
    await ctx.sql.exec(
      `update phone_history set problem = $3, tries = tries + 1, notice = case when $3::text is null then '' else notice end,
        done_at = case when $3::text is null then now() end where phone = $1 and id = $2`,
      ...[phone, one.id, problem],
    );
    if (problem) return true;
  }
  return false;
}
