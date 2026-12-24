/** The secret a webhook's calls are signed with (ADR 0406 §4): of an App account, or one the platform made for it. */
import type { KeyWrapper } from "@agenteschat/adapters";
import { openSecret, sealSecret } from "../../crypto";
import { approvedAccounts } from "../accounts/approved";
import { accountsAsked } from "../accounts/service";
import type { AppVersion } from "../versions";
import { isUsable, type Signed } from "./signature";
import type { AppWebhook, AppWebhookDeps } from "./state";

const aad = ({ orgId, id }: Pick<AppWebhook, "orgId" | "id">) => `workspace-app-webhook|${orgId}|${id}`;

/** The columns of a secret the platform made. */
export async function sealed(wrapper: KeyWrapper, webhook: Pick<AppWebhook, "orgId" | "id">, secret: string) {
  const { ciphertext: secretCiphertext, wrappedDataKey, kekId } = await sealSecret(wrapper, secret, aad(webhook));
  return { secretCiphertext, wrappedDataKey, kekId };
}

/** Null: there is none, or none that works. An account nobody connected, or that has to be connected again, has none. */
export async function secretOf(
  { db, accounts, keyWrappers }: Pick<AppWebhookDeps, "db" | "accounts" | "keyWrappers">,
  webhook: AppWebhook,
  scheme: Signed,
  declaration: AppVersion["declaration"],
): Promise<string | null> {
  const secret = await (async () => {
    if (typeof scheme.secret !== "string") {
      const { secretCiphertext: ciphertext, wrappedDataKey, kekId } = webhook;
      if (!ciphertext || !wrappedDataKey || !kekId) return null;
      return openSecret(keyWrappers, { ciphertext, wrappedDataKey, kekId }, aad(webhook)).catch(() => null);
    }
    const [account = "", field = ""] = scheme.secret.split(".");
    const app = { id: webhook.appId, orgId: webhook.orgId };
    // One the workspace shares, as the build has it: nobody is behind an outside call.
    const asking = accountsAsked(declaration, { via: "webhook" });
    const [open] = await accounts.open(app, asking, await approvedAccounts(db, app.id), [account]);
    return open?.values.find((one) => one.field === field)?.value ?? null;
  })();
  return secret !== null && isUsable(scheme, secret) ? secret : null;
}
