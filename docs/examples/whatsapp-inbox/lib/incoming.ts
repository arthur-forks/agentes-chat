/** What Meta's calls to the webhook say, made into rows. A call may come twice, late, and before the one it is about. */
import { AppError, type Ctx, z } from "@agenteschat/app";
import { tellDuty } from "./duty";
import { startFetching } from "./fetching";
import { type Kind, nameOf } from "./media";
import { tellWriters } from "./outgoing";

// Each part is read by itself, so that one this app doesn't know costs none of the others.
const Update = z.object({ entry: z.array(z.object({ changes: z.array(z.unknown()) })) });
const Change = z.object({ field: z.string(), value: z.unknown() });
const Value = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  messages: z.array(z.unknown()).default([]),
  statuses: z.array(z.unknown()).default([]),
  // They only add a name.
  contacts: z
    .array(
      z
        .object({
          profile: z.object({ name: z.string().optional() }).optional(),
          wa_id: z.string().optional(),
          user_id: z.string().optional(),
        })
        .catch({}),
    )
    .catch([]),
});
const seconds = z.string().regex(/^\d{1,11}$/);
/** What a message says beside who sent it. Nothing in it that this app doesn't know keeps the message out. */
const Media = z
  .object({
    id: z.string().min(1),
    mime_type: z.string().default(""),
    caption: z.string().optional(),
    filename: z.string().optional(),
  })
  .optional()
  .catch(undefined);
const Faults = z.array(
  z.object({
    code: z.number(),
    title: z.string().optional(),
    error_data: z.object({ details: z.string().optional() }).optional(),
  }),
);
const Message = z
  .object({
    id: z.string().min(1),
    from: z.string().optional(),
    from_user_id: z.string().optional(),
    group_id: z.string().optional(),
    timestamp: seconds,
    type: z.string(),
    text: z.object({ body: z.string() }).optional().catch(undefined),
    image: Media,
    video: Media,
    audio: Media,
    document: Media,
    sticker: Media,
    errors: Faults.catch([]).default([]),
    reaction: z.object({ emoji: z.string().optional() }).optional().catch(undefined),
    system: z.object({ body: z.string().optional() }).optional().catch(undefined),
  })
  .refine((one) => one.from_user_id || one.from);
const Status = z.object({
  id: z.string().min(1),
  status: z.string(),
  biz_opaque_callback_data: z.string().optional(),
  errors: Faults.catch([]),
});

/** What the inbox says in the place of what it can't show. */
const INSTEAD: Record<string, string> = { location: "a place", contacts: "a contact" };
/** Meta couldn't take the file itself: it is over 100 MB, most of the time. */
const NOT_HANDED_OVER = 131052;

/** A name from outside as one that a path can end in: it leads to no other folder, and keeps its ending. */
function safeName(name: string): string {
  const plain = [...name.toWellFormed().replace(/[/\\\p{Cc}]/gu, "_")];
  const letters = plain.length > 100 ? [...plain.slice(0, 80), "…", ...plain.slice(-15)] : plain;
  const safe = letters.join("").trim();
  return /^\.*$/.test(safe) ? "file" : safe;
}

type Said = z.infer<typeof Message>;
/** What came with a message, to be fetched from Meta. */
function fileOf(one: Said): { kind: Kind; name: string; metaId: string; caption: string } | null {
  for (const kind of ["image", "video", "audio", "document", "sticker"] as const) {
    const its = one.type === kind ? one[kind] : undefined;
    if (!its) continue;
    const { id: metaId, mime_type, filename, caption = "" } = its;
    return { kind, name: safeName(filename || nameOf(kind, mime_type)), metaId, caption };
  }
  return null;
}
function wordsOf({ type, text, system, reaction, errors }: Said): string {
  if (text) return text.body;
  if (type === "system") return `[WhatsApp: ${system?.body ?? "something about this person changed"}]`;
  if (type === "reaction") return reaction?.emoji ? `[Reacted with ${reaction.emoji}]` : "[Took a reaction back]";
  const lost = errors.find(({ code }) => code === NOT_HANDED_OVER);
  if (lost)
    return `[Sent a file that WhatsApp couldn't pass on: ${lost.error_data?.details ?? lost.title ?? "no reason given"}]`;
  return `[Sent ${INSTEAD[type] ?? "something"} that this inbox can't show]`;
}
/** PostgreSQL keeps no NUL, nor half an emoji. */
const kept = (text: string) => text.replaceAll("\0", "").toWellFormed();

const inPartsOf = <T>(size: number, list: T[]) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, at) => list.slice(at * size, (at + 1) * size));

/** The number whose messages are the inbox's: the one turned on last, also while its token is over. */
async function ourNumber(ctx: Ctx): Promise<string> {
  const { rows } = await ctx.sql.exec<{ id: string }>(
    "select phone_number_id as id from setup order by on_since desc limit 1",
  );
  return rows[0]?.id ?? (await ctx.accounts.number.get()).phone_number_id;
}

export async function receive(ctx: Ctx, payload: unknown): Promise<void> {
  const ours = await ourNumber(ctx);
  let odd = 0;
  const read = <T>(schema: z.ZodType<T>, one: unknown): T[] => {
    const { success, data } = schema.safeParse(one);
    if (!success) odd++;
    return success ? [data] : [];
  };
  const values = read(Update, payload)
    .flatMap(({ entry }) => entry.flatMap(({ changes }) => changes))
    .flatMap((change) => read(Change, change))
    .filter(({ field }) => field === "messages")
    .flatMap(({ value }) => read(Value, value))
    // One Meta app may serve several numbers, and its own test button writes of one that isn't there.
    .filter(({ metadata }) => metadata.phone_number_id === ours);

  const messages = values.flatMap(({ contacts, messages }) =>
    messages
      .flatMap((one) => read(Message, one))
      .filter(({ group_id }) => !group_id)
      .map((one) => {
        const person = one.from_user_id ?? one.from;
        const file = fileOf(one);
        const contact = contacts.find(({ user_id, wa_id }) => user_id === person || (wa_id && wa_id === one.from));
        return {
          ...{ person, number: one.from ?? contact?.wa_id ?? null, name: kept(contact?.profile?.name ?? "") || null },
          ...{
            wamid: one.id,
            at: new Date(Number(one.timestamp) * 1000).toISOString(),
            body: kept(file ? file.caption : wordsOf(one)),
          },
          ...{ kind: file?.kind, file: file?.name, metaId: file?.metaId },
          // What WhatsApp itself says of a person isn't theirs, and a reaction waits for no answer.
          ...{ theirs: one.type !== "system", asks: one.type !== "system" && one.type !== "reaction" },
        };
      }),
  );
  const statuses = values.flatMap(({ statuses }) => statuses.flatMap((one) => read(Status, one)));
  for (const some of inPartsOf(50, messages)) await keepMessages(ctx, some);
  for (const some of inPartsOf(500, statuses)) await keepStatuses(ctx, some);
  // Each does what isn't done yet, so a call that comes twice, or broke off before here, is no matter.
  if (messages.some(({ metaId }) => metaId))
    await startFetching(
      ctx,
      messages.map(({ wamid }) => wamid),
    );
  if (messages.length + statuses.length > 0) await tellDuty(ctx);

  // Last, so that the rest of the call is kept. It is tried again and then stays with the webhook, for a person to see.
  if (odd > 0)
    throw new AppError(
      "not_understood",
      `${odd} things in this call have a shape this app doesn't know. The rest of it was kept.`,
    );
}

type NewMessage = { person: string | undefined; wamid: string; at: string };

const keepMessages = async (ctx: Ctx, messages: NewMessage[]) => {
  const rows = `jsonb_to_recordset($1::jsonb) as m (person text, number text, name text, wamid text, at timestamptz,
    body text, theirs boolean, asks boolean, kind text, file text, "metaId" text, nth int)`;
  // Meta counts in seconds: of two written in the same one, the order they came in is all there is.
  const given = JSON.stringify(messages.map((one, nth) => ({ ...one, nth })));
  await ctx.sql.batch([
    [
      `insert into conversations (person, number, name, last_at)
      select distinct on (person) person, number, name, at from ${rows} order by person, at desc, nth desc
      on conflict (person) do update set
        name = case when excluded.last_at >= conversations.last_at then coalesce(excluded.name, conversations.name)
          else coalesce(conversations.name, excluded.name) end,
        number = coalesce(excluded.number, conversations.number)`,
      given,
    ],
    // One that is there already is left as it is, and changes nothing about its conversation either.
    [
      `with come as (
        insert into messages (conversation, incoming, body, at, wamid)
        select c.id, true, m.body, m.at, m.wamid from ${rows} join conversations c on c.person = m.person
        order by m.at, m.nth on conflict (wamid) do nothing returning id, conversation, wamid
      ), news as (
        select come.conversation, max(m.at) as at, max(m.at) filter (where m.theirs) as wrote_at, max(come.id) filter (where m.asks) as asked
        from come join ${rows} on m.wamid = come.wamid group by come.conversation
      )
      update conversations c set last_at = greatest(c.last_at, news.at), wrote_at = greatest(c.wrote_at, news.wrote_at),
        asked = greatest(c.asked, news.asked)
      from news where c.id = news.conversation`,
      given,
    ],
    [
      `insert into media (message, kind, name, meta_id)
      select k.id, m.kind, m.file, m."metaId" from ${rows} join messages k on k.wamid = m.wamid and k.incoming
      where m."metaId" is not null on conflict do nothing`,
      given,
    ],
  ]);
};

const FURTHER = ["sent", "failed", "delivered", "read"];

async function keepStatuses(ctx: Ctx, all: z.infer<typeof Status>[]) {
  const furthest = new Map<string, { wamid: string; tag: string | null; state: string; problem: string | null }>();
  for (const { id: wamid, status: said, biz_opaque_callback_data: tag = null, errors } of all) {
    // Of a voice message: they listened to it.
    const status = said === "played" ? "read" : said;
    const known = furthest.get(wamid);
    if (!FURTHER.includes(status) || (known && FURTHER.indexOf(known.state) >= FURTHER.indexOf(status))) continue;
    const [error] = errors;
    const why = error && `${error.error_data?.details ?? error.title ?? "Meta gave no reason"} (error ${error.code})`;
    const problem = status === "failed" ? kept(why ?? "Meta gave no reason") : null;
    furthest.set(wamid, { wamid, tag, state: status, problem });
  }
  if (furthest.size === 0) return;
  // By the tag the app sent with it: the first word on an answer may come before Meta told the app its id.
  await ctx.sql.exec(
    `update messages m set state = s.state, problem = s.problem, wamid = coalesce(m.wamid, s.wamid)
    from jsonb_to_recordset($1::jsonb) as s (wamid text, tag text, state standing, problem text)
    where not m.incoming and (m.tag = s.tag or m.wamid = s.wamid) and m.state < s.state`,
    JSON.stringify([...furthest.values()]),
  );
  await tellWriters(ctx, "m.wamid = any($1)", [...furthest.keys()]);
}
