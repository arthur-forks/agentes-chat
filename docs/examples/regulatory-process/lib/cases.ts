/** A client's month: who works on it, how it stands, and how it is started or woken. */
import { type Ctx, PlatformError } from "@agenteschat/app";

/** As the page and the counts say it. A subquery and no view: a page hears of a change by the tables a statement names. */
export const STANDS = `(
  select c.*, case
    when c.draft is not null then 'done'
    when not exists (select 1 from papers p where p.client = c.client and p.month = c.month and p.state <> 'left') then 'left'
    when exists (select 1 from papers p where p.client = c.client and p.month = c.month and p.state = 'hand') then 'hand'
    when c.mail_why is not null then 'mail'
    else 'collecting' end as state
  from cases c
)`;
/** done: the draft is made. left: every document was left out. hand: a person has to. mail: only the draft is missing. */
export const STATES = ["collecting", "hand", "mail", "done", "left"] as const;
export type State = (typeof STATES)[number];
export const UNFINISHED: readonly State[] = ["collecting", "hand", "mail"];

const keyOf = (client: string, month: string, turn: number) => `${client} ${month} ${turn}`;
const startOf = ({ client, month, turn }: { client: string; month: string; turn: number }) => ({
  input: { client, month },
  ...{ key: keyOf(client, month, turn), title: `${client}: ${month}`, link: `/months/${month}/${client}` },
});

/** Something changed for a client's month: whoever works on it looks again, and where nobody does, somebody starts. */
export async function wake(ctx: Ctx, client: string, month: string) {
  const { rows } = await ctx.sql.exec<{ turn: number }>(
    `update cases set is_running = true, turn = turn + case when is_running then 0 else 1 end, mail_why = null
    where client = $1 and month = $2 returning turn`,
    ...[client, month],
  );
  if (!rows[0]) return;
  const { input, ...options } = startOf({ client, month, turn: rows[0].turn });
  const { id, started } = await ctx.durable.client.start(input, options);
  if (!started) await ctx.durable.client.send({ id }, "moved");
}

/** Starts every one that should be at work. Those that are stay as they are: a key starts once. */
export async function setOff(ctx: Ctx) {
  const { rows } = await ctx.sql.exec<{ client: string; month: string; turn: number }>(
    "select client, month, turn from cases where is_running order by month, client limit 1000",
  );
  if (rows.length > 0) await ctx.durable.client.startMany(rows.map(startOf));
}

/**
 * Tries what waits for a person once more: one document, one that was left out too, or each that waits, for one of these
 * reasons where some are given.
 */
export async function reopen(ctx: Ctx, which: { client: string; month?: string; paper?: string; whys?: string[] }) {
  const { client, month = null, paper = null, whys = null } = which;
  const { rows } = await ctx.sql.exec<{ month: string }>(
    `update papers set state = 'open', why = null, tries = 0, turn = turn + 1
    where client = $1 and (state = 'hand' or (state = 'left' and $3::text is not null)) and ($2::text is null or month = $2) and ($3::text is null or paper = $3)
      and ($4::text[] is null or why = any($4))
    returning month`,
    ...[client, month, paper, whys],
  );
  for (const month of new Set(rows.map((row) => row.month))) {
    // One that was left out, after the draft was made: there is another with it in.
    await ctx.sql.exec(
      "update cases set draft = null, drafted_by = null where client = $1 and month = $2",
      client,
      month,
    );
    await wake(ctx, client, month);
  }
  return rows.length;
}

/** Ends all that is at work for a client, with the browsers it has open. */
export async function stop(ctx: Ctx, client: string) {
  const { rows } = await ctx.sql.exec<{ client: string; month: string; turn: number }>(
    "select client, month, turn from cases where client = $1 and is_running",
    client,
  );
  for (const row of rows) {
    // Its key starts nothing anew: it says which one it is.
    const { input, ...options } = startOf(row);
    const { id } = await ctx.durable.client.start(input, options);
    await ctx.durable.client.cancel(id).catch((error) => {
      if (!(error instanceof PlatformError) || error.code !== "not_running") throw error;
    });
  }
}
