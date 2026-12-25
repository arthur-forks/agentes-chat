/** What the team does with the conversations: the tools behind the page, which agents may be given too. */
import { AppError, type Ctx, mutation, query, shownFile, z } from "@agenteschat/app";
import { addedTo, folderOf } from "./added";
import { Draft } from "./drafts";
import { tellDuty } from "./duty";
import { startFetching } from "./fetching";
import type { Way } from "./incoming";
import { CAPTION_CHARS, FILES, MOST, TEXT_CHARS, WINDOW } from "./limits";
import { KINDS, type Kind, MOST_MB, WORDS } from "./media";
import { start, tellWriters } from "./outgoing";
import { IS_LOST, WAITS } from "./waiting";

const Id = z.string().regex(/^\d{1,18}$/);
const FileKind = z.enum(KINDS);
const State = z.enum(["sending", "unsure", "sent", "failed", "delivered", "read"]);
const Seen = Id.describe("The `seen` you got with the conversation. A message that came after it still waits.");

const Holder = z
  .object({ id: z.string(), name: z.string() })
  .nullable()
  .describe("Who has it: it is theirs to answer, though anyone may");

const Line = z.object({
  id: Id,
  name: z.string().nullable(),
  number: z.string().nullable(),
  waiting: z.boolean(),
  has: Holder,
  at: z.string(),
  last: z.string(),
  mine: z.boolean().describe("Whether the last message is the team's"),
  state: State.nullable(),
});
const Message = z.object({
  id: Id,
  incoming: z.boolean(),
  text: z.string(),
  file: z
    .object({
      kind: FileKind,
      name: z.string(),
      kept: shownFile.nullable().describe("Null: it isn't here"),
      problem: z.string().nullable().describe("Why it isn't here. Null while it is on its way"),
      again: z.boolean().describe("Whether it may be fetched again"),
    })
    .nullable(),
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

const unpaired = () =>
  new AppError("not_paired", "They wrote to a phone that this inbox is no longer paired with. Pair it to answer them.");
/** Whether the phone that a conversation `c` came by is paired now, and not another. */
const IS_PAIRED = "exists (select 1 from phones p where p.state = 'paired' and p.number = c.phone)";
/** Whether a conversation `c` can be answered. The 24 hours are a rule of Meta's, and none of the phone's. */
const IS_OPEN = `case c.way when 'meta' then c.wrote_at > now() - interval '${WINDOW}'
  else ${IS_PAIRED} end`;

/** Who answers, as the others read it. */
const authorOf = ({ caller: { agent, person } }: Ctx) => ({
  person: person?.id ?? null,
  name: agent ? (person ? `${agent.name}, for ${person.name}` : agent.name) : (person?.name ?? "The app"),
});

/** The newest message there is, for whoever says they saw a later one: it would hide what is still to come. */
const upTo = (seen: string, conversation: string) =>
  `least(${seen}::bigint, (select max(id) from messages where conversation = ${conversation}))`;

/** One message on WhatsApp: words, a file, or a file with words beside it. */
interface Part {
  text: string;
  file?: { kind: Kind; name: string; path: string };
}
interface Answer {
  conversation: string;
  parts: Part[];
  seen: string;
  attempt?: string;
  /** The one that didn't arrive, whose place this one takes. */
  again?: string;
}
const tagOf = (attempt: string, nth: number) => `${attempt}:${nth}`;

/** Writes an answer down, all of it or nothing, and sets it off. */
async function put(ctx: Ctx, { conversation, parts, seen, attempt, again }: Answer): Promise<{ id: string } | null> {
  const by = authorOf(ctx);
  const given = parts.map(({ text, file }, nth) => ({
    ...{ body: text, ...file, nth },
    tag: attempt ? tagOf(attempt, nth) : crypto.randomUUID(),
  }));
  const { rows } = await ctx.sql.exec<{ id: string; to: string; file: boolean }>(
    `with open as (
      select id, way, coalesce(name, number, 'someone') as to_name from conversations c where id = $1 and ${IS_OPEN}
    ), old as (
      update messages set sent_again = true
      where id = $6 and conversation = (select id from open) and state in ('unsure', 'failed') and not sent_again
      returning id
    ), parts as (
      select * from jsonb_to_recordset($2::jsonb) as p (body text, kind text, name text, path text, nth int, tag text)
    ), made as (
      insert into messages (conversation, incoming, body, at, state, by_person, by_name, tag, way)
      select open.id, false, p.body, now(), 'sending', $4, $5, p.tag, open.way from open cross join parts p
      where $6::bigint is null or exists (select 1 from old) order by p.nth
      on conflict (tag) do nothing returning id, conversation, at, tag
    ), files as (
      insert into media (message, kind, name, path)
      select made.id, p.kind, p.name, p.path from made join parts p on p.tag = made.tag where p.path is not null
      returning message
    ), turn as (
      update conversations c set last_at = greatest(c.last_at, made.at), answered = greatest(c.answered, ${upTo("$3", "$1")}),
        has_person = coalesce(c.has_person, $7), has_name = case when c.has_person is null and $7 is not null then $5 else c.has_name end
      from made where c.id = made.conversation
    ), past as (
      update messages m set let_be = true from made
      where m.conversation = made.conversation and m.id <= $3 and m.id is distinct from $6 and ${IS_LOST}
    ), drafted as (
      delete from drafts d using made where $6::bigint is null and d.conversation = made.conversation and d.person = $4
    )
    select made.id, open.to_name as to, exists (select 1 from files where message = made.id) as file
    from made join open on open.id = made.conversation order by made.id`,
    ...[conversation, JSON.stringify(given), seen, by.person, by.name, again ?? null],
    // An agent answers for somebody and has no conversation of its own.
    ctx.caller.agent ? null : by.person,
  );
  const [first] = rows;
  if (!first) return null;
  // Kept already: should one of these fail, nobody is told to write it again. `leftBehind` sets off what wasn't.
  const left = (error: unknown) => console.warn("an answer was kept, and something after it wasn't done", error);
  const setOff = async () => {
    for (const { id, to, file } of rows) await start(ctx, { id, conversation, to, file });
  };
  await setOff().catch(left);
  await tellWriters(ctx, "m.conversation = $1", conversation).catch(left);
  await tellDuty(ctx).catch(left);
  return { id: first.id };
}

/** What somebody wrote and added, as the messages it takes: WhatsApp has one file in each. */
function partsOf(text: string, files: NonNullable<Part["file"]>[]): Part[] {
  const [first, ...rest] = files;
  if (!first) return [{ text }];
  const fits = first.kind !== "audio" && text.length <= CAPTION_CHARS;
  const alone = rest.map((file) => ({ text: "", file }));
  return fits || text === "" ? [{ text, file: first }, ...alone] : [{ text }, { text: "", file: first }, ...alone];
}

/** Why nothing was written down for a conversation, where the conversation is why. */
async function whyNot(ctx: Ctx, conversation: string): Promise<AppError | null> {
  const { rows } = await ctx.sql.exec<{ open: boolean; way: string }>(
    `select coalesce(${IS_OPEN}, false) as open, way from conversations c where id = $1`,
    conversation,
  );
  const [its] = rows;
  if (!its) return nobody();
  if (its.open) return null;
  return its.way === "meta" ? closed() : unpaired();
}

export const inbox = {
  list: query(
    {
      title: "List conversations",
      description: "The WhatsApp conversations, the newest first, with their last message and whether they wait.",
      input: z.object({
        show: z.enum(["waiting", "all"]).default("all").describe("waiting: only those that wait for an answer"),
        search: z.string().max(200).default("").describe("Part of a name or of a number"),
        limit: z.number().int().min(1).max(MOST).default(50),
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
        [`select count(*)::int as waiting from conversations c where ${WAITS}`],
        [
          `select c.id, case when length(c.name) > 60 then left(c.name, 59) || '…' else c.name end as name, c.number, ${WAITS} as waiting, c.last_at as at,
            case when c.has_person is not null then jsonb_build_object('id', c.has_person, 'name', c.has_name) end as has,
            left(m.body, 100) as last, m.kind, not m.incoming as mine, m.state
          from conversations c cross join lateral (
            select body, incoming, state, kind from messages left join media on message = id
            where conversation = c.id order by at desc, id desc limit 1
          ) m
          where (not $1 or ${WAITS}) and ($2 = '' or strpos(lower(c.name), lower($2)) > 0
            or ($3 <> '' and strpos(c.number, $3) > 0))
          order by c.last_at desc, c.id desc limit $4 + 1`,
          ...[show === "waiting", search.trim(), /^\d+$/.test(digits) ? digits : "", limit],
        ],
      ]);
      const rows = (found?.rows ?? []) as (z.infer<typeof Line> & { kind: Kind | null })[];
      return {
        waiting: Number(count?.rows[0]?.waiting ?? 0),
        conversations: rows.slice(0, limit).map(({ kind, ...line }) => ({
          ...line,
          last: [kind && WORDS[kind], line.last].filter(Boolean).join(": "),
        })),
        more: rows.length > limit,
      };
    },
  ),
  read: query(
    {
      title: "Read a conversation",
      description:
        "One conversation, its newest messages last. By Meta's API it can be answered until `until`, 24 hours after the person last wrote. By a paired phone it can be at any time.",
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
          has: Holder,
          way: z
            .enum(["meta", "phone"])
            .describe("meta: Meta's API, with its 24 hours. phone: the paired phone, without them"),
          until: z.string().nullable(),
          paired: z.boolean().describe("Whether the phone they wrote to is paired"),
        }),
        messages: z.array(Message),
        earlier: z.boolean(),
        seen: Id.describe("What to give when you answer it or let it be: how far you have read"),
        addTo: z.string().nullable().describe("Where a person's files for an answer go. Null for an agent"),
        draft: Draft.nullable().describe(
          "What an agent drafted for whoever reads this. A person sends it, or lets it go",
        ),
      }),
    },
    async (ctx, { conversation, before }) => {
      const [head, found, drafted] = await ctx.sql.batch([
        [
          `select id, name, number, ${WAITS} as waiting, way, case when way = 'meta' then wrote_at + $2::interval end as until,
            ${IS_PAIRED} as paired,
            case when has_person is not null then jsonb_build_object('id', has_person, 'name', has_name) end as has,
            (select max(id) from messages where conversation = c.id) as seen
          from conversations c where id = $1`,
          conversation,
          WINDOW,
        ],
        [
          `select id, incoming, body as text, at, case when came_at > at + interval '5 minutes' and incoming then came_at end as late,
            state, m.problem, by_name as by, sent_again as "sentAgain", weight,
            f.kind, f.name as called, f.path, f.problem as missing,
            (f.meta_id is not null or f.source is not null) as "canCome"
          from (
            select *, sum(octet_length(body)) over (order by at desc, id desc) - octet_length(body) as weight
            from (
              select * from messages where conversation = $1
                and ($2::bigint is null or (at, id) < (select at, id from messages where id = $2))
              order by at desc, id desc limit ${PAGE + 1}
            ) newest
          ) m left join media f on f.message = m.id order by at desc, id desc`,
          ...[conversation, before ?? null],
        ],
        [
          `select id, state, body as text, note,
            exists (select 1 from messages m where m.conversation = d.conversation and m.id > d.seen and m.incoming) as old
          from drafts d where conversation = $1 and person = $2`,
          ...[conversation, ctx.caller.person?.id ?? null],
        ],
      ]);
      const [one] = (head?.rows ?? []) as {
        id: string;
        name: string | null;
        number: string | null;
        waiting: boolean;
        has: z.infer<typeof Holder>;
        way: Way;
        until: string | null;
        paired: boolean;
        seen: string;
      }[];
      if (!one) throw nobody();
      const { seen, ...its } = one;
      const rows = (found?.rows ?? []) as (Omit<z.infer<typeof Message>, "file"> & {
        weight: string;
        kind: Kind | null;
        called: string;
        path: string | null;
        missing: string | null;
        canCome: boolean | null;
      })[];
      const kept = rows.slice(0, PAGE).filter(({ weight }, at) => at === 0 || Number(weight) < PAGE_BYTES);
      const paths = kept.flatMap(({ path }) => path ?? []);
      const shown = paths.length > 0 ? await ctx.files.show(paths) : [];
      const messages = kept.map(({ weight: _, kind, called: name, path, missing, canCome, ...message }) => {
        const keptFile = path === null ? null : (shown[paths.indexOf(path)] ?? null);
        const problem = path !== null && !keptFile ? "It was deleted from this app's files" : missing;
        const again = canCome === true && path === null && missing !== null;
        return { ...message, file: kind && { kind, name, kept: keptFile, problem, again } };
      });
      return {
        conversation: its,
        messages: messages.reverse(),
        earlier: rows.length > kept.length,
        seen,
        addTo: await ctx.files.folder(folderOf(conversation)),
        draft: ((drafted?.rows ?? []) as z.infer<typeof Draft>[])[0] ?? null,
      };
    },
  ),
  added: query(
    {
      title: "Files of an answer",
      description: "What a person added to an answer that isn't sent yet, and how WhatsApp will take each",
      input: z.object({ conversation: Id, paths: z.array(z.string()).max(FILES) }),
      output: z.object({
        files: z.array(
          z.object({
            path: z.string(),
            kept: shownFile.nullable(),
            kind: FileKind.nullable().describe("What it goes out as. Null: WhatsApp takes none that large"),
          }),
        ),
      }),
      agents: false,
    },
    async (ctx, { conversation, paths }) => {
      const added = await addedTo(ctx, conversation, paths);
      const files = await Promise.all(
        paths.map(async (path, at) => {
          const its = added[at];
          return { path, kept: its ? await ctx.files.show(path) : null, kind: its?.kind ?? null };
        }),
      );
      return { files };
    },
  ),
  answer: mutation(
    {
      title: "Answer on WhatsApp",
      description:
        "Sends an answer to the person on WhatsApp. It answers once that is on its way: read the conversation again to see how far it came. By Meta's API only within 24 hours after they last wrote.",
      input: z.object({
        conversation: Id,
        text: z.string().trim().max(TEXT_CHARS),
        files: z
          .array(z.string())
          .max(FILES)
          .default([])
          .describe("The paths of files that a person added on the app's page. Without any there has to be a text."),
        seen: Seen,
        attempt: z
          .string()
          .min(16)
          .max(64)
          .optional()
          .describe(
            "A random text of yours. Give the same one when you ask again because no reply came: it goes out once.",
          ),
      }),
      output: z.object({ id: Id }),
      approval: "ask",
    },
    async (ctx, { text, files, ...input }) => {
      if (text === "" && files.length === 0) throw new AppError("nothing_to_send", "Write something or add a file");
      const given = (await addedTo(ctx, input.conversation, files)).map((its) => {
        if (!its) throw new AppError("no_such_file", "A file of this answer is no longer there. Add it again.");
        if (!its.kind) throw new AppError("too_large", `WhatsApp takes files of up to ${MOST_MB} MB: ${its.name}`);
        return { ...its, kind: its.kind };
      });
      const made = await put(ctx, { ...input, parts: partsOf(text, given) });
      if (made) return made;
      const { rows } = await ctx.sql.exec<{ id: string }>(
        "select id from messages where tag = $1 and conversation = $2 and not incoming",
        ...[input.attempt ? tagOf(input.attempt, 0) : null, input.conversation],
      );
      const [before] = rows;
      if (before) return before;
      throw (await whyNot(ctx, input.conversation)) ?? nobody();
    },
  ),
  again: mutation(
    {
      title: "Send an answer again",
      description:
        "Sends again an answer whose state is failed or unsure. If it is unsure, the person may get it twice.",
      input: z.object({ message: Id, seen: Seen }),
      output: z.object({ id: Id }),
      approval: "ask",
    },
    async (ctx, { message, seen }) => {
      const { rows } = await ctx.sql.exec<
        { conversation: string; text: string } & Record<"kind" | "name" | "path", string>
      >(
        `select conversation, body as text, kind, name, path from messages left join media on message = id
        where id = $1 and state in ('unsure', 'failed') and not sent_again`,
        message,
      );
      const [old] = rows;
      const file = old?.path ? { kind: FileKind.parse(old.kind), name: old.name, path: old.path } : undefined;
      const { conversation = "", text = "" } = old ?? {};
      const made = old && (await put(ctx, { conversation, parts: [{ text, file }], seen, again: message }));
      if (made) return made;
      const why = old && (await whyNot(ctx, old.conversation));
      throw why ?? new AppError("not_to_send_again", "This answer has arrived since, or was sent again already");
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
      const [, , now] = await ctx.sql.batch([
        [
          `update conversations c set answered = greatest(c.answered, ${upTo("$2", "$1")}), has_person = null, has_name = null
          where id = $1`,
          ...[conversation, seen],
        ],
        [`update messages set let_be = true where conversation = $1 and id <= $2 and ${IS_LOST}`, conversation, seen],
        [`select ${WAITS} as waiting from conversations c where id = $1`, conversation],
      ]);
      const [one] = (now?.rows ?? []) as { waiting: boolean }[];
      if (!one) throw nobody();
      await tellWriters(ctx, "m.conversation = $1", conversation);
      await tellDuty(ctx);
      return one;
    },
  ),
  take: mutation(
    {
      title: "Take a conversation, or let it go",
      description: "Says that whoever asks has a conversation, in place of whoever had it, or that nobody does",
      input: z.object({ conversation: Id, take: z.boolean() }),
      agents: false,
    },
    async (ctx, { conversation, take }) => {
      const { person } = ctx.caller;
      if (!person) throw new AppError("nobody_asked", "Only a person can have a conversation");
      const { rows } = await ctx.sql.exec(
        "update conversations set has_person = $2, has_name = $3 where id = $1 returning id",
        ...[conversation, take ? person.id : null, take ? person.name : null],
      );
      if (rows.length === 0) throw nobody();
    },
  ),
  fetch: mutation(
    {
      title: "Fetch a file again",
      description: "Asks WhatsApp once more for a file that didn't come. It keeps one for seven days.",
      input: z.object({ message: Id }),
    },
    async (ctx, { message }) => {
      const { rows } = await ctx.sql.exec<{ wamid: string }>(
        `update media f set problem = null, asked_again = asked_again + 1 from messages m
        where f.message = $1 and m.id = f.message and coalesce(f.meta_id, f.source) is not null
          and f.path is null and f.problem is not null returning m.wamid`,
        message,
      );
      const [one] = rows;
      if (!one) throw new AppError("nothing_to_fetch", "This file is here, or on its way");
      await startFetching(ctx, [one.wamid]);
    },
  ),
};
