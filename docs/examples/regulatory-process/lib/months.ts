/** The months: beginning one, how each stands, and one client's part of it with what a person can do about it. */
import { AppError, type Ctx, mutation, query, schedule, shownFile, z } from "@agenteschat/app";
import { reopen, STANDS, STATES, setOff, UNFINISHED, wake } from "./cases";
import { dueOf, monthOf, now } from "./clock";
import { folderOf } from "./collecting";
import { FIRST_DAY } from "./limits";
import { makeDraft } from "./mail";
import { PORTALS, PortalName } from "./portals";
import { MAIL_WHY, WHY } from "./why";

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const State = z.enum(STATES);
const Its = z.object({ client: z.string(), month: Month });
const One = Its.extend({ paper: PortalName });
/** The most clients one answer lists. The search and the counts are over all of them. */
const LISTED = 300;

/** Every client that is looked after and isn't in the month yet. Done twice, it does nothing more. */
async function begin(ctx: Ctx, month: string) {
  const [, , papers] = await ctx.sql.batch([
    ["insert into months (month, due) values ($1, $2) on conflict do nothing", month, dueOf(month)],
    ["insert into cases (client, month) select id, $1 from clients where is_active on conflict do nothing", month],
    [
      `insert into papers (client, month, paper) select c.id, $1, p.paper from clients c cross join unnest(c.papers) as p (paper)
      where c.is_active on conflict do nothing`,
      month,
    ],
  ]);
  if (papers && papers.count > 0) await setOff(ctx);
}

export const firstDay = schedule(FIRST_DAY, (ctx, { slot }) => begin(ctx, monthOf(new Date(slot))));

const list = query(
  {
    description: "The months, the newest first, with how many clients each has in each state",
    input: z.object({}),
    output: z.object({
      /** The month it is now, and how many clients it is still without. */
      now: z.string(),
      missing: z.number(),
      months: z.array(z.object({ month: z.string(), due: z.string(), counts: z.record(z.string(), z.number()) })),
    }),
  },
  async (ctx) => {
    const month = monthOf(await now(ctx));
    const [months, counts, missing] = await ctx.sql.batch([
      ["select month, due from months order by month desc limit 24"],
      [`select month, state, count(*)::int as clients from ${STANDS} s group by 1, 2`],
      [
        `select count(*)::int as clients from clients c where is_active
        and not exists (select 1 from cases where client = c.id and month = $1)`,
        month,
      ],
    ]);
    const all = (counts?.rows ?? []) as { month: string; state: string; clients: number }[];
    return {
      now: month,
      missing: (missing?.rows[0]?.clients as number) ?? 0,
      months: ((months?.rows ?? []) as { month: string; due: string }[]).map((row) => ({
        ...row,
        counts: Object.fromEntries(all.filter((one) => one.month === row.month).map((one) => [one.state, one.clients])),
      })),
    };
  },
);

const start = mutation(
  {
    description:
      "Begins this month for every client that isn't in it yet. The first day of the month does it by itself",
    input: z.object({}),
  },
  async (ctx) => {
    const month = monthOf(await now(ctx));
    await begin(ctx, month);
    return { month };
  },
);

const Listed = z.object({
  client: z.string(),
  name: z.string(),
  keeper: z.string().nullable(),
  state: State,
  got: z.number(),
  asked: z.number(),
  why: z.string().nullable(),
});
const read = query(
  {
    description: "A month's clients: those that need a person first. `state` and `search` narrow it down",
    input: z.object({ month: Month, state: State.optional(), search: z.string().max(200).optional() }),
    output: z.object({
      due: z.string().nullable(),
      isLate: z.boolean(),
      counts: z.record(z.string(), z.number()),
      /** How the month's documents came: `itself`, `person`, `agent`, `hand`. */
      came: z.record(z.string(), z.number()),
      clients: z.array(Listed),
      isMore: z.boolean(),
    }),
  },
  async (ctx, { month, state = null, search = "" }) => {
    const [months, counts, came, clients] = await ctx.sql.batch([
      ["select due from months where month = $1", month],
      [`select state as what, count(*)::int as n from ${STANDS} s where month = $1 group by 1`, month],
      ["select how as what, count(*)::int as n from papers where month = $1 and state = 'got' group by 1", month],
      [
        `select s.client, c.name, c.keeper, s.state, s.mail_why, p.got, p.asked, p.why
        from ${STANDS} s join clients c on c.id = s.client
        cross join lateral (
          select count(*) filter (where state = 'got')::int as got, count(*) filter (where state <> 'left')::int as asked,
            min(why) filter (where state = 'hand') as why
          from papers where client = s.client and month = s.month
        ) p
        where s.month = $1 and ($2::text is null or s.state = $2)
          and (strpos(lower(c.name), lower($3)) > 0 or strpos(c.id, lower($3)) > 0)
        order by array_position(array['hand', 'mail', 'collecting', 'done', 'left'], s.state), c.name, c.id limit $4`,
        ...[month, state, search.trim(), LISTED + 1],
      ],
    ]);
    const due = (months?.rows[0]?.due as string) ?? null;
    const counted = (some: typeof counts) =>
      Object.fromEntries(((some?.rows ?? []) as { what: string; n: number }[]).map(({ what, n }) => [what, n]));
    type Row = Omit<z.infer<typeof Listed>, "why"> & {
      mail_why: keyof typeof MAIL_WHY | null;
      why: keyof typeof WHY | null;
    };
    const rows = (clients?.rows ?? []) as unknown as Row[];
    return {
      due,
      isLate: due !== null && new Date(due) <= (await now(ctx)),
      counts: counted(counts),
      came: counted(came),
      clients: rows.slice(0, LISTED).map(({ mail_why, why, ...row }) => ({
        ...row,
        why: row.state === "hand" && why ? WHY[why] : row.state === "mail" && mail_why ? MAIL_WHY[mail_why] : null,
      })),
      isMore: rows.length > LISTED,
    };
  },
);

const PaperRead = z.object({
  paper: PortalName,
  name: z.string(),
  portal: z.string(),
  account: z.string(),
  state: z.enum(["open", "got", "hand", "left"]),
  how: z.enum(["itself", "person", "agent", "hand"]).nullable(),
  why: z.string().nullable(),
  /** What a person does about it: connect the account, or try again. */
  isAccount: z.boolean(),
  tries: z.number(),
  at: z.string().nullable(),
  file: shownFile.nullable(),
});
const open = query(
  {
    description: "One client's documents of a month: what came, how, and what is missing and why",
    input: Its,
    output: z.object({
      ...{ name: z.string(), email: z.string(), keeper: z.string().nullable() },
      ...{ due: z.string(), isLate: z.boolean(), state: State },
      papers: z.array(PaperRead),
      zip: shownFile.nullable(),
      /** Whether a draft is there, in whose mailbox, whether it has the zip, and why there is none. */
      draftedBy: z.string().nullable(),
      isAttached: z.boolean(),
      mailWhy: z.string().nullable(),
      /** Where files that a person adds go. */
      folder: z.string().nullable(),
    }),
  },
  async (ctx, { client, month }) => {
    type Case = Record<"name" | "email" | "due", string> &
      Record<"keeper" | "zip" | "drafted_by", string | null> & {
        state: z.infer<typeof State>;
        is_attached: boolean;
        mail_why: keyof typeof MAIL_WHY | null;
      };
    type Row = Pick<z.infer<typeof PaperRead>, "paper" | "state" | "how" | "tries" | "at"> & {
      why: keyof typeof WHY | null;
      path: string | null;
    };
    const [cases, papers] = await ctx.sql.batch([
      [
        `select c.name, c.email, c.keeper, m.due, s.state, s.zip, s.drafted_by, s.is_attached, s.mail_why
        from ${STANDS} s join clients c on c.id = s.client join months m on m.month = s.month
        where s.client = $1 and s.month = $2`,
        ...[client, month],
      ],
      [
        `select paper, state, how, why, tries, path, changed_at as at from papers
        where client = $1 and month = $2 order by array_position(array['hand', 'open', 'got', 'left'], state), paper`,
        ...[client, month],
      ],
    ]);
    const its = cases?.rows[0] as unknown as Case | undefined;
    if (!its) throw new AppError("not_found", "This client has no documents of that month");
    const rows = (papers?.rows ?? []) as unknown as Row[];
    const files = await ctx.files.show(
      [...rows.map(({ path }) => path ?? ""), its.zip ?? ""].map((path) => path || "none"),
    );
    return {
      ...{ name: its.name, email: its.email, keeper: its.keeper, due: its.due, state: its.state },
      isLate: new Date(its.due) <= (await now(ctx)) && UNFINISHED.includes(its.state),
      papers: rows.map(({ why, path, ...row }, at) => ({
        ...row,
        ...{ name: PORTALS[row.paper].paper, portal: PORTALS[row.paper].name, account: PORTALS[row.paper].account },
        why: why && WHY[why],
        isAccount: why === "password" || why === "account",
        file: path ? (files[at] ?? null) : null,
      })),
      zip: its.zip ? (files.at(-1) ?? null) : null,
      ...{ draftedBy: its.drafted_by, isAttached: its.is_attached, mailWhy: its.mail_why && MAIL_WHY[its.mail_why] },
      folder: await ctx.files.folder(`${folderOf(client, month)}by-hand/`),
    };
  },
);

const again = mutation(
  {
    description: "Tries a client's documents again from the start: one, or every one that waits for a person",
    input: Its.extend({ paper: PortalName.optional() }),
  },
  async (ctx, its) => {
    if ((await reopen(ctx, its)) === 0)
      throw new AppError("nothing_waits", "Nothing of this client waits for a person");
  },
);

/** A person did something about one that isn't there: the app stops looking for it. */
async function settle(ctx: Ctx, its: z.infer<typeof One>, set: string, ...values: unknown[]) {
  const { count } = await ctx.sql.exec(
    `update papers set ${set}, why = null, turn = turn + 1, changed_at = $4
    where client = $1 and month = $2 and paper = $3 and state in ('open', 'hand')`,
    ...[its.client, its.month, its.paper, await now(ctx), ...values],
  );
  if (count === 0) throw new AppError("there_already", "This document is there already, or was left out");
  await wake(ctx, its.client, its.month);
}

const add = mutation(
  {
    description: "Takes a file that a person got by hand as one of a client's documents",
    input: One.extend({ path: z.string().max(512) }),
    agents: false,
  },
  async (ctx, { path, ...its }) => {
    const file = path.startsWith(`${folderOf(its.client, its.month)}by-hand/`) ? await ctx.files.stat(path) : null;
    if (!file) throw new AppError("no_file", "The file isn't there. Add it again");
    await settle(ctx, its, "state = 'got', how = 'hand', path = $5, size = $6", path, file.size);
  },
);

const leave = mutation({ description: "Leaves one document of a client out of a month", input: One }, (ctx, its) =>
  settle(ctx, its, "state = 'left', how = null"),
);

const draft = mutation(
  {
    description: "Makes the draft of a client's email in the mailbox of whoever asks. It is sent to nobody",
    input: Its,
    agents: false,
  },
  async (ctx, its) => {
    const { person } = ctx.caller;
    if (!person) throw new AppError("nobody", "Only a person can ask for a draft");
    await makeDraft(ctx, its, person.id);
  },
);

export const months = { list, start, read, open, again, add, leave, draft };
