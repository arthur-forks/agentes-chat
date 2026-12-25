/** How what is said comes in: each message as it is written, and every few minutes whatever that missed. */
import { type Ctx, type Message, schedule } from "@agenteschat/app";
import { forget, keep, type Statement, spoilShelved } from "./memory";
import { type Channel, channels, isChannel, isShelf, type Shelf, shelves, whyShut } from "./places";
import { startLeft } from "./questions";

export async function hear(ctx: Ctx, message: Message) {
  for (const { need } of message.ways) {
    if (!need || !isChannel(need)) continue;
    if (message.change === "deleted" || !message.author) await forget(ctx, need, [message.id]);
    else await keep(ctx, need, [{ ...message, author: message.author }]);
  }
}

/** A person took a place back, or gave another in its stead: everything of it goes. */
export async function takenBack(ctx: Ctx, what: { need: string } | { person: string }) {
  // What is read in a person's name is shown to them and never kept.
  if (!("need" in what)) return;
  await forgetPlace(ctx, what.need);
}
async function forgetPlace(ctx: Ctx, need: string) {
  // First, so that nothing that is being read right now is written down after this.
  await ctx.sql.exec("delete from read_until where need = $1", need);
  if (isShelf(need)) {
    await ctx.sql.batch(spoilShelved(need, null));
    return;
  }
  if (!isChannel(need)) return;
  await ctx.sql.exec("delete from nights where need = $1", need);
  for (;;) {
    const { rows } = await ctx.sql.exec<{ id: string }>("select id from messages where need = $1 limit 500", need);
    if (rows.length === 0) return;
    await forget(
      ctx,
      need,
      rows.map(({ id }) => id),
    );
  }
}

const readUntil = async (ctx: Ctx, need: string) =>
  (
    await ctx.sql.exec<{ since: string; whole: boolean }>(
      "select since, is_whole as whole from read_until where need = $1",
      need,
    )
  ).rows[0];
/** Moves on from `before`, unless somebody took the place back meanwhile. */
const readOn = (need: string, before: string, since: string): Statement => [
  "update read_until set since = $3 where need = $1 and since = $2",
  ...[need, before, since],
];
const begin = (need: string, since: string): Statement => [
  `insert into read_until (need, since) values ($1, $2)
  on conflict (need) do update set since = excluded.since, is_whole = false`,
  ...[need, since],
];
const end = (ctx: Ctx, need: string, since: string) =>
  ctx.sql.exec("update read_until set is_whole = true where need = $1 and since = $2", need, since);

/** Reads the whole channel, and forgets what isn't in it any more. */
async function readAll(ctx: Ctx, need: Channel) {
  const { rows } = await ctx.sql.exec<{ now: string }>("select now() as now");
  const first = await ctx.needs[need].history();
  const { since } = first;
  await ctx.sql.exec(...begin(need, since));
  const there: string[] = [];
  for (let page = first; ; page = await ctx.needs[need].history({ after: page.next })) {
    await keep(ctx, need, page.messages, since);
    there.push(...page.messages.map(({ id }) => id));
    if (page.next === null) break;
  }
  const { rows: gone } = await ctx.sql.exec<{ id: string }>(
    // What came in while this read is newer, and is there.
    "select id from messages where need = $1 and kept_at < $2 and id <> all($3::text[])",
    ...[need, rows[0]?.now, there],
  );
  for (let at = 0; at < gone.length; at += 500)
    await forget(
      ctx,
      need,
      gone.slice(at, at + 500).map(({ id }) => id),
    );
  await end(ctx, need, since);
}

/**
 * What changed in a channel since it was last looked at. Its message handler hears of nearly all of it at once. This alone
 * tells of a thread that became confidential, and of what was said while the app was away for long.
 */
export async function catchUp(ctx: Ctx, need: Channel) {
  const read = await readUntil(ctx, need);
  if (!read?.whole) return readAll(ctx, need);
  for (let { since } = read; ; ) {
    const heard = await ctx.needs[need].changes(since);
    if (heard.startOver) return readAll(ctx, need);
    await keep(ctx, need, heard.changed, since);
    await forget(ctx, need, heard.gone);
    await ctx.sql.exec(...readOn(need, since, heard.since));
    if (!heard.more) return;
    since = heard.since;
  }
}

/**
 * A file or a page that was changed or is gone takes the answers with it that were made of it. How far the place was read
 * moves on first and in the same transaction: a question that is being written down either is there to be found, or finds
 * that it moved (`ask`).
 */
async function lookThrough(ctx: Ctx, need: Shelf) {
  const place = ctx.needs[need];
  const from = async () => {
    const { since } = await place.list({ limit: 1 });
    await ctx.sql.batch([begin(need, since), ...spoilShelved(need, null)]);
  };
  const read = await readUntil(ctx, need);
  if (!read) return from();
  for (let { since } = read; ; ) {
    const heard = await place.changes(since);
    if (heard.startOver) return from();
    const ids = [...heard.changed.map(({ id }) => id), ...heard.gone];
    await ctx.sql.batch([readOn(need, since, heard.since), ...spoilShelved(need, ids)]);
    if (!heard.more) return;
    since = heard.since;
  }
}

export const look = schedule({ every: "5 minutes" }, async (ctx) => {
  for (const need of [...channels, ...shelves]) {
    try {
      await (isChannel(need) ? catchUp(ctx, need) : lookThrough(ctx, need));
    } catch (error) {
      const why = whyShut(error);
      if (!why) throw error;
      // One that turned private may be opened again by a member, and shows to nobody until then. A channel that is gone
      // takes what it held with it. What is taken back, `takenBack` hears of.
      if (why === "gone") await forgetPlace(ctx, need);
    }
  }
  await startLeft(ctx);
});
