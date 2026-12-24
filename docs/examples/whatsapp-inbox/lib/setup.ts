/** Turning the number on, and how far that came. For whoever may change the app: agents are never offered these. */
import { AppError, type Ctx, mutation, PlatformError, query, z } from "@agenteschat/app";
import { askMeta, forPerson, readNumber } from "./meta";

const Setup = z.object({
  account: z.enum(["connected", "missing", "broken"]),
  number: z.string().nullable(),
  name: z.string().nullable(),
  on: z.boolean(),
  heard: z.boolean(),
});

async function phoneOf(ctx: Ctx): Promise<{ account: "connected" | "missing" | "broken"; phone: string | null }> {
  try {
    return { account: "connected", phone: (await ctx.accounts.meta.get()).phone_number_id };
  } catch (error) {
    if (!(error instanceof PlatformError)) throw error;
    if (error.code === "not_bound") return { account: "missing", phone: null };
    if (error.code === "needs_reconnect") return { account: "broken", phone: null };
    throw error;
  }
}

export const setup = {
  state: query(
    { description: "How far the WhatsApp number is set up", input: z.object({}), output: Setup, agents: false },
    async (ctx) => {
      const { account, phone } = await phoneOf(ctx);
      const [on, heard] = await ctx.sql.batch([
        ["select number, name from setup where phone_number_id = $1", phone],
        ["select exists (select 1 from messages where incoming) as heard"],
      ]);
      const its = on?.rows[0] as { number: string; name: string } | undefined;
      return {
        ...{ account, number: its?.number ?? null, name: its?.name ?? null },
        ...{ on: its !== undefined, heard: heard?.rows[0]?.heard === true },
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
        const { phone_number_id, account_id, pin } = await ctx.accounts.meta.get();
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
