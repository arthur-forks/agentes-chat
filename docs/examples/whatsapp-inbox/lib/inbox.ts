/** What the team does with the conversations: the tools behind the page, which agents may be given too. */
import { AppError, type Ctx, mutation, query, z } from "@agenteschat/app";
import { TEXT_CHARS, WINDOW } from "./limits";
import { start } from "./outgoing";

const Id = z.string().regex(/^\d{1,18}$/);
const State = z.enum(["sending", "unsure", "sent", "failed", "delivered", "read"]);
const Seen = Id.describe("The id of the newest message you have read. One that came after it still waits.");

const Line = z.object({
  id: Id,
  name: z.string().nullable(),
  number: z.string().nullable(),
  waiting: z.boolean(),
  at: z.string(),
  last: z.string(),
  mine: z.boolean().describe("Whether the last message is the team's"),
  state: State.nullable(),
});
const Message = z.object({
  id: Id,
  incoming: z.boolean(),
  text: z.string(),
  at: z.string(),
  late: z.string().nullable().describe("When it came, where that was long after it was written"),
  state: State.nullable().describe("Of an answer: how far it came"),
  problem: z.string().nullable(),
  by: z.string().nullable(),
  sentAgain: z.boolean(),
});

/** What a page of a conversation may weigh: an answer to a page is at most 256 KB. */
const PAGE_BYTES = 120_000;
const PAGE = 50;

const nobody = () => new AppError("no_such_conversation", "This conversation is not there");
const closed = () =>
  new AppError(
    "window_closed",
    "They last wrote more than 24 hours ago. WhatsApp takes no answer until they write again.",
  );

/** Who answers, as the others read it. */
const authorOf = ({ caller: { agent, person } }: Ctx) => ({
  person: person?.id ?? null,
  name: agent ? (person ? `${agent.name}, for ${person.name}` : agent.name) : (person?.name ?? "The app"),
});

/** Writes an answer down and sets it off. `again`: the one that didn't arrive, whose place this one takes. */
async function put(
  ctx: Ctx,
  { conversation, text, seen, again }: { conversation: string; text: string; seen: string; again?: string },
): Promise<{ id: string } | null> {
  const by = authorOf(ctx);
  const { rows } = await ctx.sql.exec<{ id: string; to: string }>(
    `with open as (
      select id, coalesce(name, number, 'someone') as to_name from conversations
      where id = $1 and wrote_at > now() - $7::interval for update
    ), old as (
      update messages set sent_again = true
      where id = $6 and conversation = (select id from open) and state in ('unsure', 'failed') and not sent_again
      returning id
    ), made as (
      insert into messages (conversation, incoming, body, at, state, by_person, by_name)
      select id, false, $2, now(), 'sending', $4, $5 from open where $6::bigint is null or exists (select 1 from old)
      returning id, conversation, at
    ), turn as (
      update conversations c set last_at = greatest(c.last_at, made.at),
        waiting = exists (select 1 from messages m where m.conversation = c.id and m.incoming and m.id > $3::bigint)
      from made where c.id = made.conversation returning c.id
    )
    select made.id, open.to_name as to from made join open on open.id = made.conversation`,
    ...[conversation, text, seen, by.person, by.name, again ?? null, WINDOW],
  );
  const [made] = rows;
  if (!made) return null;
  // Kept already: should this fail, `leftBehind` sets it off, and nobody is told to write it again.
  await start(ctx, made.id, conversation, made.to).catch((error) =>
    console.warn("an answer waits to be set off", error),
  );
  return { id: made.id };
}

async function whyNot(ctx: Ctx, conversation: string): Promise<AppError> {
  const { rows } = await ctx.sql.exec("select 1 as one from conversations where id = $1", conversation);
  return rows.length === 0 ? nobody() : closed();
}

export const inbox = {
  list: query(
    {
      title: "List conversations",
      description: "The WhatsApp conversations, the newest first, with their last message and whether they wait.",
      input: z.object({
        show: z.enum(["waiting", "all"]).default("all").describe("waiting: only those that wait for an answer"),
        search: z.string().max(200).default("").describe("Part of a name or of a number"),
        limit: z.number().int().min(1).max(400).default(50),
      }),
      output: z.object({
        waiting: z.number().int().describe("How many wait in all"),
        conversations: z.array(Line),
        more: z.boolean(),
      }),
    },
    async (ctx, { show, search, limit }) => {
      const digits = search.replace(/[\s()+.-]/g, "");
      const [count, found] = await ctx.sql.batch([
        ["select count(*)::int as waiting from conversations where waiting"],
        [
          `select c.id, left(c.name, 120) as name, c.number, c.waiting, c.last_at as at,
            left(m.body, 160) as last, not m.incoming as mine, m.state
          from conversations c cross join lateral (
            select body, incoming, state from messages where conversation = c.id order by at desc, id desc limit 1
          ) m
          where (c.waiting or not $1) and ($2 = '' or strpos(lower(c.name), lower($2)) > 0
            or ($3 <> '' and strpos(c.number, $3) > 0))
          order by c.last_at desc, c.id desc limit $4 + 1`,
          ...[show === "waiting", search.trim(), /^\d+$/.test(digits) ? digits : "", limit],
        ],
      ]);
      const rows = (found?.rows ?? []) as z.infer<typeof Line>[];
      return {
        waiting: Number(count?.rows[0]?.waiting ?? 0),
        conversations: rows.slice(0, limit),
        more: rows.length > limit,
      };
    },
  ),
  read: query(
    {
      title: "Read a conversation",
      description:
        "One conversation, its newest messages last. Until `until` it can be answered: WhatsApp allows it for 24 hours after the person last wrote.",
      input: z.object({
        conversation: Id,
        before: Id.optional().describe("The messages written before this one, by its id"),
      }),
      output: z.object({
        conversation: z.object({
          id: Id,
          name: z.string().nullable(),
          number: z.string().nullable(),
          waiting: z.boolean(),
          until: z.string().nullable(),
        }),
        messages: z.array(Message),
        earlier: z.boolean(),
      }),
    },
    async (ctx, { conversation, before }) => {
      const [its, found] = await ctx.sql.batch([
        [
          "select id, name, number, waiting, wrote_at + $2::interval as until from conversations where id = $1",
          conversation,
          WINDOW,
        ],
        [
          `select id, incoming, body as text, at, case when came_at > at + interval '5 minutes' and incoming then came_at end as late,
            state, problem, by_name as by, sent_again as "sentAgain", weight
          from (
            select *, sum(octet_length(body)) over (order by at desc, id desc) - octet_length(body) as weight
            from (
              select * from messages where conversation = $1
                and ($2::bigint is null or (at, id) < (select at, id from messages where id = $2))
              order by at desc, id desc limit ${PAGE + 1}
            ) newest
          ) weighed order by at desc, id desc`,
          ...[conversation, before ?? null],
        ],
      ]);
      const [one] = (its?.rows ?? []) as {
        id: string;
        name: string;
        number: string;
        waiting: boolean;
        until: string;
      }[];
      if (!one) throw nobody();
      const rows = (found?.rows ?? []) as (z.infer<typeof Message> & { weight: string })[];
      const kept = rows.slice(0, PAGE).filter(({ weight }, at) => at === 0 || Number(weight) < PAGE_BYTES);
      return {
        conversation: one,
        messages: kept.map(({ weight: _, ...message }) => message).reverse(),
        earlier: rows.length > kept.length,
      };
    },
  ),
  answer: mutation(
    {
      title: "Answer on WhatsApp",
      description:
        "Sends a text to the person on WhatsApp. It answers once the text is on its way: read the conversation again to see how far it came. Only within 24 hours after they last wrote.",
      input: z.object({
        conversation: Id,
        text: z.string().trim().min(1).max(TEXT_CHARS),
        seen: Seen,
      }),
      output: z.object({ id: Id }),
      approval: "ask",
    },
    async (ctx, input) => {
      const made = await put(ctx, input);
      if (!made) throw await whyNot(ctx, input.conversation);
      return made;
    },
  ),
  again: mutation(
    {
      title: "Send an answer again",
      description:
        "Sends again an answer whose state is failed or unsure. If it is unsure, the person may get the text twice.",
      input: z.object({ message: Id, seen: Seen }),
      output: z.object({ id: Id }),
      approval: "ask",
    },
    async (ctx, { message, seen }) => {
      const { rows } = await ctx.sql.exec<{ conversation: string; text: string }>(
        "select conversation, body as text from messages where id = $1 and state in ('unsure', 'failed') and not sent_again",
        message,
      );
      const [old] = rows;
      const made = old && (await put(ctx, { ...old, seen, again: message }));
      if (made) return made;
      if (old) throw await whyNot(ctx, old.conversation);
      throw new AppError("not_to_send_again", "This answer has arrived since, or was sent again already");
    },
  ),
  done: mutation(
    {
      title: "No answer needed",
      description: "Takes a conversation off those that wait, without an answer. A new message puts it back.",
      input: z.object({ conversation: Id, seen: Seen }),
      output: z.object({ waiting: z.boolean() }),
    },
    async (ctx, { conversation, seen }) => {
      const { rows } = await ctx.sql.exec<{ waiting: boolean }>(
        `update conversations c set waiting =
          exists (select 1 from messages m where m.conversation = c.id and m.incoming and m.id > $2)
        where id = $1 returning waiting`,
        ...[conversation, seen],
      );
      const [one] = rows;
      if (!one) throw nobody();
      return one;
    },
  ),
};
