import type { WorkspaceAppWebhookCall } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import {
  type FakeWebhook,
  fakeHaltedCalls,
  fakeWebhook,
  fakeWebhookCall,
  fakeWebhooks,
} from "../../test/fakes/workspace-app-webhooks";
import {
  ARCHIVED,
  type FakeAppAccess,
  fakeAppAccess,
  fakeAppTools,
  fakePause,
  fakeReachRequest,
} from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* One address outside services call an app at (ADR 0406 §10). */
const meta = {
  title: "Web/Work/App webhook",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app/webhooks/$webhook",
      files: [
        "components/workspace-app/webhooks/AppWebhookPage.tsx",
        "components/workspace-app/webhooks/HaltedCalls.tsx",
        "components/workspace-app/webhooks/WebhookAddress.tsx",
        "components/workspace-app/webhooks/WebhookCheck.tsx",
        "components/workspace-app/webhooks/WebhookCalls.tsx",
        "components/workspace-app/Record.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. `nth` from the end: -1 is the last. */
const found = async (selector: string, nth = 0): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = [...document.querySelectorAll<HTMLElement>(selector)].at(nth);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const shows = (selector: string) => async () => {
  await found(selector);
};
const ROW = ".app-tools .ac-setrow .ac-btn";
const press = async (selector: string, nth?: number) => userEvent.click(await found(selector, nth));
/** Presses what matches, and waits for the dialog it opens. */
const asks = (selector: string, nth?: number) => async () => {
  await press(selector, nth);
  await found('[role="dialog"]');
};

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();
const at = (
  hook: FakeWebhook,
  {
    access,
    play = shows(".app-record__row, .app-tools .ac-empty"),
  }: { access?: Partial<FakeAppAccess>; play?: () => Promise<void> } = {},
): StoryObj =>
  screen(`/org/${ORG_ID}/app-manage/orders/webhooks/${encodeURIComponent(hook.webhook)}`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appTools: [fakeAppTools()],
      appAccesses: [fakeAppAccess({ ...fakeWebhooks(hook), ...access })],
    }),
    play,
  });

const call = (hours: number, over: Partial<WorkspaceAppWebhookCall> = {}) =>
  fakeWebhookCall({ receivedAt: ago(hours), ...over });
const RECORD = [
  call(0.05, {
    state: "kept",
    ms: null,
    attempts: 2,
    dueAt: ago(-0.1),
    failure: { cause: "timed_out", error: { code: "timed_out" } },
  }),
  call(0.4),
  call(1, { state: "repeat", ms: null }),
  call(3, { state: "refused", why: "signature", status: 401, times: 14, ms: null, bytes: 0 }),
  call(5, { state: "answered", method: "GET", bytes: 0, ms: 31 }),
  call(9, {
    state: "halted",
    attempts: 5,
    why: "failed",
    failure: { cause: "threw", error: { code: "app_error", message: "No such customer" } },
  }),
];
const orders = (over: Partial<FakeWebhook> = {}) =>
  fakeWebhook("orders", { calls: RECORD, lastCallAt: ago(0), ...over });
const HALTED = {
  count: 5,
  groups: [
    fakeHaltedCalls(3, {
      what: "a",
      first: ago(30),
      last: ago(9),
      failure: { cause: "threw", error: { code: "app_error", message: "No such customer" } },
    }),
    fakeHaltedCalls(2, { what: "b", why: "not_declared", failure: null, first: ago(50), last: ago(50) }),
  ],
};

/** One that takes calls, with a few of each kind in its record. */
export const TakesCalls = at(orders());
/** Its address, once somebody asks to see it. */
export const AddressShown = at(orders(), {
  play: async () => {
    await press(ROW);
    await found(".app-tools .ac-setrow pre, .app-tools .ac-setrow code");
  },
});
/** For the app's owner, who makes no other address. */
export const ReadByItsOwner = at(orders(), { access: { decides: false } });
/** What waits for a person: by what went wrong, and all at once. */
export const Halted = at(orders({ halted: HALTED }));
/** agentes.chat paused it, for its calls kept failing. */
export const Paused = at(orders({ pausedAt: ago(2), waiting: 41, halted: HALTED }));
export const AppPaused = at(orders({ standing: fakePause(["person"]), waiting: 1 }));
export const Archived = at(orders({ standing: ARCHIVED, halted: HALTED }));
/** Nobody has called it yet. */
export const NoCalls = at(orders({ calls: [], lastCallAt: null }));

const declared = (over: Partial<NonNullable<FakeWebhook["declared"]>>) => {
  const base = fakeWebhook("orders").declared;
  return base && { ...base, ...over };
};
const unsigned = { kind: "none", header: null, account: null, field: null, made: null } as const;
/** Nobody checks who calls it. */
export const NobodyChecks = at(
  orders({ declared: declared({ check: unsigned, methods: ["GET", "POST"], deliveryId: null }) }),
);
/** The service's own secret, an account's field, and a `GET` no service signs. */
export const SignedByAnAccount = at(
  orders({
    declared: declared({
      methods: ["GET", "POST"],
      check: { kind: "hmac", header: "x-hub-signature-256", account: "whatsapp", field: "app_secret", made: null },
    }),
  }),
);
const newlyMade = () => {
  const { check } = declared({}) ?? {};
  return orders({ calls: [], declared: declared({ check: { ...(check ?? unsigned), made: { at: null } } }) });
};
/** The secret agentes.chat makes: none yet, and shown the one time it is made. */
export const NoSecretYet = at(newlyMade());
export const SecretMade = at(newlyMade(), {
  play: async () => {
    await press(ROW, -1);
    await found(".app-hook__secret");
  },
});

const back = orders({ approvedAt: null, halted: HALTED });
export const TakenBack = at(back);
export const AskedForAgain = at(back, {
  access: {
    webhooksMissing: [{ webhook: "orders", methods: ["POST"], unsigned: false, asked: true }],
    request: fakeReachRequest(),
  },
});
/** The live Version has none of the name any more. */
export const NoLongerDeclared = at(orders({ declared: null, halted: HALTED }));

/** Each of these asks before it does it. */
export const MakingAnotherAddress = at(orders(), { play: asks(ROW, 1) });
export const ReplacingTheSecret = at(orders(), { play: asks(ROW, -1) });
export const TakingItBack = at(orders(), { play: asks(".ac-pagehead .ac-btn") });
export const DiscardingAll = at(orders({ halted: HALTED }), { play: asks(".app-tools .ac-btn", 1) });

const LONG = "payments_and_refunds_of_every_shop_of_the_whole_south_region_v2";
/** A thousand Halted calls that failed in more ways than are listed, the longest names there are, and a long record. */
export const WorstCase = at(
  fakeWebhook(LONG, {
    pausedAt: ago(400),
    waiting: 10_000,
    lastCallAt: ago(0),
    declared: declared({
      methods: ["DELETE", "GET", "PATCH", "POST", "PUT"],
      check: {
        kind: "hmac",
        header: "x-payments-and-refunds-signature-256-of-the-south-region",
        account: "payments_provider_of_the_south_region",
        field: "webhook_signing_secret_for_production",
        made: null,
      },
      deliveryId: "x-payments-and-refunds-delivery-identifier-of-the-south-region",
      maxBytes: 8 * 1024 ** 2,
    }),
    halted: {
      count: 1000,
      groups: Array.from({ length: 20 }, (_, n) =>
        fakeHaltedCalls(20, {
          what: `group ${n}`,
          first: ago(700),
          last: ago(n + 1),
          failure: {
            cause: "threw",
            error: {
              code: "app_error",
              message:
                n === 0
                  ? "The payment 9f8b7c6d5e4f3a2b1c0d9f8b7c6d5e4f3a2b1c0d belongs to no order of any shop this app knows, so nobody can be told about it until the order is written down by hand"
                  : `No order for the payment ${n}`,
            },
          },
        }),
      ),
    },
    calls: Array.from({ length: 80 }, (_, n) =>
      call(n / 3, {
        method: "DELETE",
        state: n % 3 ? "halted" : "refused",
        why: n % 3 ? "failed" : "too_large",
        status: n % 3 ? 200 : 413,
        times: n % 3 ? 1 : 1200,
        bytes: 8 * 1024 ** 2,
        ms: n % 3 ? 118_400 : null,
        attempts: n % 3 ? 5 : 0,
        failure: n % 3 ? { cause: "limit", error: { code: "limit_reached", what: "calls_in_flight" } } : null,
      }),
    ),
  }),
  {
    access: {
      app: {
        id: "app-orders",
        handle: "orders",
        name: "Orders and invoices of the shops of the whole south region",
        draft: false,
      },
    },
  },
);

export const Loading: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders/webhooks/orders`, {
  prepare: (api) => {
    api.workspaceApps.webhook = () => new Promise(() => {});
  },
  reads: 1,
});
export const Gone: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders/webhooks/orders`, { play: shows(".ac-empty") });
