/**
 * What the brain keeps, and how it forgets. Everything that is made of a message goes with it: the notes that rest on it,
 * and the answers that were made of the message or of such a note.
 *
 * Whoever makes something of a message, changes it or takes it away first holds its row (`HOLD`). So a note that is being
 * written while its message is deleted either is there to be found, or finds the message gone.
 */
import type { ChannelMessage, Ctx } from "@agenteschat/app";
import type { Channel, Shelf } from "./places";

type Statement = [text: string, ...values: unknown[]];
export const HOLD = "select 1 from messages where need = $1 and id = any($2::text[]) order by id for update";

/** Lets go of the answers made of these passages. The question stays, for whoever asked to ask it again. */
export const spoil = (which: string, ...values: unknown[]): Statement[] => [
  [
    `update questions set state = 'changed', answer = null, problem = null
    where id in (select question from passages p where ${which})`,
    ...values,
  ],
  [`delete from passages where question in (select question from passages p where ${which})`, ...values],
];

const OF_OLDER = `select s.note from note_sources s join messages m on m.need = s.need and m.id = s.message
  where s.need = $1 and s.message = any($2::text[]) and s.version <> m.version`;
/** Lets go of what was made of these messages as they were before. A note's other messages wait for another night. */
const dropOlder = (need: Channel, ids: string[]): Statement[] => [
  [
    `update messages m set is_read = false from note_sources s
    where m.need = s.need and m.id = s.message and s.note in (${OF_OLDER})`,
    ...[need, ids],
  ],
  ...spoil(
    `p.note in (${OF_OLDER}) or exists (
      select 1 from messages m where m.need = p.need and m.id = p.message and m.version <> p.version
        and p.need = $1 and p.message = any($2::text[]))`,
    ...[need, ids],
  ),
  [`delete from notes where id in (${OF_OLDER})`, need, ids],
];

export type Heard = Pick<ChannelMessage, "id" | "thread" | "text" | "at" | "author">;

/**
 * Keeps what was said, by its id: hearing it twice does nothing, and an edit takes the place of the words before.
 * `since`: only while the place is still read up to there, which it no longer is once somebody took it back.
 */
export async function keep(ctx: Ctx, need: Channel, heard: Heard[], since: string | null = null) {
  // What an app posted says what that app read, not what the team did.
  const said = heard.filter(({ text, author }) => text.trim() !== "" && author.type !== "app");
  if (said.length > 0) {
    const ids = said.map(({ id }) => id);
    const rows = said.map(({ id, thread, author, text, at }) => ({ id, thread, who: author.name, body: text, at }));
    await ctx.sql.batch([
      [HOLD, need, ids],
      [
        `with reading as (select 1 from read_until where need = $1 and since = $3 for share)
        insert into messages as m (need, id, thread, who, body, at)
        select $1, s.id, s.thread, s.who, s.body, s.at
        from jsonb_to_recordset($2::jsonb) as s (id text, thread text, who text, body text, at timestamptz)
        where $3::text is null or exists (select 1 from reading)
        order by s.id
        on conflict (need, id) do update
          set who = excluded.who, body = excluded.body, version = m.version + 1, is_read = false
          where m.body <> excluded.body`,
        ...[need, JSON.stringify(rows), since],
      ],
      ...dropOlder(need, ids),
    ]);
  }
  await forget(
    ctx,
    need,
    heard.filter(({ text }) => text.trim() === "").map(({ id }) => id),
  );
}

/** Forgets these messages, and all that was made of them. */
export async function forget(ctx: Ctx, need: Channel, ids: string[]) {
  if (ids.length === 0) return;
  await ctx.sql.batch([
    [HOLD, need, ids],
    ["update messages set version = version + 1 where need = $1 and id = any($2::text[])", need, ids],
    ...dropOlder(need, ids),
    ["delete from messages where need = $1 and id = any($2::text[])", need, ids],
  ]);
}

/** Lets go of the answers made of these files or pages. Null: of every one of the place. */
export async function forgetShelved(ctx: Ctx, need: Shelf, ids: string[] | null) {
  if (ids?.length === 0) return;
  const its = "p.need = $1 and ($2::text[] is null or p.page = any($2::text[]) or p.file = any($2::text[]))";
  await ctx.sql.batch(spoil(its, need, ids));
}
