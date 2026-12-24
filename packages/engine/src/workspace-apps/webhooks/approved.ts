/**
 * What an app declares of its App webhooks and what a person approved of them (ADR 0406 §9): the methods one may be called
 * with, and whether by calls whose signature the platform doesn't check.
 */
import { and, asc, type Executor, eq, isNotNull, schema } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { workspaceAppWebhooks } = schema;
type Declaration = AppVersion["declaration"];
export type DeclaredWebhook = Declaration["webhooks"][string];

export interface WebhookReach {
  webhook: string;
  methods: string[];
  /** The platform checks no signature of its calls. */
  unsigned: boolean;
}

export const declaredWebhooks = ({ webhooks }: Pick<Declaration, "webhooks">): WebhookReach[] =>
  Object.entries(webhooks).map(([webhook, { methods, signature }]) => ({
    webhook,
    methods: [...methods].sort(),
    unsigned: signature.signature === "none",
  }));

/** An app's webhook of this name, as its live Version declares it. */
export const webhookOf = ({ webhooks }: Pick<Declaration, "webhooks">, name: string): DeclaredWebhook | undefined =>
  Object.hasOwn(webhooks, name) ? webhooks[name] : undefined;

export const approvedWebhooks = (db: Executor, appId: string): Promise<WebhookReach[]> =>
  db
    .select({
      webhook: workspaceAppWebhooks.name,
      methods: workspaceAppWebhooks.methods,
      unsigned: workspaceAppWebhooks.unsigned,
    })
    .from(workspaceAppWebhooks)
    .where(and(eq(workspaceAppWebhooks.appId, appId), isNotNull(workspaceAppWebhooks.approvedAt)))
    .orderBy(asc(workspaceAppWebhooks.name));

/** A webhook nobody approved as it is declared. `adds`: what is new of one that was approved for less. */
export interface WebhookToApprove extends WebhookReach {
  adds?: { methods: string[]; unsigned: boolean };
}

/** Nothing where the one approved lets all of it be. */
export function webhooksToApprove(
  declared: readonly WebhookReach[],
  approved: readonly WebhookReach[],
): WebhookToApprove[] {
  return declared.flatMap((one) => {
    const has = approved.find(({ webhook }) => webhook === one.webhook);
    if (!has) return [one];
    const methods = one.methods.filter((method) => !has.methods.includes(method));
    const unsigned = one.unsigned && !has.unsigned;
    return methods.length > 0 || unsigned ? [{ ...one, adds: { methods, unsigned } }] : [];
  });
}
