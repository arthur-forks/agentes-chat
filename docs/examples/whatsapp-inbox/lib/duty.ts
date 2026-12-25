/** Who is on duty, and what they are notified of: each conversation that waits, until somebody dealt with it. */
import { AppError, type Ctx, mutation, PlatformError, query, z } from "@agenteschat/app";
import { WAITS } from "./waiting";

/** The most that change at once. What is left comes with the next look, five minutes later at most. */
const AT_ONCE = 100;

/**
 * Makes what the people on duty are notified of agree with what waits. It acts, writes that down and looks again: so of two
 * calls at once, whichever comes last puts right what the other one couldn't know.
 */
export async function tellDuty(ctx: Ctx) {
  for (let i = 0; i < 4; i++) {
    const { rows } = await ctx.sql.exec<{ conversation: string; person: string; waits: boolean; name: string }>(
      `with due as (
        select c.id as conversation, d.person from conversations c cross join duty d where ${WAITS}
      )
      select c.id as conversation, coalesce(due.person, told.person) as person, due.person is not null as waits,
        left(coalesce(c.name, '+' || c.number, 'Someone'), 50) as name
      from due full join told on told.conversation = due.conversation and told.person = due.person
        join conversations c on c.id = coalesce(due.conversation, told.conversation)
      where due.person is null or told.person is null
      order by c.id desc limit ${AT_ONCE}`,
    );
    if (rows.length === 0) return;
    for (const one of rows) await (one.waits ? raise(ctx, one) : lower(ctx, one));
  }
}

const keyOf = ({ conversation, person }: { conversation: string; person: string }) => `waits:${conversation}:${person}`;

async function raise(ctx: Ctx, one: { conversation: string; person: string; name: string }) {
  const { conversation, person, name } = one;
  try {
    await ctx.notifications.raise({
      key: keyOf(one),
      to: { person },
      title: `${name} waits for an answer`,
      link: `/inbox/${conversation}`,
      waits: true,
    });
  } catch (error) {
    if (!(error instanceof PlatformError) || error.retryable) throw error;
    // They left, or the app isn't open to them anymore: then they are on duty no longer.
    if (error.code !== "needs_approval" && error.code !== "invalid_input") throw error;
    await ctx.sql.exec("delete from duty where person = $1", person);
    return;
  }
  await ctx.sql.exec(
    "insert into told (conversation, person) values ($1, $2) on conflict do nothing",
    conversation,
    person,
  );
}

async function lower(ctx: Ctx, one: { conversation: string; person: string }) {
  await ctx.notifications.resolve(keyOf(one));
  await ctx.sql.exec("delete from told where conversation = $1 and person = $2", one.conversation, one.person);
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
