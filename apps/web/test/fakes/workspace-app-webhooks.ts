/** Test fake — an app's webhooks (ADR 0406), same shapes as the server's `…/workspace-apps/{app}/webhooks` routes. */
import {
  type ApiClient,
  ApiError,
  type WorkspaceAppAccess,
  type WorkspaceAppAccessChange,
  type WorkspaceAppHaltedCalls,
  type WorkspaceAppReachPiece,
  type WorkspaceAppWebhook,
  type WorkspaceAppWebhookCall,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** One webhook: what its page says beside what is the app's, and the record of its calls. */
export interface FakeWebhook extends Omit<WorkspaceAppWebhook, "app" | "manages"> {
  calls: WorkspaceAppWebhookCall[];
  /** How many addresses it has been given. */
  addresses: number;
}

const AT = "2026-12-23T12:00:00.000Z";

export const fakeWebhook = (webhook: string, over: Partial<FakeWebhook> = {}): FakeWebhook => ({
  webhook,
  approvedAt: AT,
  declared: {
    methods: ["POST"],
    respond: [],
    check: { kind: "hmac", header: "x-shop-signature", account: null, field: null, made: { at: AT } },
    deliveryId: "x-shop-delivery",
    maxBytes: 1024 ** 2,
  },
  standing: { state: "live", reasons: [], resumable: false, by: null },
  pausedAt: null,
  waiting: 0,
  halted: { count: 0, groups: [] },
  readsAll: true,
  lastCallAt: AT,
  calls: [],
  addresses: 1,
  ...over,
});
/** Halted calls that failed alike. */
export const fakeHaltedCalls = (
  count: number,
  over: Partial<WorkspaceAppHaltedCalls> = {},
): WorkspaceAppHaltedCalls => ({
  what: `failed ${count}`,
  why: "failed",
  failure: { cause: "threw", error: { code: "app_error", message: `The order ${count} has no customer` } },
  count,
  first: "2026-12-22T09:00:00.000Z",
  last: AT,
  ...over,
});
export const fakeWebhookCall = (over: Partial<WorkspaceAppWebhookCall> = {}): WorkspaceAppWebhookCall => ({
  id: crypto.randomUUID(),
  state: "handled",
  method: "POST",
  status: 200,
  times: 1,
  bytes: 2048,
  ms: 84,
  attempts: 0,
  why: null,
  failure: null,
  receivedAt: AT,
  endedAt: AT,
  dueAt: null,
  ...over,
});

const listed = (one: FakeWebhook): NonNullable<WorkspaceAppAccess["webhooks"]>[number] => ({
  webhook: one.webhook,
  methods: one.declared?.methods ?? ["POST"],
  unsigned: one.declared?.check.kind === "none",
  approvedAt: one.approvedAt,
  used: one.declared !== null,
  pausedAt: one.pausedAt,
  halted: one.halted.count,
});
/** The webhooks of `fakeAppAccess` as its lists have them. */
export const fakeWebhooks = (
  ...hooks: FakeWebhook[]
): Pick<FakeAppAccess, "hooks" | "webhooks" | "webhooksMissing"> => ({
  hooks,
  webhooks: hooks.filter((one) => one.approvedAt || one.halted.count > 0).map(listed),
  webhooksMissing: hooks
    .filter((one) => one.declared && !one.approvedAt)
    .map((one) => ({ ...listed(one), asked: false })),
});

/** What a change of who may use an app does to its webhooks: the pieces it asks for again. */
export function changeWebhooks(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const { hooks = [] } = access;
  if (hooks.length === 0) return [];
  const asked = new Set([
    ...(access.webhooksMissing ?? []).filter((one) => one.asked).map(({ webhook }) => webhook),
    ...(change.webhooksAgain ?? []),
  ]);
  for (const one of hooks) if (change.webhooksOut?.includes(one.webhook)) one.approvedAt = null;
  const { webhooks, webhooksMissing } = fakeWebhooks(...hooks);
  access.webhooks = webhooks;
  access.webhooksMissing = webhooksMissing?.map((one) => ({ ...one, asked: asked.has(one.webhook) }));
  return hooks
    .filter(({ webhook }) => change.webhooksAgain?.includes(webhook))
    .map(({ webhook, declared }) =>
      fakeWebhookPiece(webhook, declared ? { methods: declared.methods, check: declared.check } : {}),
    );
}
type WebhookPiece = Extract<WorkspaceAppReachPiece, { kind: "webhook" }>;
export const fakeWebhookPiece = (webhook: string, over: Partial<WebhookPiece> = {}): WebhookPiece => {
  const { check, methods = ["POST"], respond = [], ...more } = over;
  return {
    id: `webhook:${webhook}`,
    kind: "webhook",
    webhook,
    methods,
    respond,
    check: check ?? { kind: "hmac", header: "x-shop-signature", account: null, field: null, made: { at: null } },
    ...(check?.kind === "none" ? { unsigned: true } : {}),
    ...more,
  };
};

export function createFakeWebhooks(
  log: (method: string, ...args: unknown[]) => void,
  accessOf: (app: string) => FakeAppAccess,
  refusal: () => ApiError | undefined,
): Pick<
  ApiClient["workspaceApps"],
  | "webhook"
  | "webhookCalls"
  | "webhookAddress"
  | "newWebhookAddress"
  | "makeWebhookSecret"
  | "decideCalls"
  | "resumeWebhook"
> {
  const find = (app: string, webhook: string) => {
    const access = accessOf(app);
    const found = access.hooks?.find((one) => one.webhook === webhook);
    if (!found) throw new ApiError(404, "workspace_app.no_webhook", "No such webhook");
    return { access, found };
  };
  const press = (method: string, orgId: string, app: string, webhook: string, ...more: unknown[]) => {
    log(`workspaceApps.${method}`, orgId, app, webhook, ...more);
    const refused = refusal();
    if (refused) throw refused;
    return find(app, webhook).found;
  };
  const addressOf = ({ webhook, addresses }: FakeWebhook) => ({
    address: `https://chat.example.com/api/app-hooks/${webhook}-${addresses}`,
  });
  return {
    webhook: async (orgId, app, webhook) => {
      log("workspaceApps.webhook", orgId, app, webhook);
      const { access, found } = find(app, webhook);
      const { calls: _, addresses: __, ...hook } = found;
      const { id, handle, name } = access.app;
      return structuredClone({ ...hook, app: { id, handle, name }, manages: access.decides });
    },
    webhookCalls: async (orgId, app, webhook, before) => {
      log("workspaceApps.webhookCalls", orgId, app, webhook, before);
      const { calls } = find(app, webhook).found;
      const from = before ? calls.findIndex(({ id }) => id === before) + 1 : 0;
      const shown = calls.slice(from, from + 30);
      return structuredClone({ calls: shown, next: calls.length > from + 30 ? (shown.at(-1)?.id ?? null) : null });
    },
    webhookAddress: async (orgId, app, webhook) => addressOf(press("webhookAddress", orgId, app, webhook)),
    newWebhookAddress: async (orgId, app, webhook) => {
      const found = press("newWebhookAddress", orgId, app, webhook);
      found.addresses += 1;
      return addressOf(found);
    },
    makeWebhookSecret: async (orgId, app, webhook) => {
      const made = press("makeWebhookSecret", orgId, app, webhook).declared?.check.made;
      if (made) made.at = new Date().toISOString();
      return { secret: "whsec_made-up-for-a-test" };
    },
    decideCalls: async (orgId, app, webhook, decision) => {
      const found = press("decideCalls", orgId, app, webhook, decision);
      const { access } = find(app, webhook);
      const of = found.halted.groups.filter(({ what }) => !decision.what || what === decision.what);
      const count = decision.what ? of.reduce((sum, group) => sum + group.count, 0) : found.halted.count;
      found.halted = {
        count: found.halted.count - count,
        groups: found.halted.groups.filter((group) => !of.includes(group)),
      };
      if (decision.act === "retry") found.waiting += count;
      Object.assign(access, fakeWebhooks(...(access.hooks ?? [])));
      return { count };
    },
    resumeWebhook: async (orgId, app, webhook) => {
      press("resumeWebhook", orgId, app, webhook).pausedAt = null;
      const { access } = find(app, webhook);
      Object.assign(access, fakeWebhooks(...(access.hooks ?? [])));
    },
  };
}
