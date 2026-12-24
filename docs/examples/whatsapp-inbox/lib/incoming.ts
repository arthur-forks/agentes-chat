/** What Meta's calls to the webhook say, made into rows. A call may come twice, late, and before the one it is about. */
import { AppError, type Ctx, z } from "@agenteschat/app";
import { tellOfFailed } from "./outgoing";

const Update = z.object({
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() })) })),
});
const Value = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  contacts: z
    .array(
      z.object({
        profile: z.object({ name: z.string().optional() }).optional(),
        wa_id: z.string().optional(),
        user_id: z.string().optional(),
      }),
    )
    .default([]),
  messages: z.array(z.unknown()).default([]),
  statuses: z.array(z.unknown()).default([]),
});
const seconds = z.string().regex(/^\d{1,11}$/);
/** What a message says beside who sent it. Nothing in it that this app doesn't know keeps the message out. */
const Media = z.object({ caption: z.string().optional() }).optional().catch(undefined);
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
    document: Media,
    reaction: z.object({ emoji: z.string().optional() }).optional().catch(undefined),
    system: z.object({ body: z.string().optional() }).optional().catch(undefined),
  })
  .refine((one) => one.from_user_id || one.from);
const Status = z.object({
  id: z.string().min(1),
  status: z.string(),
  biz_opaque_callback_data: z.string().optional(),
  errors: z
    .array(
      z.object({
        code: z.number(),
        title: z.string().optional(),
        error_data: z.object({ details: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

/** What the inbox says in the place of what it can't show. */
const INSTEAD: Record<string, string> = {
  image: "a picture",
  video: "a video",
  audio: "a voice message or a sound",
  document: "a file",
  sticker: "a sticker",
  location: "a place",
  contacts: "a contact",
};
function wordsOf({ type, text, system, reaction, ...one }: z.infer<typeof Message>): string {
  if (text) return text.body;
  if (type === "system") return `[WhatsApp: ${system?.body ?? "something about this person changed"}]`;
  if (type === "reaction") return reaction?.emoji ? `[Reacted with ${reaction.emoji}]` : "[Took a reaction back]";
  const caption = one.image?.caption ?? one.video?.caption ?? one.document?.caption;
  const instead = `[Sent ${INSTEAD[type] ?? "something"} that this inbox can't show]`;
  return caption ? `${instead}\n${caption}` : instead;
}
/** PostgreSQL keeps no NUL, nor half an emoji. */
const kept = (text: string) => text.replaceAll("\0", "").toWellFormed();

const some = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, at) => list.slice(at * size, (at + 1) * size));

export async function receive(ctx: Ctx, payload: unknown): Promise<void> {
  const { phone_number_id } = await ctx.accounts.meta.get();
  const values = Update.parse(payload)
    .entry.flatMap(({ changes }) => changes)
    .filter(({ field }) => field === "messages")
    .map(({ value }) => Value.parse(value))
    // One Meta app may serve several numbers, and its own test button writes of one that isn't there.
    .filter(({ metadata }) => metadata.phone_number_id === phone_number_id);

  let odd = 0;
  const read = <T>(schema: z.ZodType<T>, one: unknown): T[] => {
    const { success, data } = schema.safeParse(one);
    if (!success) odd++;
    return success ? [data] : [];
  };
  const messages = values.flatMap(({ contacts, messages }) =>
    messages
      .flatMap((one) => read(Message, one))
      .filter(({ group_id }) => !group_id)
      .map((one) => {
        const person = one.from_user_id ?? one.from;
        const contact = contacts.find(({ user_id, wa_id }) => user_id === person || (wa_id && wa_id === one.from));
        return {
          ...{ person, number: one.from ?? contact?.wa_id ?? null, name: kept(contact?.profile?.name ?? "") || null },
          ...{ wamid: one.id, at: new Date(Number(one.timestamp) * 1000).toISOString(), body: kept(wordsOf(one)) },
          // What WhatsApp itself says of a person isn't theirs, and a reaction waits for no answer.
          ...{ theirs: one.type !== "system", asks: one.type !== "system" && one.type !== "reaction" },
        };
      }),
  );
  for (const batch of some(messages, 50)) await keepMessages(ctx, batch);
  for (const batch of some(
    values.flatMap(({ statuses }) => statuses.flatMap((one) => read(Status, one))),
    500,
  ))
    await keepStatuses(ctx, batch);

  // Last, so that the rest of the call is kept. It is tried again and then stays with the webhook, for a person to see.
  if (odd > 0)
    throw new AppError(
      "not_understood",
      `${odd} things in this call have a shape this app doesn't know. The rest of it was kept.`,
    );
}

type NewMessage = { person: string | undefined; wamid: string; at: string };

const keepMessages = (ctx: Ctx, messages: NewMessage[]) => {
  const rows = `jsonb_to_recordset($1::jsonb) as m (person text, number text, name text, wamid text, at timestamptz,
    body text, theirs boolean, asks boolean, nth int)`;
  // Meta counts in seconds: of two written in the same one, the order they came in is all there is.
  const given = JSON.stringify(messages.map((one, nth) => ({ ...one, nth })));
  return ctx.sql.batch([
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
        order by m.at, m.nth on conflict (wamid) do nothing returning conversation, wamid
      ), news as (
        select come.conversation, max(m.at) as at, max(m.at) filter (where m.theirs) as wrote_at, bool_or(m.asks) as asks
        from come join ${rows} on m.wamid = come.wamid group by come.conversation
      )
      update conversations c set last_at = greatest(c.last_at, news.at), wrote_at = greatest(c.wrote_at, news.wrote_at),
        waiting = c.waiting or news.asks
      from news where c.id = news.conversation`,
      given,
    ],
  ]);
};

const FURTHER = ["sent", "failed", "delivered", "read"];

async function keepStatuses(ctx: Ctx, all: z.infer<typeof Status>[]) {
  const furthest = new Map<string, { wamid: string; tag: string | null; state: string; problem: string | null }>();
  for (const { id: wamid, status, biz_opaque_callback_data: tag = null, errors } of all) {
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
    `with moved as (
      update messages m set state = s.state, problem = s.problem, wamid = coalesce(m.wamid, s.wamid)
      from jsonb_to_recordset($1::jsonb) as s (wamid text, tag text, state standing, problem text)
      where not m.incoming and (m.tag = s.tag or m.wamid = s.wamid) and m.state < s.state
      returning m.conversation, m.state
    )
    update conversations set waiting = true where id in (select conversation from moved where state = 'failed')`,
    JSON.stringify([...furthest.values()]),
  );
  const failed = [...furthest.values()].filter(({ state }) => state === "failed").map(({ wamid }) => wamid);
  if (failed.length > 0) await tellOfFailed(ctx, "wamid = any($1)", failed);
}
