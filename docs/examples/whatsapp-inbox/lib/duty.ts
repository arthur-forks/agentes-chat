/** Who is on duty, and what they are notified of: each conversation that waits, until somebody dealt with it. */
import { AppError, type Ctx, mutation, PlatformError, query, z } from "@agenteschat/app";
import { WAITS } from "./waiting";

/** The most that change at once. What is left comes with the next look, five minutes later at most. */
const AT_ONCE = 100;
/** A row of `told` with what is so by now. */
interface Told {
  conversation: string;
  person: string;
  waits: boolean;
  name: string;
}

/**
 * Makes what the people on duty are notified of agree with what waits. Whom to tell is written down first, in one statement,
 * and only what is written down is told: so a call that ends anywhere in here leaves nothing that the next look doesn't
 * find. It looks again after it acted, for what another call changed meanwhile.
 */
export async function tellDuty(ctx: Ctx) {
  for (let i = 0; i < 4; i++) {
    await ctx.sql.exec(
      `insert into told (conversation, person)
      select c.id, d.person from conversations c cross join duty d
      where ${WAITS} and not exists (select 1 from told t where t.conversation = c.id and t.person = d.person)
      order by c.id desc limit ${AT_ONCE} on conflict do nothing`,
    );
    // The platform takes a notification away by itself where the app was archived or closed to somebody, and tells no app:
    // so each is raised again after an hour. Whoever has it hears nothing of that, nor whoever put it away.
    const { rows } = await ctx.sql.exec<Told>(
      `select * from (
        select t.conversation, t.person, t.at, d.person is not null and ${WAITS} as waits,
          left(coalesce(c.name, '+' || c.number, 'Someone'), 50) as name
        from told t join conversations c on c.id = t.conversation left join duty d on d.person = t.person
      ) one where not waits or at is null or at < now() - interval '1 hour'
      order by conversation desc limit ${AT_ONCE}`,
    );
    if (rows.length === 0) return;
    const raised: Told[] = [];
    const over: Told[] = [];
    for (const one of rows) {
      if (one.waits && (await raise(ctx, one))) raised.push(one);
      if (one.waits) continue;
      await ctx.notifications.resolve(keyOf(one));
      over.push(one);
    }
    await ctx.sql.exec(
      `insert into told (conversation, person, at) select *, now() from unnest($1::bigint[], $2::text[])
      on conflict (conversation, person) do update set at = excluded.at`,
      ...both(raised),
    );
    await ctx.sql.exec(
      "delete from told where (conversation, person) in (select * from unnest($1::bigint[], $2::text[]))",
      ...both(over),
    );
  }
}
const both = (rows: Told[]) => [rows.map(({ conversation }) => conversation), rows.map(({ person }) => person)];
const keyOf = ({ conversation, person }: Told) => `waits:${conversation}:${person}`;

/** Whether they were notified. Whoever can't be any more is on duty no longer. */
async function raise(ctx: Ctx, one: Told): Promise<boolean> {
  const { conversation, person, name } = one;
  try {
    await ctx.notifications.raise({
      key: keyOf(one),
      to: { person },
      title: `${name} waits for an answer`,
      link: `/inbox/${conversation}`,
      waits: true,
    });
    return true;
  } catch (error) {
    if (!(error instanceof PlatformError) || error.retryable) throw error;
    // They left, or the app isn't open to them any more.
    if (error.code !== "needs_approval" && error.code !== "invalid_input") throw error;
    await ctx.sql.exec("delete from duty where person = $1", person);
    return false;
  }
}

export const duty = {
  who: query(
    {
      title: "Who is on duty",
      description: "Who is notified of each conversation that waits for an answer",
      input: z.object({}),
      output: z.object({ people: z.array(z.object({ id: z.string(), name: z.string() })) }),
    },
    async (ctx) => {
      const { rows } = await ctx.sql.exec<{ id: string; name: string }>(
        "select person as id, name from duty order by since, person limit 50",
      );
      return { people: rows };
    },
  ),
  set: mutation(
    {
      title: "Go on or off duty",
      description: "Puts whoever asks on duty, or takes them off it",
      input: z.object({ on: z.boolean() }),
      agents: false,
    },
    async (ctx, { on }) => {
      const { person } = ctx.caller;
      if (!person) throw new AppError("nobody_asked", "Only a person can be on duty");
      if (on)
        await ctx.sql.exec(
          "insert into duty (person, name) values ($1, $2) on conflict (person) do update set name = excluded.name",
          ...[person.id, person.name],
        );
      else await ctx.sql.exec("delete from duty where person = $1", person.id);
      await tellDuty(ctx);
    },
  ),
};
