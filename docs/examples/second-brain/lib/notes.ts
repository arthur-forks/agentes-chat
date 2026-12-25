/** The notes, for whoever may read the channel each is of. */
import { AppError, mutation, query, z } from "@agenteschat/app";
import { spoil } from "./memory";
import { asker, CHANNELS, type Channel, channels, standing } from "./places";

const Id = z.string().regex(/^\d{1,18}$/);
const Note = z.object({ id: Id, place: z.string(), title: z.string(), at: z.string() });
const notThere = () => new AppError("no_such_note", "This note is not there, or not yours to read");
const placed = <T extends { need: Channel }>({ need, ...rest }: T) => ({ ...rest, place: CHANNELS[need] });

export const notes = {
  list: query(
    {
      title: "List notes",
      description:
        "What was decided, promised and found out in the team's channels, one line for each note, the newest first",
      input: z.object({
        words: z.string().max(200).default("").describe("Only the notes with these words"),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      output: z.object({ notes: z.array(Note), more: z.boolean() }),
    },
    async (ctx, { words, limit }) => {
      const { reads } = await asker(ctx);
      const { rows } = await ctx.sql.exec<{ id: string; need: Channel; title: string; at: string }>(
        `select id, need, title, at from notes where need = any($1::text[])
          and ($2 = '' or to_tsvector('simple', title || ' ' || body) @@ websearch_to_tsquery('simple', $2)
            or strpos(lower(title), lower($2)) > 0)
        order by at desc, id desc limit $3::int + 1`,
        ...[reads, words.trim(), limit],
      );
      return { notes: rows.slice(0, limit).map(placed), more: rows.length > limit };
    },
  ),
  read: query(
    {
      title: "Read a note",
      description: "One note, with the messages it was made of",
      input: z.object({ note: Id }),
      output: Note.extend({
        text: z.string(),
        sources: z.array(z.object({ message: z.string(), who: z.string(), text: z.string(), at: z.string() })),
      }),
    },
    async (ctx, { note }) => {
      const { reads } = await asker(ctx);
      const [found, sources] = await ctx.sql.batch([
        ["select id, need, title, body as text, at from notes where id = $1 and need = any($2::text[])", note, reads],
        [
          `select m.id as message, m.who, left(m.body, 1000) as text, m.at
          from note_sources s join messages m on m.need = s.need and m.id = s.message
          where s.note = $1 and s.need = any($2::text[]) order by m.at, m.id`,
          ...[note, reads],
        ],
      ]);
      const [one] = (found?.rows ?? []) as { id: string; need: Channel; title: string; text: string; at: string }[];
      if (!one) throw notThere();
      return { ...placed(one), sources: (sources?.rows ?? []) as Record<"message" | "who" | "text" | "at", string>[] };
    },
  ),
  drop: mutation(
    {
      title: "Delete a note",
      description: "Deletes a note that is wrong. What was said stays where it was said, and no night writes it again.",
      input: z.object({ note: Id }),
      agents: false,
    },
    async (ctx, { note }) => {
      const { reads } = await asker(ctx);
      if (ctx.caller.person?.level !== "edit")
        throw new AppError("not_allowed", "Only somebody who may edit this app can delete a note.");
      const its = "select id from notes where id = $1 and need = any($2::text[])";
      await ctx.sql.batch([
        ...spoil(`p.note in (${its})`, note, reads),
        [`delete from notes where id in (${its})`, note, reads],
      ]);
    },
  ),
  places: query(
    {
      title: "What the brain reads",
      description: "The channels the notes come from: whether you can read each, and how its last night went",
      input: z.object({}),
      output: z.object({
        places: z.array(
          z.object({
            place: z.string(),
            stands: z.enum(["open", "not_theirs", "private", "gone", "taken_back"]),
            waiting: z
              .number()
              .int()
              .nullable()
              .describe("Messages the next night will read. Null: not for you to know"),
            night: z.object({ at: z.string(), notes: z.number().int(), problem: z.string().nullable() }).nullable(),
          }),
        ),
      }),
      agents: false,
    },
    async (ctx) => {
      const { person } = ctx.caller;
      if (!person) throw new AppError("nobody_asked", "This is for a person to look at.");
      const [how, found] = await Promise.all([
        standing(ctx, person.id),
        ctx.sql.exec<{ need: Channel; waiting: number; at: string | null; notes: number; problem: string | null }>(
          `select c.need, (select count(*)::int from messages m where m.need = c.need and not m.is_read) as waiting,
            n.at, coalesce(n.notes, 0) as notes, n.problem
          from unnest($1::text[]) as c (need) left join nights n on n.need = c.need`,
          channels,
        ),
      ]);
      return {
        places: channels.map((need) => {
          const its = found.rows.find((row) => row.need === need);
          const isOpen = how[need] === "open";
          return {
            ...{ place: CHANNELS[need], stands: how[need] },
            waiting: isOpen ? (its?.waiting ?? 0) : null,
            night: isOpen && its?.at ? { at: its.at, notes: its.notes, problem: its.problem } : null,
          };
        }),
      };
    },
  ),
};
