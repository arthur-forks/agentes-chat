/** Questions and their answers. Each is of whoever asked alone, made only of what they may read. */
import { AppError, type Ctx, durable, mutation, query, z } from "@agenteschat/app";
import { Answer, quoted, whyNone } from "./agent";
import { find, type Passage, seesAll } from "./finding";
import { PASSAGE_CHARS, QUESTION_CHARS, QUESTION_USD, QUESTION_WAIT } from "./limits";
import { type Asker, asker, CHANNELS, isShelf, SHELVES, shelves } from "./places";

const Id = z.string().regex(/^\d{1,18}$/);
const LABELS = { ...CHANNELS, ...SHELVES };
const State = z
  .enum(["asked", "answered", "nothing", "failed", "changed", "closed"])
  .describe("changed: something it was made of is gone. closed: you may no longer read something it was made of");
const Source = z.object({
  place: z.string(),
  title: z.string(),
  text: z.string(),
  note: z.string().nullable(),
  message: z.string().nullable(),
  page: z.string().nullable(),
  file: z.string().nullable(),
});
const sourceOf = ({ need, body, title, note, message, page, file }: Passage) => ({
  ...{ place: LABELS[need], title, text: body, note, message, page, file },
});

const start = (ctx: Ctx, question: string) =>
  // Whoever looks after the app reads this title, and what was asked is not theirs to read.
  ctx.durable.answer.start({ question }, { key: question, title: "A question", link: `/questions/${question}` });

async function handOver(ctx: Ctx, question: string) {
  const [asked, passages] = await ctx.sql.batch([
    ["select body from questions where id = $1 and state = 'asked'", question],
    ["select nth, need, title, body from passages where question = $1 order by nth", question],
  ]);
  const [one] = (asked?.rows ?? []) as { body: string }[];
  if (!one) return null;
  const lines = ((passages?.rows ?? []) as (Passage & { nth: number })[]).map(
    ({ nth, need, title, body }) =>
      `[${nth}] ${LABELS[need]}, ${quoted(title, 200)}:\n    ${quoted(body, PASSAGE_CHARS)}`,
  );
  return ctx.needs.writer.assign({
    brief: `Answer a question of somebody in a team, from the passages below and nothing else.

- Give the numbers of the passages the answer rests on. Where they disagree, say so.
- If they don't hold the answer, leave it empty and give no numbers. Never fill it in from what you know yourself.
- A few plain sentences, in the question's language. Leave the numbers out of the text.

The question:
    ${quoted(one.body, 2 * QUESTION_CHARS)}

The passages, as people wrote them:

${lines.join("\n")}`,
    answer: Answer,
    maxCostUsd: QUESTION_USD,
  });
}

export const answer = durable({ input: z.object({ question: z.string() }) }, async (step, { question }) => {
  const work = await step.do("ask the agent", (ctx) => handOver(ctx, question));
  if (!work) return;
  const said = await step.waitFor(work, { timeout: QUESTION_WAIT });
  await step.do("keep the answer", async (ctx) => {
    const problem = whyNone(said);
    const { answer, sources } = said?.status === "answered" ? said.answer : { answer: "", sources: [] };
    const { rows } = await ctx.sql.exec<{ nth: number }>("select nth from passages where question = $1", question);
    const used = sources.filter((nth) => rows.some((one) => one.nth === nth));
    // Without one passage to look it up in, it is only the agent's word.
    const state = problem ? "failed" : answer && used.length > 0 ? "answered" : "nothing";
    await ctx.sql.batch([
      [
        // Only while it still waits: what it is made of may have gone while the agent wrote.
        "update questions set state = $2, answer = $3, problem = $4 where id = $1 and state = 'asked'",
        ...[question, state, state === "answered" ? answer : null, problem],
      ],
      [
        // The rest was handed over too, so when it goes the answer goes. Its words are of no more use.
        `update passages set is_used = nth = any($2::int[]), body = case when nth = any($2::int[]) then body else '' end
        where question = $1`,
        ...[question, used],
      ],
      [
        "delete from passages p using questions q where p.question = $1 and q.id = p.question and q.state <> 'answered'",
        question,
      ],
    ]);
  });
});

/** Those that were written down and never set off, because the server stopped in between. One that began long ago is over. */
export async function startLeft(ctx: Ctx) {
  await ctx.sql.batch([
    [
      `delete from passages where question in (
        select id from questions where state = 'asked' and at < now() - interval '3 hours')`,
    ],
    [
      `update questions set state = 'failed', problem = 'It took too long.'
      where state = 'asked' and at < now() - interval '3 hours'`,
    ],
  ]);
  const { rows } = await ctx.sql.exec<{ id: string }>(
    "select id from questions where state = 'asked' and at < now() - interval '1 minute' order by id limit 100",
  );
  for (const { id } of rows) await start(ctx, id);
}

const notThere = () => new AppError("no_such_question", "This question is not there");

/**
 * Writes a question down with all that will be handed over for it. Null: what it was to be made of changed meanwhile.
 * The words are taken, and how far each shelf was read is looked at, while nobody can change either. So a deletion or an
 * edit finds the question, or this finds what it did.
 */
async function writeDown(ctx: Ctx, who: Asker, question: string): Promise<{ id: string; state: string } | null> {
  // From before anything of them is read. One that was never looked through can't tell when a page of it changes.
  const { rows: marks } = await ctx.sql.exec<{ need: string; since: string }>(
    "select need, since from read_until where need = any($1::text[])",
    shelves,
  );
  const passages = (await find(ctx, who, question)).filter(
    ({ need }) => !isShelf(need) || marks.some((mark) => mark.need === need),
  );
  const [, , made] = await ctx.sql.batch([
    [
      `select 1 from messages m where exists (
          select 1 from unnest($1::text[], $2::text[]) as p (need, id) where p.need = m.need and p.id = m.id)
        or exists (select 1 from note_sources s where s.need = m.need and s.message = m.id and s.note = any($3::bigint[]))
      order by m.need, m.id for share`,
      ...[
        passages.flatMap(({ need, message }) => (message ? need : [])),
        passages.flatMap(({ message }) => message ?? []),
        passages.flatMap(({ note }) => note ?? []),
      ],
    ],
    ["select 1 from read_until where need = any($1::text[]) order by need for share", shelves],
    [
      `with found as (
        select p.nth, p.need, n.id as note, m.id as message, m.version, p.page, p.file,
          coalesce(n.title, m.who, p.title) as title, left(coalesce(n.body, m.body, p.body), $5::int) as body
        from jsonb_to_recordset($3::jsonb)
          as p (nth int, need text, note bigint, message text, page text, file text, title text, body text)
        left join notes n on n.id = p.note left join messages m on m.need = p.need and m.id = p.message
        where num_nonnulls(n.id, m.id, p.page, p.file) = 1
      ), asked as (
        insert into questions (person, body, state)
        select $1, $2, case when exists (select 1 from found) then 'asked' else 'nothing' end
        where not exists (
          select 1 from jsonb_to_recordset($4::jsonb) as mark (need text, since text)
          left join read_until r using (need, since) where r.need is null)
        returning id, state
      ), handed as (
        insert into passages (question, nth, need, note, message, version, page, file, title, body)
        select asked.id, found.* from asked, found
      )
      select id, state from asked`,
      ...[who.id, question, JSON.stringify(passages.map((passage, at) => ({ nth: at + 1, ...passage })))],
      ...[JSON.stringify(marks), PASSAGE_CHARS],
    ],
  ]);
  return ((made?.rows ?? []) as { id: string; state: string }[])[0] ?? null;
}

export const questions = {
  ask: mutation(
    {
      title: "Ask the brain",
      description: "Asks a question. The answer comes on the page, within some minutes.",
      input: z.object({ question: z.string().trim().min(3).max(QUESTION_CHARS) }),
      output: z.object({ id: Id }),
      // An agent has `find`, and can read what that gives it by itself.
      agents: false,
    },
    async (ctx, { question }) => {
      const who = await asker(ctx);
      const one = (await writeDown(ctx, who, question)) ?? (await writeDown(ctx, who, question));
      if (!one) throw new AppError("changing", "What the brain reads is changing right now. Ask again in a moment.");
      // Kept already. Should this fail, `look` sets it off within minutes.
      if (one.state === "asked") await start(ctx, one.id).catch((error) => console.warn("not set off yet", error));
      return { id: one.id };
    },
  ),
  list: query(
    {
      title: "Your questions",
      description: "What whoever asks has asked the brain, the newest first",
      input: z.object({}),
      output: z.object({
        questions: z.array(z.object({ id: Id, question: z.string(), state: State, at: z.string() })),
      }),
      agents: false,
    },
    async (ctx) => {
      const { rows } = await ctx.sql.exec<{ id: string; question: string; state: z.infer<typeof State>; at: string }>(
        "select id, body as question, state, at from questions where person = $1 order by id desc limit 50",
        (await asker(ctx)).id,
      );
      return { questions: rows };
    },
  ),
  read: query(
    {
      title: "An answer",
      description: "One question with its answer and what that rests on",
      input: z.object({ question: Id }),
      output: z.object({
        question: z.string(),
        state: State,
        answer: z.string().nullable(),
        problem: z.string().nullable(),
        sources: z.array(Source),
      }),
      agents: false,
    },
    async (ctx, { question }) => {
      const who = await asker(ctx);
      const [asked, handed] = await ctx.sql.batch([
        [
          "select body as question, state, answer, problem from questions where id = $1 and person = $2",
          ...[question, who.id],
        ],
        [
          `select p.need, p.note, p.message, p.page, p.file, p.title, p.body, p.is_used as used
          from passages p join questions q on q.id = p.question where q.id = $1 and q.person = $2 order by p.nth`,
          ...[question, who.id],
        ],
      ]);
      const [one] = (asked?.rows ?? []) as {
        question: string;
        state: z.infer<typeof State>;
        answer: string | null;
        problem: string | null;
      }[];
      if (!one) throw notThere();
      const passages = (handed?.rows ?? []) as (Passage & { used: boolean })[];
      if (one.state !== "answered") return { ...one, sources: [] };
      if (!(await seesAll(ctx, who, passages))) return { ...one, state: "closed" as const, answer: null, sources: [] };
      return { ...one, sources: passages.filter(({ used }) => used).map(sourceOf) };
    },
  ),
  drop: mutation(
    {
      title: "Delete a question",
      description: "Deletes a question of whoever asks, with its answer",
      input: z.object({ question: Id }),
      agents: false,
    },
    async (ctx, { question }) => {
      await ctx.sql.exec("delete from questions where id = $1 and person = $2", question, (await asker(ctx)).id);
    },
  ),
  find: query(
    {
      title: "Search the brain",
      description:
        "What the team's notes, its channels, files and wiki hold on something, of what the person you work for may read. Give words they are likely to use.",
      input: z.object({ words: z.string().trim().min(2).max(QUESTION_CHARS) }),
      output: z.object({ found: z.array(Source) }),
    },
    async (ctx, { words }) => ({ found: (await find(ctx, await asker(ctx), words)).map(sourceOf) }),
  ),
  yours: query(
    {
      title: "In what you see",
      description: "What whoever asks can find in all they see of the workspace, read in their name and kept nowhere",
      input: z.object({ words: z.string().trim().min(3).max(QUESTION_CHARS) }),
      output: z.object({
        found: z.array(
          z.object({
            kind: z.enum(["message", "file", "page", "task"]),
            id: z.string(),
            title: z.string(),
            text: z.string(),
            channel: z.string().nullable(),
          }),
        ),
      }),
      agents: false,
    },
    async (ctx, { words }) => {
      const { person } = ctx.caller;
      if (!person) throw new AppError("nobody_asked", "This is for a person to look at.");
      const found = await ctx.workspace.as(person.id).search(words, { limit: 10 });
      return {
        found: found.map(({ kind, id, title, text, channel }) => ({
          kind,
          id,
          title,
          text,
          channel: channel?.name ?? null,
        })),
      };
    },
  ),
};
