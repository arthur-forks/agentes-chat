/** What the brain has on a question, of what whoever asks may read themselves. */
import { type Ctx, PlatformError } from "@agenteschat/app";
import { MESSAGES_FOUND, NOTES_FOUND, PASSAGE_CHARS, SHELVED_FOUND } from "./limits";
import { type Asker, type Channel, isShelf, type Shelf } from "./places";

export type Passage = {
  need: Channel | Shelf;
  note: string | null;
  message: string | null;
  page: string | null;
  file: string | null;
  title: string;
  body: string;
};
const NONE = { note: null, message: null, page: null, file: null };

/** Any of the words: a question holds many that its answer doesn't. */
const anyOf = (question: string) =>
  [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 30).join(" or ");

export async function find(ctx: Ctx, asker: Asker, question: string): Promise<Passage[]> {
  const found = await ctx.workspace.search(question, { limit: 30 }).catch((error) => {
    // This server can't search for apps. The brain's own words are still here.
    if (error instanceof PlatformError && error.code === "unreachable") return [];
    throw error;
  });
  const said = found.filter(({ kind }) => kind === "message").map(({ id }) => id);
  const words = anyOf(question);
  const [notes, messages] = await ctx.sql.batch([
    [
      // By its own words, or by those of a message it rests on.
      `select n.id, n.need, n.title, n.body from notes n
      left join lateral (select min(array_position($3::text[], s.message)) as nth from note_sources s where s.note = n.id) f on true
      where n.need = any($1::text[])
        and (f.nth is not null or to_tsvector('simple', n.title || ' ' || n.body) @@ websearch_to_tsquery('simple', $2))
      order by ts_rank(to_tsvector('simple', n.title || ' ' || n.body), websearch_to_tsquery('simple', $2)) desc, f.nth, n.id desc
      limit $4::int`,
      ...[asker.reads, words, said, NOTES_FOUND],
    ],
    [
      `select m.id, m.need, m.who, left(m.body, $5::int) as body from messages m
      where m.need = any($1::text[])
        and (m.id = any($3::text[]) or to_tsvector('simple', m.body) @@ websearch_to_tsquery('simple', $2))
      order by ts_rank(to_tsvector('simple', m.body), websearch_to_tsquery('simple', $2)) desc,
        array_position($3::text[], m.id), m.at desc
      limit $4::int`,
      ...[asker.reads, words, said, MESSAGES_FOUND, PASSAGE_CHARS],
    ],
  ]);
  const passages: Passage[] = [
    ...((notes?.rows ?? []) as (Record<"id" | "title" | "body", string> & { need: Channel })[]).map(
      ({ id, ...one }) => ({
        ...{ ...NONE, ...one, note: id },
      }),
    ),
    ...((messages?.rows ?? []) as (Record<"id" | "who" | "body", string> & { need: Channel })[]).map(
      ({ id, who, need, body }) => ({
        ...{ ...NONE, need, body, message: id, title: who },
      }),
    ),
  ];
  for (const { need, kind, id, title, text } of found) {
    if (!isShelf(need) || (kind !== "page" && kind !== "file")) continue;
    if (passages.filter(({ page, file }) => page ?? file).length === SHELVED_FOUND) break;
    if (kind === "file") {
      if (await ctx.workspace.canSee(asker.id, { file: id }))
        passages.push({ ...NONE, need, file: id, title, body: text });
      continue;
    }
    const page = (await ctx.workspace.canSee(asker.id, { page: id })) && (await ctx.needs.handbook.read(id));
    if (page) passages.push({ ...NONE, need, page: id, title, body: page.text.slice(0, PASSAGE_CHARS) });
  }
  return passages;
}

/** Whether somebody may still see all of these. What an answer was made of may have closed to them since. */
export async function seesAll(
  ctx: Ctx,
  asker: Asker,
  passages: Pick<Passage, "need" | "page" | "file">[],
): Promise<boolean> {
  const sees = await Promise.all(
    passages.map(({ need, page, file }) => {
      if (page) return ctx.workspace.canSee(asker.id, { page });
      if (file) return ctx.workspace.canSee(asker.id, { file });
      return asker.reads.some((one) => one === need);
    }),
  );
  return !sees.includes(false);
}
