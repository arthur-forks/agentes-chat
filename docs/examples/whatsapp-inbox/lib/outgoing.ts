/** An answer on its way, once, though Meta has no way to say "you sent me this already". */
import { type Ctx, durable, PlatformError, schedule, z } from "@agenteschat/app";
import { folderOf } from "./added";
import { startDrafts } from "./drafts";
import { tellDuty } from "./duty";
import { startFetching } from "./fetching";
import type { Way } from "./incoming";
import { TRIES } from "./limits";
import { type Kind, nameOf } from "./media";
import { askMeta, giveFile, MetaError, tokenIsOver, WONT } from "./meta";
import { phoneKey } from "./phone/pairing";
import { giveToPhone, handToPhone, PhoneAway, PhoneRefused } from "./phone/sending";
import { asVoice } from "./voice";
import { IS_LOST } from "./waiting";

type Came =
  | { is: "taken" }
  /** It wasn't taken, and trying again gives the same. */
  | { is: "refused"; why: string }
  /** It wasn't taken, and may be later. `mayHave`: or it was, and trying again does no harm. */
  | { is: "later"; why: string; mayHave?: boolean }
  /** Meta may have it or not. */
  | { is: "unknown" };

const Taken = z.object({ messages: z.array(z.object({ id: z.string() })).min(1) });

/** Refusals of the platform's after which nothing was sent, and that end by themselves. */
const PASSES = ["rate_limited", "limit_reached", "paused"];
const NEVER_LEFT = ["ENOTFOUND", "ECONNREFUSED"];

async function whatCame(ctx: Ctx, error: unknown): Promise<Came> {
  if (error instanceof PhoneRefused) return { is: "refused", why: error.message };
  if (error instanceof PhoneAway) return { is: "later", why: error.message, mayHave: error.mayHave };
  if (error instanceof PlatformError) {
    if (PASSES.includes(error.code)) return { is: "later", why: "This app can't call WhatsApp right now" };
    const why = WONT[error.code];
    return why ? { is: "refused", why } : { is: "unknown" };
  }
  if (error instanceof MetaError) {
    if (error.isToken) {
      await tokenIsOver(ctx);
      return { is: "refused", why: WONT.needs_reconnect as string };
    }
    if (error.isTooMuch) return { is: "later", why: "WhatsApp takes no more messages for a moment" };
    if (error.status < 500) return { is: "refused", why: error.message };
    return { is: "unknown" };
  }
  const { code } = (error as { cause?: { code?: string } }).cause ?? {};
  if (code && NEVER_LEFT.includes(code)) return { is: "later", why: "WhatsApp can't be reached" };
  return { is: "unknown" };
}

const sayProblem = (ctx: Ctx, message: string, why: string) =>
  ctx.sql.exec("update messages set problem = $2 where id = $1 and state = 'sending'", message, why);

/** What Meta calls a file it was given, and whether it plays as a voice message there. By the phone it has no id. */
type Given = { is: "given"; id: string | null; voice: boolean };

/** Gives WhatsApp the file of an answer. The person gets nothing of it yet, so doing it twice does no harm. */
async function giveIt(ctx: Ctx, message: string): Promise<Given | Came> {
  const { rows } = await ctx.sql.exec<{ kind: Kind; name: string; path: string; way: Way }>(
    "select f.kind, name, path, way from media f join messages m on m.id = message where message = $1 and path is not null",
    message,
  );
  const [one] = rows;
  const its = one && (await ctx.files.stat(one.path));
  if (!its) return { is: "refused", why: "Its file is no longer there" };
  const type = its.type.split(";")[0] ?? its.type;
  const whole = { file: its.path, type, name: one.kind === "document" ? one.name : nameOf(one.kind, type) };
  const give = async (given: typeof whole, voice: boolean): Promise<Given> => {
    if (one.way === "meta") return { is: "given", id: await giveFile(ctx, given), voice };
    await giveToPhone(ctx, { ...given, message, path: given.file, kind: one.kind, voice });
    return { is: "given", id: null, voice };
  };
  try {
    const voice = /^audio\/(ogg|webm|mp4)$/.test(type) && one.kind === "audio";
    const sound = voice && asVoice(await (await ctx.files.read(its.path)).bytes());
    if (!sound) return await give(whole, false);
    // Its new wrapping is for WhatsApp alone. The page goes on playing what was recorded.
    const file = `${folderOf("voice")}${message}.ogg`;
    await ctx.files.write(file, sound);
    try {
      return await give({ file, name: "voice.ogg", type: "audio/ogg" }, true);
    } finally {
      // Should this fail too, `neverSent` finds it.
      await ctx.files.delete(file).catch(() => {});
    }
  } catch (error) {
    const came = await whatCame(ctx, error);
    if (came.is !== "unknown" && came.is !== "later") return came;
    const why = came.is === "later" ? came.why : "WhatsApp didn't take the file";
    await sayProblem(ctx, message, why);
    return { is: "later", why };
  }
}

/** Hands an answer over. `nth`: which time the body asks for it. */
async function handOver(ctx: Ctx, message: string, nth: number, given: Given | null): Promise<Came> {
  const { rows } = await ctx.sql.exec<Row>(
    `select m.body, m.tag, m.tries, m.way, c.number, c.person, f.kind, f.name
    from messages m join conversations c on c.id = m.conversation left join media f on f.message = m.id
    where m.id = $1`,
    message,
  );
  const [one] = rows;
  if (!one) return { is: "refused", why: "It is no longer there" };
  if (one.way === "phone") {
    try {
      await handToPhone(ctx, message);
    } catch (error) {
      const came = await whatCame(ctx, error);
      if (came.is === "later") await sayProblem(ctx, message, came.why);
      return came;
    }
    await ctx.sql.exec("update messages set state = greatest(state, 'sent') where id = $1", message);
    return { is: "taken" };
  }
  // This Step ran before and never came to say how it went. A read is made anew on every try, so it sees that.
  if (one.tries >= nth) return { is: "unknown" };
  await ctx.sql.exec("update messages set tries = $2, problem = null where id = $1", message, nth);
  let wamid: string | undefined;
  try {
    const { phone_number_id } = await ctx.accounts.number.get();
    const answer = await askMeta(ctx, `${encodeURIComponent(phone_number_id)}/messages`, {
      ...{ messaging_product: "whatsapp", recipient_type: "individual" },
      ...(one.number ? { to: one.number } : { recipient: one.person }),
      ...contentOf(one, given),
      biz_opaque_callback_data: one.tag,
    });
    wamid = Taken.parse(answer).messages[0]?.id;
  } catch (error) {
    const came = await whatCame(ctx, error);
    if (came.is === "later") await sayProblem(ctx, message, came.why);
    return came;
  }
  await ctx.sql.exec(
    "update messages set wamid = coalesce(wamid, $2), state = greatest(state, 'sent') where id = $1",
    message,
    wamid,
  );
  return { is: "taken" };
}

type Row = {
  way: Way;
  body: string;
  tag: string;
  tries: number;
  number: string | null;
  person: string;
  kind: Kind | null;
  name: string | null;
};
function contentOf({ body, kind, name }: Row, given: Given | null) {
  if (!kind || !given) return { type: "text", text: { body } };
  const its = {
    id: given.id,
    ...(body !== "" && { caption: body }),
    ...(kind === "document" && { filename: name }),
    ...(given.voice && { voice: true }),
  };
  return { type: kind, [kind]: its };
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
    input: z.object({ message: z.string(), conversation: z.string(), file: z.boolean().default(false) }),
    // In the order they were written.
    atOnce: { per: ({ conversation }) => conversation },
    // Somebody cancelled it. With a problem noted, Meta didn't take it the last time. The phone's say so by `tries`.
    cleanup: async (ctx, { message }) => {
      await ctx.sql.exec(
        `update messages set
          state = case when tries = 0 or (problem is not null and way = 'meta') then 'failed' else 'unsure' end::standing,
          problem = case when tries = 0 or (problem is not null and way = 'meta') then 'Somebody stopped it' end
        where id = $1 and state = 'sending'`,
        message,
      );
      await tellWriters(ctx, "m.id = $1", message);
      await tellDuty(ctx);
    },
  },
  async (step, { message, file }) => {
    let came: Came = { is: "unknown" };
    let given: Given | null = null;
    for (let nth = 1; nth <= TRIES; nth++) {
      if (file && !given) {
        const now = await step.do("give WhatsApp the file", { timeout: "10 minutes" }, (ctx) => giveIt(ctx, message));
        if (now.is === "given") given = now;
        else came = now;
      }
      const its = given;
      if (!file || its) came = await step.do("hand it to WhatsApp", (ctx) => handOver(ctx, message, nth, its));
      if (came.is !== "later" || nth === TRIES) break;
      await step.sleep("before trying again", `${15 * 2 ** nth} seconds`);
    }
    if (came.is === "taken") return;
    if (came.is === "later" && came.mayHave) came = { is: "unknown" };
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
      await tellDuty(ctx);
    });
  },
);

type Started = { id: string; conversation: string; to: string; file: boolean };
export const start = (ctx: Ctx, { id: message, conversation, to, file }: Started) =>
  ctx.durable.send.start(
    { message, conversation, file },
    // Its own id: starting it again does nothing.
    { key: message, title: `Answer to ${to}`, link: `/inbox/${conversation}` },
  );

/** Whatever was written down and never set off, because the server stopped in between. */
export const leftBehind = schedule({ every: "5 minutes" }, async (ctx) => {
  const { rows } = await ctx.sql.exec<Started>(
    `select m.id, m.conversation, coalesce(c.name, c.number, 'someone') as to,
      exists (select 1 from media where message = m.id) as file
    from messages m join conversations c on c.id = m.conversation
    where m.state = 'sending' and m.tries = 0 and m.came_at < now() - interval '1 minute' order by m.id limit 100`,
  );
  for (const one of rows) await start(ctx, one);
  await startFetching(ctx, null);
  await startDrafts(ctx);
  // One whose code somebody asked for and that never set off. Starting one that runs does nothing.
  const asked = await ctx.sql.exec<{ number: string }>("select number from phones where state = 'asked'");
  for (const { number } of asked.rows) await ctx.listeners.phone.start(phoneKey(number));
  await tellDuty(ctx);
});
