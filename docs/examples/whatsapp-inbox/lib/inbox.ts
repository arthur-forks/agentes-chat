/** What the team does with the conversations: the tools behind the page, which agents may be given too. */
import { AppError, type Ctx, mutation, query, shownFile, z } from "@agenteschat/app";
import { tellDuty } from "./duty";
import { startFetching } from "./fetching";
import { CAPTION_CHARS, FILES, MOST, TEXT_CHARS, WINDOW } from "./limits";
import { goesAs, KINDS, type Kind, MOST_MB, WORDS } from "./media";
import { folderOf, start, tellWriters } from "./outgoing";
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
      select id, coalesce(name, number, 'someone') as to_name from conversations
      where id = $1 and wrote_at > now() - $7::interval
    ), old as (
      update messages set sent_again = true
      where id = $6 and conversation = (select id from open) and state in ('unsure', 'failed') and not sent_again
      returning id
    ), parts as (
      select * from jsonb_to_recordset($2::jsonb) as p (body text, kind text, name text, path text, nth int, tag text)
    ), made as (
      insert into messages (conversation, incoming, body, at, state, by_person, by_name, tag)
      select open.id, false, p.body, now(), 'sending', $4, $5, p.tag from open cross join parts p
      where $6::bigint is null or exists (select 1 from old) order by p.nth
      on conflict (tag) do nothing returning id, conversation, at, tag
    ), files as (
      insert into media (message, kind, name, path)
      select made.id, p.kind, p.name, p.path from made join parts p on p.tag = made.tag where p.path is not null
      returning message
    ), turn as (
      update conversations c set last_at = greatest(c.last_at, made.at), answered = greatest(c.answered, ${upTo("$3", "$1")}),
        has_person = coalesce(c.has_person, $8), has_name = case when c.has_person is null and $8 is not null then $5 else c.has_name end
      from made where c.id = made.conversation
    ), past as (
      update messages m set let_be = true from made
      where m.conversation = made.conversation and m.id <= $3 and m.id is distinct from $6 and ${IS_LOST}
    )
    select made.id, open.to_name as to, exists (select 1 from files where message = made.id) as file
    from made join open on open.id = made.conversation order by made.id`,
    ...[conversation, JSON.stringify(given), seen, by.person, by.name, again ?? null, WINDOW],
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

/** The files a person added to an answer to this conversation. No other of the app's goes out by its path. */
async function addedTo(ctx: Ctx, conversation: string, paths: string[]) {
  const isIts = (path: string) => {
    const [, day = "", name = ""] = /^out\/(\d{4}-\d\d-\d\d)\/\d+\/([^/]+)$/.exec(path) ?? [];
    return day !== "" && !/^\.+$/.test(name) && path === `out/${day}/${conversation}/${name}`;
  };
  return Promise.all(
    paths.map(async (path) => {
      const its = isIts(path) ? await ctx.files.stat(path) : null;
      return its && { path, name: its.name, kind: goesAs({ type: its.type.split(";")[0] ?? "", size: its.size }) };
    }),
  );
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
  const { rows } = await ctx.sql.exec<{ open: boolean }>(
    "select coalesce(wrote_at > now() - $2::interval, false) as open from conversations where id = $1",
    ...[conversation, WINDOW],
  );
  if (rows.length === 0) return nobody();
  return rows[0]?.open ? null : closed();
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
          has: Holder,
          until: z.string().nullable(),
        }),
        messages: z.array(Message),
        earlier: z.boolean(),
        seen: Id.describe("What to give when you answer it or let it be: how far you have read"),
        addTo: z.string().nullable().describe("Where a person's files for an answer go. Null for an agent"),
      }),
    },
    async (ctx, { conversation, before }) => {
      const [head, found] = await ctx.sql.batch([
        [
          `select id, name, number, ${WAITS} as waiting, wrote_at + $2::interval as until,
            case when has_person is not null then jsonb_build_object('id', has_person, 'name', has_name) end as has,
            (select max(id) from messages where conversation = c.id) as seen
          from conversations c where id = $1`,
          conversation,
          WINDOW,
        ],
        [
          `select id, incoming, body as text, at, case when came_at > at + interval '5 minutes' and incoming then came_at end as late,
            state, m.problem, by_name as by, sent_again as "sentAgain", weight,
            f.kind, f.name as called, f.path, f.problem as missing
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
      ]);
      const [one] = (head?.rows ?? []) as {
        id: string;
        name: string | null;
        number: string | null;
        waiting: boolean;
        has: z.infer<typeof Holder>;
        until: string | null;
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
      })[];
      const kept = rows.slice(0, PAGE).filter(({ weight }, at) => at === 0 || Number(weight) < PAGE_BYTES);
      const paths = kept.flatMap(({ path }) => path ?? []);
      const shown = paths.length > 0 ? await ctx.files.show(paths) : [];
      const messages = kept.map(({ weight: _, kind, called: name, path, missing, ...message }) => {
        const keptFile = path === null ? null : (shown[paths.indexOf(path)] ?? null);
        const problem = path !== null && !keptFile ? "It was deleted from this app's files." : missing;
        const again = message.incoming && path === null && missing !== null;
        return { ...message, file: kind && { kind, name, kept: keptFile, problem, again } };
      });
      return {
        conversation: its,
        messages: messages.reverse(),
        earlier: rows.length > kept.length,
        seen,
        addTo: await ctx.files.folder(folderOf(conversation)),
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
        "Sends an answer to the person on WhatsApp. It answers once that is on its way: read the conversation again to see how far it came. Only within 24 hours after they last wrote.",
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
        where f.message = $1 and m.id = f.message and m.incoming and f.path is null and f.problem is not null returning m.wamid`,
        message,
      );
      const [one] = rows;
      if (!one) throw new AppError("nothing_to_fetch", "This file is here, or on its way");
      await startFetching(ctx, [one.wamid]);
    },
  ),
};
