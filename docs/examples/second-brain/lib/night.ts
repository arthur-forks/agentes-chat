/** The night: each channel's day becomes notes, each with the messages it rests on. */
import { AppError, type Ctx, durable, mutation, schedule, z } from "@agenteschat/app";
import { Notes, quoted, whyNone } from "./agent";
import { KEPT_DAYS, MESSAGE_CHARS, NIGHT, NIGHT_USD, NIGHT_WAIT, PART_CHARS, PARTS } from "./limits";
import { forget, HOLD } from "./memory";
import { CHANNELS, type Channel, channels, whyShut } from "./places";
import { catchUp } from "./reading";

/** A message as it was when it was handed over. */
type Told = { id: string; version: number };
const NeedOfChannel = z.enum(channels as [Channel, ...Channel[]]);

/** What no night has read yet, in parts that each fit a brief. Their ids alone: a Step's result can be read by others. */
async function unread(ctx: Ctx, need: Channel): Promise<Told[][]> {
  const { rows } = await ctx.sql.exec<Told & { chars: number }>(
    `select id, version, least(length(body), $2::int) + 80 as chars from messages
    where need = $1 and not is_read order by at, id limit 5000`,
    ...[need, MESSAGE_CHARS],
  );
  const parts: Told[][] = [];
  let room = 0;
  for (const { id, version, chars } of rows) {
    if (chars > room) {
      if (parts.length === PARTS) break;
      parts.push([]);
      room = PART_CHARS;
    }
    parts.at(-1)?.push({ id, version });
    room -= chars;
  }
  return parts;
}

async function handOver(ctx: Ctx, need: Channel, part: Told[]) {
  const { rows } = await ctx.sql.exec<Told & Record<"who" | "body" | "at", string> & { thread: string | null }>(
    `select m.id, m.version, m.who, left(m.body, $4::int) as body, m.at, m.thread
    from messages m join unnest($2::text[], $3::int[]) as t (id, version) on t.id = m.id and t.version = m.version
    where m.need = $1 order by m.at, m.id`,
    ...[need, part.map(({ id }) => id), part.map(({ version }) => version), MESSAGE_CHARS],
  );
  // Changed or deleted since: another night reads what is there by then.
  if (rows.length === 0) return null;
  const nth = new Map(part.map(({ id }, at) => [id, at + 1]));
  const lines = rows.map(({ id, who, body, at, thread }) => {
    const under = thread && nth.has(thread) ? `, answering [${nth.get(thread)}]` : "";
    return `[${nth.get(id)}] ${quoted(who)}, ${at}${under}:\n    ${quoted(body)}`;
  });
  return ctx.needs.writer.assign({
    brief: `Below is what a team wrote in one of its channels, "${CHANNELS[need]}". Turn it into notes for whoever wasn't there: what was decided, what somebody promised, what was found out, what is still open. One note for each subject.

- Say only what the messages say, with who said it and when where that matters. Guess nothing.
- Give each note the numbers of the messages it rests on.
- Leave out greetings, thanks and small talk. If nothing is worth a note, give none.
- Write in the language they wrote in.

They wrote:

${lines.join("\n")}`,
    answer: Notes,
    maxCostUsd: NIGHT_USD,
  });
}

/** Keeps each note whose every message still stands as the agent read it. The others' messages wait for another night. */
async function keepNotes(ctx: Ctx, need: Channel, part: Told[], notes: z.infer<typeof Notes>["notes"]) {
  const its = notes.flatMap(({ sources, ...note }) => {
    const told = [...new Set(sources)].map((nth) => part[nth - 1]);
    // A number that was never given: nobody could look up what the note says.
    return told.every((one) => one !== undefined) ? [{ ...note, told }] : [];
  });
  const cited = its.flatMap(({ told }) => told.map(({ id }) => id));
  const results = await ctx.sql.batch([
    [HOLD, need, part.map(({ id }) => id)],
    ...its.map(({ title, text, told }): [string, ...unknown[]] => [
      `with told as (select * from unnest($4::text[], $5::int[]) as t (id, version)),
      note as (
        insert into notes (need, title, body, at)
        select $1, $2, $3, max(m.at) from messages m join told using (id, version) where m.need = $1
        having count(*) = cardinality($4::text[]) returning id
      )
      insert into note_sources (note, need, message, version) select note.id, $1, told.id, told.version from note, told`,
      ...[need, title, text, told.map(({ id }) => id), told.map(({ version }) => version)],
    ]),
    [
      `update messages m set is_read = true from unnest($2::text[], $3::int[]) as t (id, version)
      where m.need = $1 and m.id = t.id and m.version = t.version
        and (m.id <> all($4::text[]) or exists (select 1 from note_sources s where s.need = $1 and s.message = m.id))`,
      ...[need, part.map(({ id }) => id), part.map(({ version }) => version), cited],
    ],
  ]);
  return results.slice(1, -1).filter(({ count }) => count > 0).length;
}

export const write = durable(
  { input: z.object({ need: NeedOfChannel }), atOnce: { per: ({ need }) => need } },
  async (step, { need }) => {
    const parts = await step.do("gather what is new", (ctx) => unread(ctx, need));
    let notes = 0;
    let problem: string | null = null;
    for (const part of parts) {
      const work = await step.do("ask the agent", (ctx) => handOver(ctx, need, part));
      if (!work) continue;
      const said = await step.waitFor(work, { timeout: NIGHT_WAIT });
      if (said?.status === "answered") {
        const { answer } = said;
        notes += await step.do("keep the notes", (ctx) => keepNotes(ctx, need, part, answer.notes));
        continue;
      }
      problem = whyNone(said);
      // The next part would hear the same.
      if (said?.status !== "failed") break;
    }
    await step.do("say how it went", (ctx) =>
      ctx.sql.exec(
        `insert into nights (need, at, notes, problem) values ($1, now(), $2, $3)
        on conflict (need) do update set at = excluded.at, notes = excluded.notes, problem = excluded.problem`,
        ...[need, notes, problem],
      ),
    );
  },
);

/** Reads the last of what was said and has it written up. `when` tells one night from another. */
async function setOff(ctx: Ctx, need: Channel, when: string): Promise<boolean> {
  try {
    // Here and not in a Step: one that is tried again takes its next write for the one it made before.
    await catchUp(ctx, need);
  } catch (error) {
    if (whyShut(error)) return false;
    throw error;
  }
  await ctx.durable.write.start({ need }, { key: `${need} ${when}`, title: `Notes of ${CHANNELS[need]}` });
  return true;
}

/** Lets go of what was said long ago and no note rests on, and of old answers. */
async function tidy(ctx: Ctx) {
  await ctx.sql.exec("delete from questions where at < now() - $1::int * interval '1 day'", KEPT_DAYS);
  for (const need of channels) {
    const { rows } = await ctx.sql.exec<{ id: string }>(
      `select id from messages m where need = $1 and is_read and at < now() - $2::int * interval '1 day'
        and not exists (select 1 from note_sources s where s.need = m.need and s.message = m.id) limit 1000`,
      ...[need, KEPT_DAYS],
    );
    await forget(
      ctx,
      need,
      rows.map(({ id }) => id),
    );
  }
}

export const night = schedule(NIGHT, async (ctx, { slot }) => {
  for (const need of channels) await setOff(ctx, need, slot);
  await tidy(ctx);
});

export const writeNow = mutation(
  {
    title: "Write the notes now",
    description: "Turns what no night has read yet into notes, without waiting for the night",
    input: z.object({}),
    agents: false,
  },
  async (ctx) => {
    if (ctx.caller.person?.level !== "edit")
      throw new AppError("not_allowed", "Only somebody who may edit this app can start this.");
    const now = new Date().toISOString();
    const begun = await Promise.all(channels.map((need) => setOff(ctx, need, now.slice(0, 16))));
    if (!begun.includes(true)) throw new AppError("nothing_to_read", "The brain can read none of its channels now.");
  },
);
