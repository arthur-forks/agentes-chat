/** Who hears of a month, and when: nobody, unless its date is near and something of it isn't done. */
import { type Ctx, PlatformError, schedule } from "@agenteschat/app";
import { STANDS, setOff, UNFINISHED } from "./cases";
import { DAY, now } from "./clock";
import { MORNING, RISK_DAYS } from "./limits";

const keyOf = (month: string, keeper: string) => `risk:${month}:${keeper}`;

/** What isn't done of the months near their date, by who looks after it. */
const UNDONE = `select s.month, m.due, coalesce(c.keeper, '') as keeper, count(*)::int as clients,
    count(*) filter (where s.state = 'hand')::int as hand, count(*) filter (where s.state = 'mail')::int as mail
  from ${STANDS} s join months m on m.month = s.month join clients c on c.id = s.client
  where s.state = any($1) and m.due < $2 group by 1, 2, 3 order by 1, 3`;

/** Takes a notice away once nothing is left of what it was about. */
export async function calm(ctx: Ctx) {
  const { rows } = await ctx.sql.exec<{ month: string; keeper: string }>(
    `select w.month, w.keeper from warned w where not exists (
      select 1 from ${STANDS} s join clients c on c.id = s.client
      where s.month = w.month and coalesce(c.keeper, '') = w.keeper and s.state = any($1))`,
    UNFINISHED,
  );
  for (const { month, keeper } of rows) {
    await ctx.notifications.resolve(keyOf(month, keeper));
    await ctx.sql.exec("delete from warned where month = $1 and keeper = $2", month, keeper);
  }
}

async function warn(ctx: Ctx) {
  const until = new Date((await now(ctx)).getTime() + RISK_DAYS * DAY);
  const { rows } = await ctx.sql.exec<
    Record<"month" | "due" | "keeper", string> & Record<"clients" | "hand" | "mail", number>
  >(UNDONE, UNFINISHED, until);
  for (const { month, keeper, clients, hand, mail } of rows) {
    const working = clients - hand - mail;
    const says = [
      hand > 0 && `${hand} need${hand === 1 ? "s" : ""} you`,
      mail > 0 && `${mail} without a draft`,
      working > 0 && `${working} still being collected`,
    ];
    const notice = {
      key: keyOf(month, keeper),
      title: `Documents of ${month}: ${clients} client${clients === 1 ? " isn't" : "s aren't"} ready`,
      line: says.filter(Boolean).join(", "),
      link: `/months/${month}`,
      waits: true,
    };
    // Written down first: what was raised and forgotten would stay in an inbox for good.
    await ctx.sql.exec("insert into warned (month, keeper) values ($1, $2) on conflict do nothing", month, keeper);
    try {
      await ctx.notifications.raise({ ...notice, to: keeper ? { person: keeper } : { level: "edit" } });
    } catch (error) {
      // Somebody the app isn't open to any more: whoever looks after the app hears it in their place.
      if (!(error instanceof PlatformError) || error.code !== "needs_approval") throw error;
      await ctx.notifications.raise({ ...notice, to: { level: "edit" } });
    }
  }
}

export const morning = schedule(MORNING, async (ctx) => {
  // One that was written down and never started, because the server ended in between.
  await setOff(ctx);
  await calm(ctx);
  await warn(ctx);
});
