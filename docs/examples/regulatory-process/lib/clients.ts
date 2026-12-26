/** The clients: who they are, whom they belong to, and which of their accounts at the portals are missing. */
import { type AccountChange, AppError, type Ctx, mutation, query, z } from "@agenteschat/app";
import { reopen, stop, wake } from "./cases";
import { CLIENTS, PASTED } from "./limits";
import { PORTALS, PortalName, portalOf, portals } from "./portals";

const Key = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
  .describe("Small letters, digits and dashes. The accounts at the portals are connected under the same key");
const Client = z.object({
  id: Key,
  name: z.string().trim().min(1).max(200),
  email: z.email().max(200),
  keeper: z.string().nullable().describe("The person who looks after them, in whose mailbox the drafts are made"),
  papers: z.array(PortalName).min(1),
  isActive: z.boolean(),
});
type Client = z.infer<typeof Client>;

const list = query(
  {
    description: "Every client with the portals each has no working account for, and what the portals are",
    input: z.object({}),
    output: z.object({
      portals: z.array(z.object({ id: PortalName, name: z.string(), paper: z.string(), account: z.string() })),
      clients: z.array(Client.extend({ email: z.string(), missing: z.array(PortalName) })),
    }),
  },
  async (ctx) => {
    const [{ rows }, ...accounts] = await Promise.all([
      ctx.sql.exec<Client>(
        'select id, name, email, keeper, papers, is_active as "isActive" from clients order by name, id limit 1000',
      ),
      ...portals.map((portal) => ctx.accounts[PORTALS[portal].account].list()),
    ]);
    const connected = accounts.map(
      (some) => new Set(some.flatMap((one) => (one.state === "connected" ? [one.key] : []))),
    );
    return {
      portals: portals.map((id) => ({
        id,
        name: PORTALS[id].name,
        paper: PORTALS[id].paper,
        account: PORTALS[id].account,
      })),
      clients: rows.map((row) => ({
        ...row,
        missing: portals.filter((portal, at) => row.papers.includes(portal) && !connected[at]?.has(row.id)),
      })),
    };
  },
);

async function requireRoom(ctx: Ctx, ids: string[]) {
  const { rows } = await ctx.sql.exec<{ others: number }>(
    "select count(*)::int as others from clients where id <> all($1)",
    ids,
  );
  if ((rows[0]?.others ?? 0) + ids.length > CLIENTS)
    throw new AppError("too_many", `This app looks after ${CLIENTS} clients at most`);
}

const save = mutation(
  { description: "Adds a client, or changes one", input: Client.extend({ isNew: z.boolean() }) },
  async (ctx, { isNew, ...its }) => {
    await requireRoom(ctx, [its.id]);
    const values = [its.id, its.name, its.email, its.keeper, its.papers, its.isActive];
    const { count } = await ctx.sql.exec(
      isNew
        ? "insert into clients (id, name, email, keeper, papers, is_active) values ($1, $2, $3, $4, $5, $6) on conflict do nothing"
        : "update clients set name = $2, email = $3, keeper = $4, papers = $5, is_active = $6 where id = $1",
      ...values,
    );
    if (count === 0 && isNew) throw new AppError("taken", "Another client has this key");
    if (count === 0) throw new AppError("not_found", "This client isn't here any more");
  },
);

/** Rows as a spreadsheet copies them: key, name and email, with a tab, a semicolon or a comma between. */
function rowsOf(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length > PASTED) throw new AppError("too_many", `At most ${PASTED} clients at a time`);
  const seen = new Set<string>();
  return lines.map((line, at) => {
    const [id = "", name = "", email = ""] = line.split(/[\t;,]/).map((cell) => cell.trim());
    const row = Client.pick({ id: true, name: true, email: true }).safeParse({ id: id.toLowerCase(), name, email });
    if (!row.success || seen.has(row.data.id)) {
      const what = row.success
        ? "its key is there twice"
        : `its ${String(row.error.issues[0]?.path[0] ?? "key").replace("id", "key")} isn't right`;
      throw new AppError("bad_row", `Row ${at + 1} wasn't understood: ${what}. Nothing was added`);
    }
    seen.add(row.data.id);
    return row.data;
  });
}

const paste = mutation(
  {
    description:
      "Adds many clients at once, a row for each: key, name, email. One that is there gets the name and email",
    input: z.object({
      rows: z.string().max(200_000),
      keeper: z.string().nullable(),
      papers: z.array(PortalName).min(1),
    }),
  },
  async (ctx, { rows: text, keeper, papers }) => {
    const rows = rowsOf(text);
    if (rows.length === 0) throw new AppError("empty", "There is no row to add");
    await requireRoom(
      ctx,
      rows.map(({ id }) => id),
    );
    await ctx.sql.exec(
      `insert into clients (id, name, email, keeper, papers)
      select id, name, email, $4, $5::text[] from unnest($1::text[], $2::text[], $3::text[]) as t (id, name, email)
      on conflict (id) do update set name = excluded.name, email = excluded.email`,
      ...[rows.map(({ id }) => id), rows.map(({ name }) => name), rows.map(({ email }) => email), keeper, papers],
    );
    return { clients: rows.length };
  },
);

const remove = mutation(
  {
    description: "Removes a client with all of their documents, accounts and sign-ins. It can't be taken back",
    input: z.object({ client: Key }),
    agents: false,
  },
  async (ctx, { client }) => {
    await stop(ctx, client);
    for (const portal of portals) {
      const { account, keeps } = PORTALS[portal];
      if ((await ctx.accounts[account].list()).some(({ key }) => key === client))
        await ctx.accounts[account].remove(client);
      if (keeps) await ctx.needs[portal].deleteProfile(client);
    }
    await ctx.files.deletePrefix(`clients/${client}/`);
    await ctx.sql.exec("delete from clients where id = $1", client);
  },
);

/** An account was connected: what waited for it goes on by itself. */
export const portalChanged =
  (account: string) =>
  async (ctx: Ctx, { key, state }: AccountChange) => {
    if (state !== "connected" && state !== "replaced") return;
    await reopen(ctx, { client: key, paper: portalOf(account), whys: ["password", "account"] });
  };

/** Somebody lent the app their mailbox: the drafts that waited for it are made. */
export async function mailChanged(ctx: Ctx, { key, state }: AccountChange) {
  if (state !== "connected" && state !== "replaced") return;
  const { rows } = await ctx.sql.exec<{ client: string; month: string }>(
    `select s.client, s.month from cases s join clients c on c.id = s.client
    where c.keeper = $1 and s.draft is null and s.mail_why is not null and not s.is_running`,
    key,
  );
  for (const { client, month } of rows) await wake(ctx, client, month);
}

export const clients = { list, save, paste, remove };
