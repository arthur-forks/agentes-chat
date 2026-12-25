/** What people send, brought from WhatsApp to the app's own files: Meta keeps it for seven days. */
import { Readable } from "node:stream";
import { type Ctx, durable, PlatformError, z } from "@agenteschat/app";
import { downloadMediaMessage } from "zapo-js";
import { proto } from "zapo-js/proto";
import { MetaError, openFile, tokenIsOver, WONT } from "./meta";

/** Those of keeping a file, by the platform's code or by the limit it names. */
const WONT_KEEP: Record<string, string> = {
  ...WONT,
  message_too_large: "It is larger than this server keeps for an app",
  uploads_a_day: "The workspace has taken in all the files it may today",
};

/** WhatsApp has it no more. Said apart from its failures, which may pass. */
class Gone extends Error {}
/** What came by the phone's connection: a file that only its key opens, and the key came with the message. */
async function openSource(ctx: Ctx, source: string) {
  const message = proto.Message.decode(Buffer.from(source, "base64"));
  try {
    return Readable.toWeb(await downloadMediaMessage(message, { signal: ctx.signal })) as ReadableStream<Uint8Array>;
  } catch (error) {
    // The library's words end in the address, which is nobody's to read.
    const status = /failed with status (\d+)/.exec((error as Error).message)?.[1];
    if (status === "404" || status === "410") throw new Gone();
    throw new Error(status ? `WhatsApp answered with error ${status}` : "WhatsApp's file couldn't be opened");
  }
}

type Its = { id: string | null; source: string | null; name: string; path: string | null; conversation: string };
/** Null: it is here. Else why it won't come by itself. */
async function fetchOne(ctx: Ctx, message: string): Promise<string | null> {
  const { rows } = await ctx.sql.exec<Its>(
    `select f.meta_id as id, f.source, f.name, f.path, m.conversation from media f join messages m on m.id = f.message
    where f.message = $1 and (f.meta_id is not null or f.source is not null)`,
    message,
  );
  const [one] = rows;
  if (!one || one.path) return null;
  const path = `in/${one.conversation}/${message}/${one.name}`;
  try {
    await ctx.files.write(path, one.source ? await openSource(ctx, one.source) : await openFile(ctx, one.id ?? ""));
  } catch (error) {
    const why =
      error instanceof PlatformError && WONT_KEEP[error.code === "limit_reached" ? (error.what ?? "") : error.code];
    if (why) return why;
    if (error instanceof Gone) return "WhatsApp no longer has it. It is still on the phone";
    if (!(error instanceof MetaError)) throw error;
    if (error.isToken) {
      await tokenIsOver(ctx);
      return WONT.needs_reconnect as string;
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
    cleanup: async (ctx, { message }) => void (await sayWhy(ctx, message, "Somebody stopped it")),
  },
  async (step, { message }) => {
    let why: string | null;
    try {
      // For an hour, each time longer after the last.
      const often = { retries: { limit: 6, delay: "1 minute" }, timeout: "10 minutes" } as const;
      why = await step.do("fetch it from WhatsApp", often, (ctx) => fetchOne(ctx, message));
    } catch (error) {
      if ((error as { code?: string }).code !== "step_failed") throw error;
      why = "WhatsApp didn't hand it over";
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
