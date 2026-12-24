/** An answer on its way to Meta, once, though Meta has no way to say "you sent me this already". */
import { type Ctx, durable, PlatformError, schedule, z } from "@agenteschat/app";
import { TRIES } from "./limits";
import { askMeta, MetaError, tokenIsOver } from "./meta";
import { IS_LOST } from "./waiting";

type Came =
  | { is: "taken" }
  /** It wasn't taken, and trying again gives the same. */
  | { is: "refused"; why: string }
  /** It wasn't taken, and may be later. */
  | { is: "later"; why: string }
  /** Meta may have it or not. */
  | { is: "unknown" };

const Taken = z.object({ messages: z.array(z.object({ id: z.string() })).min(1) });

/** Refusals of the platform's after which nothing was sent, and that end by themselves. */
const PASSES = ["rate_limited", "limit_reached", "paused"];
const NEVER_LEFT = ["ENOTFOUND", "ECONNREFUSED"];

async function whatCame(ctx: Ctx, error: unknown): Promise<Came> {
  if (error instanceof PlatformError) {
    if (PASSES.includes(error.code)) return { is: "later", why: "This app can't call WhatsApp right now" };
    if (error.code === "not_bound") return { is: "refused", why: "No WhatsApp number is connected" };
    if (error.code === "needs_reconnect") return { is: "refused", why: "The WhatsApp number needs reconnecting" };
    if (error.code === "host_not_approved") return { is: "refused", why: "This app may no longer call Meta" };
    return { is: "unknown" };
  }
  if (error instanceof MetaError) {
    if (error.isToken) {
      await tokenIsOver(ctx);
      return { is: "refused", why: "The WhatsApp number needs reconnecting" };
    }
    if (error.isTooMuch) return { is: "later", why: "WhatsApp takes no more messages for a moment" };
    if (error.status < 500) return { is: "refused", why: error.message };
    return { is: "unknown" };
  }
  const { code } = (error as { cause?: { code?: string } }).cause ?? {};
  if (code && NEVER_LEFT.includes(code)) return { is: "later", why: "WhatsApp can't be reached" };
  return { is: "unknown" };
}

/** Hands an answer over. `nth`: which time the body asks for it. */
async function handOver(ctx: Ctx, message: string, nth: number): Promise<Came> {
  const { rows } = await ctx.sql.exec<{ body: string; tag: string; tries: number; number: string; person: string }>(
    `select m.body, m.tag, m.tries, c.number, c.person from messages m join conversations c on c.id = m.conversation
    where m.id = $1`,
    message,
  );
  const [one] = rows;
  if (!one) return { is: "refused", why: "It is no longer there" };
  // This Step ran before and never came to say how it went. A read is made anew on every try, so it sees that.
  if (one.tries >= nth) return { is: "unknown" };
  await ctx.sql.exec("update messages set tries = $2, problem = null where id = $1", message, nth);
  let wamid: string | undefined;
  try {
    const { phone_number_id } = await ctx.accounts.number.get();
    const answer = await askMeta(ctx, `${encodeURIComponent(phone_number_id)}/messages`, {
      ...{ messaging_product: "whatsapp", recipient_type: "individual" },
      ...(one.number ? { to: one.number } : { recipient: one.person }),
      ...{ type: "text", text: { body: one.body }, biz_opaque_callback_data: one.tag },
    });
    wamid = Taken.parse(answer).messages[0]?.id;
  } catch (error) {
    const came = await whatCame(ctx, error);
    if (came.is === "later")
      await ctx.sql.exec("update messages set problem = $2 where id = $1 and state = 'sending'", message, came.why);
    return came;
  }
  await ctx.sql.exec(
    "update messages set wamid = coalesce(wamid, $2), state = greatest(state, 'sent') where id = $1",
    message,
    wamid,
  );
  return { is: "taken" };
}

/**
 * Notifies whoever wrote an answer that it didn't arrive, or may not have, and takes that back once it is settled. `which`
 * picks the messages `m`, by `$1`.
 */
export async function tellWriters(ctx: Ctx, which: string, given: unknown) {
  const { rows } = await ctx.sql.exec<Told>(
    `select m.id, m.conversation, m.state, m.by_person as person, coalesce(c.name, c.number, 'someone') as to, ${IS_LOST} as lost
    from messages m join conversations c on c.id = m.conversation
    where ${which} and m.by_person is not null
      and case when ${IS_LOST} then m.told is distinct from m.state else m.told is not null end`,
    given,
  );
  if (rows.length === 0) return;
  for (const one of rows) {
    if (one.lost) await raise(ctx, one);
    else await ctx.notifications.resolve(`answer:${one.id}`);
  }
  await ctx.sql.exec(
    `update messages set told = case when ${IS_LOST} then state end where id = any($1::bigint[])`,
    rows.map(({ id }) => id),
  );
}
type Told = { id: string; to: string; person: string; conversation: string; state: string; lost: boolean };

const raise = (ctx: Ctx, { id, to, person, conversation, state }: Told) =>
  ctx.notifications
    .raise({
      key: `answer:${id}`,
      to: { person },
      title: state === "failed" ? `Your answer to ${to} was not sent` : `Your answer to ${to} may not have arrived`,
      link: `/inbox/${conversation}`,
    })
    // Such as when they no longer have the app. The conversation is among those that wait, for the others.
    .catch((error) => {
      if (!(error instanceof PlatformError) || error.retryable) throw error;
    });

export const send = durable(
  {
    input: z.object({ message: z.string(), conversation: z.string() }),
    // In the order they were written.
    atOnce: { per: ({ conversation }) => conversation },
    // Somebody cancelled it. With a problem noted, Meta didn't take it the last time.
    cleanup: async (ctx, { message }) => {
      await ctx.sql.exec(
        `update messages set
          state = case when tries = 0 or problem is not null then 'failed' else 'unsure' end::standing,
          problem = case when tries = 0 or problem is not null then 'Somebody stopped it' end
        where id = $1 and state = 'sending'`,
        message,
      );
      await tellWriters(ctx, "m.id = $1", message);
    },
  },
  async (step, { message }) => {
    let came: Came = { is: "unknown" };
    for (let nth = 1; nth <= TRIES; nth++) {
      came = await step.do("hand it to WhatsApp", (ctx) => handOver(ctx, message, nth));
      if (came.is !== "later" || nth === TRIES) break;
      await step.sleep("before trying again", `${15 * 2 ** nth} seconds`);
    }
    if (came.is === "taken") return;
    // Meta may still say of it by itself: its word brings the answer's tag, and is the only way to know.
    if (came.is === "unknown") await step.sleep("for Meta's word on it", "1 minute");
    const [state, why] = came.is === "unknown" ? ["unsure", null] : ["failed", came.why];
    await step.do("say how it stands", async (ctx) => {
      await ctx.sql.exec(
        "update messages set state = $2::standing, problem = $3 where id = $1 and state < $2::standing",
        message,
        state,
        why,
      );
      await tellWriters(ctx, "m.id = $1", message);
    });
  },
);

export const start = (ctx: Ctx, message: string, conversation: string, to: string) =>
  ctx.durable.send.start(
    { message, conversation },
    // Its own id: starting it again does nothing.
    { key: message, title: `Answer to ${to}`, link: `/inbox/${conversation}` },
  );

/** Whatever was written down and never set off, because the server stopped in between. */
export const leftBehind = schedule({ every: "5 minutes" }, async (ctx) => {
  const { rows } = await ctx.sql.exec<{ id: string; conversation: string; to: string }>(
    `select m.id, m.conversation, coalesce(c.name, c.number, 'someone') as to
    from messages m join conversations c on c.id = m.conversation
    where m.state = 'sending' and m.tries = 0 and m.came_at < now() - interval '1 minute' order by m.id limit 100`,
  );
  for (const { id, conversation, to } of rows) await start(ctx, id, conversation, to);
});
