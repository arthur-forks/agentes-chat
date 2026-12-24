/** App webhooks (ADR 0406 §4): a call as the server hands it over, and `ctx.webhooks`. */
import { PLATFORM_URL } from "./sql";
import type { Ctx, Webhook, WebhookAnswer, WebhookCall, WebhookHandle } from "./types";

/** A call as it is told to the app's process: its body comes apart, by `fetch`, for it may be larger than an input. */
export type SentCall = Omit<WebhookCall, "body" | "json"> & { bytes: number };

async function received(call: SentCall): Promise<WebhookCall> {
  const { bytes, ...rest } = call;
  const body =
    bytes === 0
      ? new Uint8Array()
      : new Uint8Array(await (await fetch(`${PLATFORM_URL}/webhooks/body`, { method: "POST" })).arrayBuffer());
  return { ...rest, body, json: () => JSON.parse(new TextDecoder().decode(body)) };
}

/** What one webhook's code makes of a call: nothing of a kept one, and the answer of one it answers itself. */
export async function runWebhook(
  webhook: Webhook,
  kind: "handler" | "respond",
  ctx: Ctx,
  sent: SentCall,
): Promise<WebhookAnswer | null> {
  // What `respond` has for a method answers HEAD too: the server leaves the body out.
  const method = sent.method === "HEAD" ? "GET" : (sent.method as keyof NonNullable<Webhook["respond"]>);
  const respond = webhook.respond && Object.hasOwn(webhook.respond, method) ? webhook.respond[method] : undefined;
  if (kind === "respond" && !respond) throw new Error(`the webhook answers no ${method} itself`);
  const call = await received(sent);
  if (kind === "handler") {
    await webhook.handle(ctx, call);
    return null;
  }
  const { status, headers, body } = (await respond?.(ctx, call)) ?? ({} as Partial<WebhookAnswer>);
  return { status: status as number, headers, body };
}

export const webhooksOf = (webhooks: Record<string, Webhook> = {}): Record<string, WebhookHandle> =>
  Object.freeze(
    Object.fromEntries(
      Object.keys(webhooks).map((name) => [
        name,
        Object.freeze({
          async url(path = "") {
            const asked = { method: "POST", body: JSON.stringify({ webhook: name }) };
            const address = (await (await fetch(`${PLATFORM_URL}/webhooks/url`, asked)).json()) as string;
            const more = String(path).replace(/^\/+/, "");
            return more ? `${address}/${more}` : address;
          },
        }),
      ]),
    ),
  );
