/** What people send, brought from Meta to the app's own files: Meta keeps it for seven days. */
import { type Ctx, durable, PlatformError, z } from "@agenteschat/app";
import { MetaError, openFile, tokenIsOver } from "./meta";

/** Refusals of the platform's that trying again doesn't mend, in words for the team. */
const WONT: Record<string, string> = {
  not_bound: "No WhatsApp number is connected.",
  needs_reconnect: "The WhatsApp number needs reconnecting.",
  host_not_approved: "This app may no longer call Meta.",
  message_too_large: "It is larger than this server keeps for an app.",
  store_full: "The workspace has no room left for files.",
  uploads_a_day: "The workspace has taken in all the files it may today.",
};

/** Null: it is here. Else why it won't come by itself. */
async function fetchOne(ctx: Ctx, message: string): Promise<string | null> {
  const { rows } = await ctx.sql.exec<{ id: string; name: string; path: string | null; conversation: string }>(
    `select f.meta_id as id, f.name, f.path, m.conversation from media f join messages m on m.id = f.message
    where f.message = $1 and f.meta_id is not null`,
    message,
  );
  const [one] = rows;
  if (!one || one.path) return null;
  const path = `in/${one.conversation}/${message}/${one.name}`;
  try {
    await ctx.files.write(path, await openFile(ctx, one.id));
  } catch (error) {
    const why =
      error instanceof PlatformError && WONT[error.code === "limit_reached" ? (error.what ?? "") : error.code];
    if (why) return why;
    if (!(error instanceof MetaError)) throw error;
    if (error.isToken) {
      await tokenIsOver(ctx);
      return "The WhatsApp number needs reconnecting.";
    }
    // An address that ended meanwhile is a 404 too: the next try asks for another.
    if (error.isTooMuch || error.status >= 500 || error.status === 404) throw error;
    return `WhatsApp didn't hand it over: ${error.message}`;
  }
  await ctx.sql.exec("update media set path = $2, problem = null where message = $1", message, path);
  return null;
}

const sayWhy = (ctx: Ctx, message: string, why: string) =>
  ctx.sql.exec("update media set problem = $2 where message = $1 and path is null", message, why);

export const bring = durable(
  {
    input: z.object({ message: z.string() }),
    atOnce: { total: 4 },
    cleanup: async (ctx, { message }) => void (await sayWhy(ctx, message, "Somebody stopped it.")),
  },
  async (step, { message }) => {
    let why: string | null;
    try {
      // For an hour, each time longer after the last.
      const often = { retries: { limit: 6, delay: "1 minute" }, timeout: "10 minutes" } as const;
      why = await step.do("fetch it from WhatsApp", often, (ctx) => fetchOne(ctx, message));
    } catch (error) {
      if ((error as { code?: string }).code !== "step_failed") throw error;
      why = "WhatsApp didn't hand it over.";
    }
    if (why !== null) {
      const words = why;
      await step.do("say why it isn't here", async (ctx) => void (await sayWhy(ctx, message, words)));
    }
  },
);

/** Sets off whatever isn't here yet and has no reason not to be. One that is set off already is left alone. */
export async function startFetching(ctx: Ctx, wamids: string[] | null) {
  const { rows } = await ctx.sql.exec<{ message: string; again: number; to: string; conversation: string }>(
    `select f.message, f.asked_again as again, m.conversation, coalesce(c.name, c.number, 'someone') as to
    from media f join messages m on m.id = f.message join conversations c on c.id = m.conversation
    where f.path is null and f.problem is null
      and case when $1::text[] is null then m.came_at < now() - interval '1 minute' else m.wamid = any($1) end
    order by f.message desc limit 500`,
    wamids,
  );
  if (rows.length === 0) return;
  await ctx.durable.bring.startMany(
    rows.map(({ message, again, to, conversation }) => ({
      input: { message },
      ...{ key: `${message}:${again}`, title: `What ${to} sent`, link: `/inbox/${conversation}` },
    })),
  );
}
