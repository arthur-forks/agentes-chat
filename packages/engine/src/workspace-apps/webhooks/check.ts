/** How a webhook's calls are checked (ADR 0406 §4), in what people read of it. */
import type { DeclaredWebhook } from "./approved";

/** Whether the platform is to make its secret. */
export const makesSecret = (signature: DeclaredWebhook["signature"]): boolean =>
  "secret" in signature && typeof signature.secret !== "string";

/** How a webhook's calls are checked. `made`: the platform makes the secret, and did so then. */
export interface AppWebhookCheck {
  kind: "hmac" | "standard-webhooks" | "none";
  header: string | null;
  /** The account whose field the secret is, and that field. */
  account: string | null;
  field: string | null;
  made: { at: Date | null } | null;
}

type Signature = DeclaredWebhook["signature"];
/** What of a signature people read, on the webhook's page and as they approve it. */
export function checkOf(signature: Signature, webhook?: { secretMadeAt: Date | null }): AppWebhookCheck {
  const { signature: kind } = signature;
  if (kind === "none") return { kind, header: null, account: null, field: null, made: null };
  const header = kind === "hmac" ? signature.header : "webhook-signature";
  if (typeof signature.secret !== "string" || makesSecret(signature))
    return { kind, header, account: null, field: null, made: { at: webhook?.secretMadeAt ?? null } };
  const [account = null, field = null] = signature.secret.split(".");
  return { kind, header, account, field, made: null };
}
