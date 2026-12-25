/**
 * Meta's WhatsApp Cloud API, as its documentation describes version 27.0:
 * https://developers.facebook.com/docs/whatsapp/cloud-api
 */
import { AppError, type Ctx, PlatformError, z } from "@agenteschat/app";
import { META_MS } from "./limits";

const API = "https://graph.facebook.com/v27.0";

const Fault = z.object({
  error: z.object({
    code: z.number(),
    message: z.string().default(""),
    error_data: z.object({ details: z.string().optional() }).optional(),
  }),
});

/** Meta heard the call, and answered with an error. */
export class MetaError extends Error {
  readonly code: number;
  constructor(
    readonly status: number,
    answer: unknown,
  ) {
    const said = Fault.safeParse(answer).data?.error;
    super(said ? `${said.error_data?.details ?? said.message} (error ${said.code})` : `error ${status}`);
    this.code = said?.code ?? 0;
  }
  /** The token is over, or was never one. */
  get isToken() {
    return this.status === 401 || this.code === 190;
  }
  /** Too much at once: nothing was done, and a later call may go through. */
  get isTooMuch() {
    return this.status === 429 || [4, 80007, 130429, 131056].includes(this.code);
  }
}

/** Refusals of the platform's that trying again doesn't mend, in words for the team. */
export const WONT: Record<string, string> = {
  not_bound: "No WhatsApp number is connected",
  needs_reconnect: "The WhatsApp number needs reconnecting",
  host_not_approved: "This app may no longer call Meta",
  store_full: "The workspace has no room left for files",
};

const headers = async (ctx: Ctx) => ({ authorization: `Bearer ${(await ctx.accounts.number.get()).token}` });

/** One call. `post`: what it sends, without which it only reads. */
export async function askMeta(ctx: Ctx, path: string, post?: object): Promise<unknown> {
  const answer = await fetch(`${API}/${path}`, {
    method: post ? "POST" : "GET",
    headers: { ...(await headers(ctx)), ...(post && { "content-type": "application/json" }) },
    body: post && JSON.stringify(post),
    signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(META_MS)]),
  });
  if (answer.ok) return answer.json();
  throw new MetaError(answer.status, await answer.json().catch(() => null));
}

/** One of the app's files, given to Meta to send. Its id is good for 30 days. */
export async function giveFile(ctx: Ctx, file: { file: string; name: string; type: string }): Promise<string> {
  const { phone_number_id } = await ctx.accounts.number.get();
  const answer = await ctx.files.send(`${API}/${encodeURIComponent(phone_number_id)}/media`, {
    headers: await headers(ctx),
    body: {
      form: [
        ["messaging_product", "whatsapp"],
        ["type", file.type],
        ["file", file],
      ],
    },
    signal: ctx.signal,
  });
  if (!answer.ok) throw new MetaError(answer.status, await answer.json().catch(() => null));
  return z.object({ id: z.string() }).parse(await answer.json()).id;
}

/** What somebody sent, by Meta's id of it. Its address ends after five minutes, so it is asked for each time. */
export async function openFile(ctx: Ctx, id: string): Promise<Response> {
  const { url } = z.object({ url: z.string() }).parse(await askMeta(ctx, encodeURIComponent(id)));
  const answer = await fetch(url, { headers: await headers(ctx), signal: ctx.signal });
  if (answer.ok) return answer;
  await answer.body?.cancel();
  throw new MetaError(answer.status, null);
}

const PhoneNumber = z.object({
  display_phone_number: z.string(),
  verified_name: z.string().default("no name yet"),
  status: z.string().default(""),
});
export const readNumber = async (ctx: Ctx) => {
  const { phone_number_id } = await ctx.accounts.number.get();
  const fields = "display_phone_number,verified_name,status";
  return PhoneNumber.parse(await askMeta(ctx, `${encodeURIComponent(phone_number_id)}?fields=${fields}`));
};

/** What went wrong with a call to Meta that a person made, for them. */
export async function forPerson(ctx: Ctx, doing: string, error: unknown): Promise<Error> {
  if (error instanceof PlatformError || error instanceof AppError) return error;
  if (!(error instanceof MetaError)) return new AppError("no_answer", `${doing}: Meta didn't answer. Try again.`);
  if (error.isToken) await tokenIsOver(ctx);
  return new AppError("meta_refused", `${doing}: ${error.message}`);
}
export const tokenIsOver = (ctx: Ctx) =>
  ctx.accounts.number.needsReconnect(
    "Meta no longer takes this token. Make another one and connect the account again.",
  );
