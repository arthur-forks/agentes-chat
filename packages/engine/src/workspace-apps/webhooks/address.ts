/** An App webhook's address (ADR 0406 §3): one for each name in an app, for as long as the app lasts. */
import { and, type Executor, eq, isNotNull, schema } from "@agenteschat/db";
import { appWebhookToken } from "../../crypto";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";

const { workspaceAppWebhooks } = schema;

export interface WebhookAddresses {
  db: Executor;
  /** Where addresses point (`PUBLIC_URL`), and what their tokens are signed with (`AGENTES_SECRET`). */
  publicUrl: string;
  secret: string;
}

/** Of the server's API: what follows the token is the app's own. */
export const APP_HOOKS_PATH = "/api/app-hooks/";
export const addressOf = ({ publicUrl, secret }: Omit<WebhookAddresses, "db">, { keyId }: { keyId: string }) =>
  `${publicUrl.replace(/\/$/, "")}${APP_HOOKS_PATH}${appWebhookToken(secret, keyId)}`;

/** Takes whatever address an app's own words hold out of what the server keeps of them. */
export const withoutAddresses = (text: string) => text.replace(/(\/app-hooks\/)[A-Za-z0-9_-]{20,}[^\s"'<>]*/g, "$1•••");

/**
 * What the app's own code reads. Nobody approved it, and it has none. Nor has a test of a Version: the calls to the app's
 * address go to the live one, so a service that were told it in a test would have been told to call that.
 */
export async function addressForCode(addresses: WebhookAddresses, app: AppRef, name: string): Promise<string> {
  if (app.test) throw refusal("not_bound", { what: name, reason: "test" });
  const [found] = await addresses.db
    .select({ keyId: workspaceAppWebhooks.keyId })
    .from(workspaceAppWebhooks)
    .where(
      and(
        eq(workspaceAppWebhooks.appId, app.id),
        eq(workspaceAppWebhooks.name, name),
        isNotNull(workspaceAppWebhooks.approvedAt),
      ),
    );
  if (!found) throw refusal("not_bound", { what: name });
  return addressOf(addresses, found);
}
