/** What Meta's calls to the webhook say, made into rows. A call may come twice, late, and before the one it is about. */
import { AppError, type Ctx, z } from "@agenteschat/app";
import { tellDuty } from "./duty";
import { startFetching } from "./fetching";
import { KINDS, type Kind, nameOf } from "./media";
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
export const INSTEAD: Record<string, string> = { location: "a place", contacts: "a contact" };
/** Meta couldn't take the file itself: it is over 100 MB, most of the time. */
const NOT_HANDED_OVER = 131052;

/** A name from outside as one that a path can end in: it leads to no other folder, and keeps its ending. */
export function safeName(name: string): string {
  const plain = [...name.toWellFormed().replace(/[/\\\p{Cc}]/gu, "_")];
  const letters = plain.length > 100 ? [...plain.slice(0, 80), "…", ...plain.slice(-15)] : plain;
  const safe = letters.join("").trim();
  return /^\.*$/.test(safe) ? "file" : safe;
}

type Said = z.infer<typeof Message>;
/** What came with a message, to be fetched from Meta. */
function fileOf(one: Said): { kind: Kind; name: string; metaId: string; caption: string } | null {
  for (const kind of KINDS) {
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
export const kept = (text: string) => text.replaceAll("\0", "").toWellFormed();

export const inPartsOf = <T>(size: number, list: T[]) =>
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
      .map((one): NewMessage => {
        const person = one.from_user_id ?? one.from ?? "";
        const file = fileOf(one);
        const contact = contacts.find(({ user_id, wa_id }) => user_id === person || (wa_id && wa_id === one.from));
        return {
          ...{ person, number: one.from ?? contact?.wa_id ?? null, name: kept(contact?.profile?.name ?? "") || null },
          ...{
            wamid: one.id,
            at: new Date(Number(one.timestamp) * 1000).toISOString(),
            body: kept(file ? file.caption : wordsOf(one)),
            way: "meta",
          },
          ...{ kind: file?.kind, file: file?.name, metaId: file?.metaId },
          // What WhatsApp itself says of a person isn't theirs, and a reaction waits for no answer.
          ...{ theirs: one.type !== "system", asks: one.type !== "system" && one.type !== "reaction" },
        };
      }),
  );
  const statuses = values.flatMap(({ statuses }) => statuses.flatMap((one) => read(Status, one)));
  for (const some of inPartsOf(50, messages)) await ctx.sql.batch(keeping(some));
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

/** By Meta's API, or by a paired phone. */
export type Way = "meta" | "phone";

/** One message as a row, whichever way it came. */
export interface NewMessage {
  /** Who the conversation is with, as this way calls them. The same person may be known by one of the other two. */
  person: string;
  number: string | null;
  lid?: string | null;
  /** Where the phone's connection writes to them. */
  jid?: string | null;
  /** The number of the paired phone it came by. */
  phone?: string;
  name: string | null;
  wamid: string;
  at: string;
  body: string;
  way: Way;
  /** An answer that somebody wrote on the phone itself, and how far it came. */
  mine?: "sent" | "failed" | "delivered" | "read" | null;
  /** From before the number was paired: nobody waits for an answer to it. */
  old?: boolean;
  theirs: boolean;
  asks: boolean;
  kind?: Kind;
  file?: string;
  metaId?: string;
  source?: string;
}
type Statement = [string, ...unknown[]];

const NEW = `jsonb_to_recordset($1::jsonb) as m (person text, number text, lid text, jid text, phone text, name text,
  wamid text, at timestamptz, body text, way way, mine standing, old boolean, theirs boolean, asks boolean, kind text, file text,
  "metaId" text, source text, nth int)
  -- Whom the inbox knows by another of their names already.
  cross join lateral (select coalesce(
    (select person from conversations where person = m.person),
    (select person from conversations where lid = m.lid limit 1),
    (select person from conversations where number = m.number order by last_at desc limit 1), m.person) as its) known`;

/** What people wrote, kept in one transaction. One that is there already changes nothing. */
export function keeping(messages: NewMessage[]): Statement[] {
  if (messages.length === 0) return [];
  // One that brings a person's other name alone, beside one that brings both.
  const numbers = new Map(messages.flatMap(({ lid, number }) => (lid && number ? [[lid, number]] : [])));
  const known = messages.map((one) => {
    const number = one.number ?? (one.lid && numbers.get(one.lid));
    return number && !one.number ? { ...one, number, person: number } : one;
  });
  // WhatsApp counts in seconds: of two written in the same one, the order they came in is all there is.
  const given = JSON.stringify(known.map((one, nth) => ({ old: false, ...one, nth })));
  const newest = (what: string) =>
    `(array_agg(${what} order by at desc, nth desc) filter (where ${what} is not null))[1]`;
  return [
    ...acquainting(messages),
    [
      `insert into conversations (person, number, lid, jid, phone, name, way, last_at)
      select its, ${newest("number")}, ${newest("lid")}, ${newest("jid")}, ${newest("phone")}, ${newest("name")},
        ${newest("way")}, max(at)
      from ${NEW} group by its
      on conflict (person) do update set
        name = case when excluded.last_at >= conversations.last_at then coalesce(excluded.name, conversations.name)
          else coalesce(conversations.name, excluded.name) end,
        way = case when excluded.last_at >= conversations.last_at then excluded.way else conversations.way end,
        number = coalesce(excluded.number, conversations.number), lid = coalesce(excluded.lid, conversations.lid),
        jid = case when excluded.last_at >= conversations.last_at then coalesce(excluded.jid, conversations.jid)
          else coalesce(conversations.jid, excluded.jid) end,
        phone = case when excluded.last_at >= conversations.last_at then coalesce(excluded.phone, conversations.phone)
          else coalesce(conversations.phone, excluded.phone) end`,
      given,
    ],
    // One that was among those of the time before, and comes by itself as well, is new after all.
    [
      `with come as (
        insert into messages (conversation, incoming, body, at, wamid, way, old, state, by_name)
        select c.id, m.mine is null, m.body, m.at, m.wamid, m.way, m.old, m.mine,
          case when m.mine is not null then 'On the phone' end
        from ${NEW} join conversations c on c.person = its
        order by m.at, m.nth
        on conflict (wamid) do update set old = false where messages.old and not excluded.old
        returning id, conversation, wamid
      ), news as (
        select come.conversation, max(m.at) as at, max(m.at) filter (where m.theirs) as wrote_at,
          max(come.id) filter (where m.asks and not m.old) as asked
        from come join ${NEW} on m.wamid = come.wamid group by come.conversation
      )
      update conversations c set last_at = greatest(c.last_at, news.at), wrote_at = greatest(c.wrote_at, news.wrote_at),
        asked = greatest(c.asked, news.asked)
      from news where c.id = news.conversation`,
      given,
    ],
    // Written on the phone, an answer is one to all that came before it was written, in whatever order they got here.
    [
      `update conversations c set answered = greatest(c.answered, coalesce((select min(id) - 1 from messages
        where conversation = c.id and incoming and not old and at > last.at), last.id))
      from (
        select distinct on (k.conversation) k.conversation, k.at, k.id from ${NEW} join messages k on k.wamid = m.wamid
        where m.mine is not null and not m.old order by k.conversation, k.at desc, k.id desc
      ) last where c.id = last.conversation`,
      given,
    ],
    [
      `insert into media (message, kind, name, meta_id, source, problem)
      select k.id, m.kind, m.file, m."metaId", m.source, case when m.old then '${FROM_BEFORE}' end
      from ${NEW} join messages k on k.wamid = m.wamid
      where m.kind is not null on conflict do nothing`,
      given,
    ],
  ];
}
const FROM_BEFORE = "It is from before the number was paired, and comes only when somebody fetches it";

/**
 * Two names of one person, learnt together: what was said under the second goes to the conversation under the first. One that
 * waited for an answer goes on waiting, also where the other was answered later.
 */
export function acquainting(both: { number: string | null; lid?: string | null }[]): Statement[] {
  const pairs = both.filter(({ number, lid }) => number && lid).map(({ number, lid }) => ({ number, lid }));
  if (pairs.length === 0) return [];
  const given = JSON.stringify(pairs);
  const waited = (which: string) => `case when ${which}.asked > ${which}.answered then ${which}.asked - 1 end`;
  return [
    [
      // In one statement: each part of it reads the conversations as they were before the others.
      `with pairs as (select * from jsonb_to_recordset($1::jsonb) as p (number text, lid text)),
      found as (
        select distinct on (b.id) a.id as kept, b.id as gone, p.lid, b.asked, b.answered, b.last_at, b.wrote_at, b.jid, b.phone,
          b.name, b.has_person, b.has_name
        from pairs p join conversations b on b.lid = p.lid join conversations a on a.number = p.number and a.id <> b.id
        where b.number is distinct from a.number or a.id < b.id order by b.id, a.last_at desc
      ),
      -- One at a time where three meet: what is left is joined as its next message comes.
      two as (select * from found where kept not in (select gone from found)),
      one as (select distinct on (kept) * from two order by kept, last_at desc),
      moved as (update messages m set conversation = one.kept from one where m.conversation = one.gone),
      -- Nobody is in it any more, and nothing waits: the list leaves it out.
      emptied as (
        update conversations c set person = 'joined:' || c.id, number = null, lid = null, asked = 0, answered = 0,
          has_person = null, has_name = null
        from one where c.id = one.gone
      )
      update conversations c set lid = one.lid, asked = greatest(c.asked, one.asked),
        answered = least(greatest(c.answered, one.answered), ${waited("c")}, ${waited("one")}),
        last_at = greatest(c.last_at, one.last_at), wrote_at = greatest(c.wrote_at, one.wrote_at),
        way = case when one.last_at > c.last_at then (select way from conversations where id = one.gone) else c.way end,
        jid = coalesce(case when one.last_at > c.last_at then one.jid end, c.jid, one.jid),
        phone = coalesce(case when one.last_at > c.last_at then one.phone end, c.phone, one.phone),
        name = coalesce(c.name, one.name),
        has_person = coalesce(c.has_person, one.has_person),
        has_name = case when c.has_person is null then one.has_name else c.has_name end
      from one where c.id = one.kept`,
      given,
    ],
    [
      `update conversations c set number = p.number,
        person = case when c.person = p.lid || '@lid' then p.number else c.person end
      from (select distinct on (lid) * from jsonb_to_recordset($1::jsonb) as p (number text, lid text)) p
      where c.lid = p.lid and c.number is null
        and not exists (select 1 from conversations where number = p.number or person = p.number)`,
      given,
    ],
  ];
}

const FURTHER = ["sent", "failed", "delivered", "read"];

/** How far an answer came: by WhatsApp's id of it, or by the tag the app sent with it. */
export interface NewStatus {
  wamid: string;
  tag: string | null;
  state: string;
  problem: string | null;
}
/** As one statement. Words on it arrive late and in any order: an earlier one changes nothing. */
export function keepingStatuses(all: NewStatus[]): Statement[] {
  const furthest = new Map<string, NewStatus>();
  for (const one of all) {
    const known = furthest.get(one.wamid);
    if (!FURTHER.includes(one.state) || (known && FURTHER.indexOf(known.state) >= FURTHER.indexOf(one.state))) continue;
    furthest.set(one.wamid, one);
  }
  if (furthest.size === 0) return [];
  return [
    [
      // By the tag too: the first word on an answer may come before Meta told the app its id.
      `update messages m set state = s.state, problem = s.problem, wamid = coalesce(m.wamid, s.wamid)
      from jsonb_to_recordset($1::jsonb) as s (wamid text, tag text, state standing, problem text)
      where not m.incoming and (m.tag = s.tag or m.wamid = s.wamid) and m.state < s.state`,
      JSON.stringify([...furthest.values()]),
    ],
  ];
}

async function keepStatuses(ctx: Ctx, all: z.infer<typeof Status>[]) {
  const said = all.map(({ id: wamid, status, biz_opaque_callback_data: tag = null, errors }): NewStatus => {
    const [error] = errors;
    const why = error && `${error.error_data?.details ?? error.title ?? "Meta gave no reason"} (error ${error.code})`;
    const problem = status === "failed" ? kept(why ?? "Meta gave no reason") : null;
    // Of a voice message: they listened to it.
    return { wamid, tag, state: status === "played" ? "read" : status, problem };
  });
  const statements = keepingStatuses(said);
  if (statements.length === 0) return;
  await ctx.sql.batch(statements);
  await tellWriters(
    ctx,
    "m.wamid = any($1)",
    said.map(({ wamid }) => wamid),
  );
}
