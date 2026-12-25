/**
 * What WhatsApp gives of the time before a number was paired: files of it, in any order, some of them more than once. Where
 * each is was kept with the keys that opened the message about it, so whatever cuts this off, it is done again from there.
 */
import { once } from "node:events";
import { pipeline, Readable } from "node:stream";
import { createUnzip } from "node:zlib";
import type { Ctx } from "@agenteschat/app";
import { WaMediaTransferClient } from "zapo-js/media";
import { type Proto, proto } from "zapo-js/proto";
import { acquainting, inPartsOf, keeping, keepingStatuses, kept, type NewMessage } from "../incoming";
import { HISTORY_TRIES } from "../limits";
import { digitsOf, lidOf, personOf, read } from "./reading";

/** What one such file may hold unpacked: all of the app's code shares its memory. */
const MOST_BYTES = 96_000_000;
/** Messages in one transaction: a hundred long ones still fit. */
const AT_ONCE = 100;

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

async function unpacked(notice: Proto.Message.IHistorySyncNotification, signal: AbortSignal): Promise<Buffer> {
  const { directPath, mediaKey, fileSha256, fileEncSha256, initialHistBootstrapInlinePayload: inline } = notice;
  let packed: Readable;
  if (inline?.length) packed = Readable.from([Buffer.from(inline)]);
  else if (directPath && mediaKey && fileSha256 && fileEncSha256)
    packed = (
      await new WaMediaTransferClient().downloadAndDecryptStream({
        ...{ directPath, mediaType: "history", mediaKey, fileSha256, fileEncSha256, signal },
      })
    ).plaintext;
  else throw new Error("WhatsApp didn't say where it is");
  const unzip = createUnzip();
  pipeline(packed, unzip, () => {});
  const parts: Buffer[] = [];
  let size = 0;
  unzip.on("data", (part: Buffer) => {
    parts.push(part);
    size += part.length;
    if (size > MOST_BYTES) unzip.destroy(new Error("It is larger than this app can take in"));
  });
  await once(unzip, "end");
  return Buffer.concat(parts);
}

/** The file field by field, so that it is never there twice. */
function* partsOf(file: Buffer): Generator<Part> {
  const number = (at: number): [number, number] => {
    let [value, by] = [0, 1];
    for (;;) {
      const byte = file[at++] ?? 0;
      value += (byte & 127) * by;
      by *= 128;
      if (byte < 128) return [value, at];
    }
  };
  for (let at = 0; at < file.length; ) {
    const from = at;
    const [tag, after] = number(at);
    const wire = tag & 7;
    if (wire === 2) {
      const [size, body] = number(after);
      at = body + size;
    } else if (wire === 0) [, at] = number(after);
    else at = after + (wire === 1 ? 8 : 4);
    yield proto.HistorySync.decode(file.subarray(from, at));
  }
}

/** Where what is learnt of the library's own goes: it is needed to write to whom it is about. */
export interface Learns {
  tokens(records: { jid: string; tcToken?: Uint8Array; nctSalt?: Uint8Array; updatedAtMs: number }[]): Promise<void>;
}
type Whom = { own: (string | null)[]; pairedAt: Date };

/** Takes in one file of it. Twice is the same as once. */
async function takeIn(ctx: Ctx, file: Buffer, { own, pairedAt }: Whom, learns: Learns) {
  const names = new Map<string, string>();
  const now = Date.now();
  let messages: NewMessage[] = [];
  const keep = async () => {
    for (const some of inPartsOf(AT_ONCE, messages)) {
      const far = some.flatMap(({ wamid, mine }) =>
        mine ? [{ wamid, tag: null, state: mine, problem: mine === "failed" ? "WhatsApp refused it" : null }] : [],
      );
      await ctx.sql.batch([...keeping(some), ...keepingStatuses(far)]);
    }
    messages = [];
  };
  for (const { conversations, pushnames, phoneNumberToLidMappings, nctSalt } of partsOf(file)) {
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
          ...{ ...whom, ...said, wamid: one.key.id, at: at.toISOString(), way: "phone", old: at < pairedAt },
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
      await takeIn(ctx, await unpacked(notice, signal), whom, learns);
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
