/** Turning the number on, and how far that came. For whoever may change the app: agents are never offered these. */
import { AppError, mutation, PlatformError, query, z } from "@agenteschat/app";
import { HISTORY_TRIES } from "./limits";
import { askMeta, forPerson, readNumber } from "./meta";

const Account = z.enum(["connected", "missing", "broken"]);
const Setup = z.object({
  accounts: z.object({ meta_app: Account, number: Account }),
  number: z.string().nullable(),
  name: z.string().nullable(),
  on: z.boolean(),
  heard: z.boolean(),
  phone: z
    .object({
      number: z.string(),
      name: z.string().nullable(),
      state: z.enum(["asked", "paired", "over", "leaving"]),
      wasPaired: z.boolean(),
      code: z.string().nullable().describe("What to type on the phone. Only for whoever may change this app"),
      codeUntil: z.string().nullable(),
      problem: z.string().nullable(),
      downSince: z.string().nullable().describe("Since when WhatsApp can't be reached"),
      history: z.object({ left: z.number().int(), lost: z.number().int() }),
    })
    .nullable(),
});

/** What `get` gives of an account, or why it gives nothing. */
async function lookAt<T>(get: () => Promise<T>): Promise<{ is: z.infer<typeof Account>; its?: T }> {
  try {
    return { is: "connected", its: await get() };
  } catch (error) {
    if (!(error instanceof PlatformError)) throw error;
    if (error.code === "not_bound") return { is: "missing" };
    if (error.code === "needs_reconnect") return { is: "broken" };
    throw error;
  }
}

export const setup = {
  state: query(
    { description: "How far the WhatsApp number is set up", input: z.object({}), output: Setup, agents: false },
    async (ctx) => {
      const app = await lookAt(() => ctx.accounts.meta_app.get());
      const number = await lookAt(() => ctx.accounts.number.get());
      const [on, heard, phones] = await ctx.sql.batch([
        ["select phone_number_id as id, number, name from setup order by on_since desc limit 1"],
        ["select exists (select 1 from messages where incoming and way = 'meta') as heard"],
        [
          `select number, name, state, paired_at is not null as "wasPaired", case when $1 then code end as code, case when $1 then code_until end as "codeUntil", problem,
            down_since as "downSince", (select jsonb_build_object('left', count(*) filter (where tries < ${HISTORY_TRIES}),
              'lost', count(*) filter (where tries >= ${HISTORY_TRIES})) from phone_history where phone = p.id and done_at is null) as history
          from phones p`,
          ctx.caller.person?.level === "edit",
        ],
      ]);
      const last = on?.rows[0] as { id: string; number: string; name: string } | undefined;
      // With another number connected since, that one is still to be turned on. One whose token is over stays on.
      const its = number.is === "broken" || last?.id === number.its?.phone_number_id ? last : undefined;
      return {
        accounts: { meta_app: app.is, number: number.is },
        ...{ number: its?.number ?? null, name: its?.name ?? null },
        ...{ on: its !== undefined, heard: heard?.rows[0]?.heard === true },
        phone: (phones?.rows[0] ?? null) as z.infer<typeof Setup>["phone"],
      };
    },
  ),
  turnOn: mutation(
    {
      title: "Turn the number on",
      description: "Registers the number with Meta where it isn't, and has its messages sent to this app",
      input: z.object({}),
      output: z.object({ number: z.string(), name: z.string() }),
      agents: false,
    },
    async (ctx) => {
      if (ctx.caller.person?.level !== "edit")
        throw new AppError("not_yours_to_change", "Ask someone who may change this app to turn the number on.");
      let doing = "Reading the number";
      try {
        const { phone_number_id, account_id, pin } = await ctx.accounts.number.get();
        const { status } = await readNumber(ctx);
        // A second time would only use up Meta's ten tries in three days.
        if (status !== "CONNECTED") {
          doing = "Registering the number";
          const path = `${encodeURIComponent(phone_number_id)}/register`;
          await askMeta(ctx, path, { messaging_product: "whatsapp", pin });
        }
        doing = "Having the messages sent here";
        await askMeta(ctx, `${encodeURIComponent(account_id)}/subscribed_apps`, {});
        doing = "Reading the number again";
        const { display_phone_number: number, verified_name: name } = await readNumber(ctx);
        await ctx.sql.exec(
          `insert into setup (phone_number_id, number, name) values ($1, $2, $3)
          on conflict (phone_number_id) do update set number = excluded.number, name = excluded.name, on_since = now()`,
          ...[phone_number_id, number, name],
        );
        return { number, name };
      } catch (error) {
        throw await forPerson(ctx, doing, error);
      }
    },
  ),
};
