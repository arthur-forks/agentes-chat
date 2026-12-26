import { ApiError, type WorkspaceAppNotReached } from "@agenteschat/client";
import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { fakeExecution, fakeFailure, fakeTestRun } from "../../test/fakes/workspace-app-executions";
import { fakeAppVersions, fakeVersion } from "../../test/fakes/workspace-app-versions";
import { type FakeTest, type FakeWorkspaceApp, fakeAppTools, fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ATLAS_ID, NOW, ORG_ID, screen } from "../app";

/* A Version of an app tried on data of its own (ADR 0412 §9, §10): its page opened as a test, and what its tests did. */
const meta = {
  title: "Web/Work/App tests",
  tags: ["long-text", "mid-width"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-tests/$app/$version/$",
      files: [
        "components/workspace-app/tests/AppTestPage.tsx",
        "components/workspace-app/tests/Switches.tsx",
        "components/workspace-app/tests/TestActivity.tsx",
        "components/workspace-app/tests/NotReached.tsx",
        "components/workspace-app/activity/OutsideCalls.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. */
const found = async (selector: string, timeout = 5000): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = document.querySelector<HTMLElement>(selector);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout },
  );
const shows = (selector: string) => async () => {
  await found(selector);
};
const drawn = shows(".app-page__frame[data-ready]");
/**
 * The page says `message` until what it brings is drawn: a slow computer may draw the frame anew in between. On a timer of
 * its own, for `waitFor` asks again at every change of the page, and what is said here changes it.
 */
const says = async (message: object, brings: string) => {
  await drawn();
  const say = () => {
    const source = document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe")?.contentWindow;
    const data = JSON.stringify({ agentes: 1, ...message });
    if (source) window.dispatchEvent(new MessageEvent("message", { data, source }));
  };
  say();
  const again = setInterval(say, 500);
  try {
    await found(brings, 10_000);
  } finally {
    clearInterval(again);
  }
};

const LONG_NAME = "Orders and invoices of the shops of the whole south region";
/** The server's frame, which the catalog has no server to ask for. */
const frame = URL.createObjectURL(new Blob([APP_PAGE_FRAME], { type: "text/html" }));
const PAGE = `document.body.innerHTML = '<div style="padding:16px;font:14px/20px sans-serif;white-space:nowrap"><h2 style="margin:0 0 12px">Orders</h2><p>o-1 · Maria · 3 items</p><p>o-2 · Bruno · 1 item</p></div>';`;

const by = { user: { id: "u-walter", name: "Walter Neto" }, agent: { id: ATLAS_ID, name: "Atlas" } };
function tried(its: FakeTest = {}, app: Partial<FakeWorkspaceApp> = {}, more: Partial<FakeState> = {}) {
  const { page, ...rest } = fakeWorkspaceApp(app);
  const orders = {
    ...rest,
    page: page && { ...page, script: PAGE, kit: { ...page.kit, frame } },
    tests: { 8: its },
  };
  return {
    state: (s: FakeState): FakeState => ({
      ...s,
      openedApps: [orders],
      appVersions: [fakeAppVersions({ versions: [fakeVersion(8, { state: "ready", by })] })],
      ...more,
    }),
  };
}
const at = (path = "") => `/org/${ORG_ID}/app-tests/orders/8${path}`;

export const Open: StoryObj = screen(at(), { ...tried(), play: drawn });

/** Where the switches aren't beside the page, they are a dialog. */
export const Switched: StoryObj = screen(at(), {
  ...tried({ test: { lends: { account: null } } }),
  play: async () => {
    await drawn();
    const [, button] = (await found(".app-page__acts")).querySelectorAll<HTMLElement>(".ac-btn");
    if (button?.getAttribute("aria-expanded") === "false") await userEvent.click(button);
    await found('.app-test__side, [role="dialog"]');
  },
});

const soon = new Date(NOW.getTime() + 11.5 * 60_000).toISOString();
/** The page where a phone number is paired: whose the number is, and for how long it stays connected. */
export const PairingANumber: StoryObj = screen(at("/pair"), {
  ...tried({ test: { pairing: { at: ["/pair"], until: soon, startable: false } } }),
  play: drawn,
});
export const PairingEnded: StoryObj = screen(at("/pair"), {
  ...tried(
    { test: { pairing: { at: ["/pair"], until: null, startable: true } } },
    { app: { id: "app-orders", handle: "orders", name: LONG_NAME, draft: true } },
  ),
  play: drawn,
});

const LONG_ERROR = [
  "Cannot read properties of undefined (reading 'toLocaleDateString') of the order 8f14e45fceea167a5a36dedd4bea2543c9f0f895fb98ab9159f51fd0297e236d",
  ...["OrderRow (page.tsx:112:27)", "Orders (page.tsx:64:9)", "Page (page.tsx:12:5)"].map((one) => `    at ${one}`),
];
/** Its code broke before it drew anything: the first lines of the error, for the agent that builds it. */
export const BrokeBeforeItDrew: StoryObj = screen(at(), {
  ...tried({}, { talk: { builder: { id: ATLAS_ID, name: "Atlas", handle: "atlas" } } }),
  play: async () => {
    const [message, ...stack] = LONG_ERROR;
    await says({ type: "error", kind: "load", message, stack: stack.join("\n") }, ".app-act__text");
  },
});

const refused = (error: ApiError): StoryObj => screen(at(), { ...tried({ refused: error }), play: shows(".ac-empty") });
export const LiveByNow: StoryObj = refused(new ApiError(409, "workspace_app.is_live", "Live", { version: 8 }));
export const ForWhoMayNotTest: StoryObj = refused(new ApiError(403, "workspace_app.not_editor", "No"));

/** It ended while its page was open. */
export const Ended: StoryObj = screen(at(), {
  ...tried(),
  prepare: (api) => {
    const { call } = api.workspaceApps;
    api.workspaceApps.call = async (...asked) => {
      await call(...asked);
      throw new ApiError(404, "workspace_app.test_over", "This test is over");
    };
    api.workspaceApps.now = async () => {
      throw new ApiError(404, "workspace_app.test_over", "This test is over");
    };
  },
  play: () => says({ type: "call", id: 1, tool: "orders.add", input: {} }, ".ac-empty"),
});

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();
const kept = (what: WorkspaceAppNotReached["what"], over: Partial<WorkspaceAppNotReached> = {}) => ({
  ...{ what, at: ago(1), kind: null, place: null, to: null, people: [], said: null },
  ...over,
});
const NOT_REACHED: WorkspaceAppNotReached[] = [
  kept("post", {
    place: "Sales",
    said: {
      text: "Order **o-7** came in from Maria Fernanda Albuquerque de Vasconcelos e Silva.\n\n- 3 items\n- R$ 1.240,00",
      link: "/orders/o-7",
      files: [{ name: "invoice-o-7-of-the-shop-of-Porto-Alegre-for-december-2026.pdf", size: 48_213 }],
    },
  }),
  kept("notice", {
    people: ["Ana Souza", "Bruno Lima"],
    said: { title: "Approve order o-7", text: "It is over the limit of the shop.", waits: true, link: "/orders/o-7" },
  }),
  kept("make", {
    kind: "tasks",
    place: "Warehouse",
    said: {
      title: "Check the stock of the three items of the order that came in today before anyone promises a date",
      labels: ["stock", "south-region"],
      due: "2026-12-30",
      priority: "high",
    },
  }),
  kept("notice_resolve", { to: "audience" }),
  kept("hand_off", {
    place: "Sales",
    said: {
      text: "Solve the captcha that asks before the statement of Maria Fernanda Albuquerque de Vasconcelos e Silva",
    },
  }),
];
const CALLS = [
  { host: "api.example.com", method: "POST", status: 201, error: null, at: ago(1) },
  {
    host: "a-very-long-name-of-a-payment-service.south-region.example.com",
    ...{ method: "GET", status: null, error: "refused", at: ago(1) },
  },
];
const VISITS = [
  { at: ago(1), ms: 1240, verb: "goto", target: "a-very-long-name-of-a-shop.south-region.example.com", error: null },
  { at: ago(1), ms: 310, verb: "fillSecret", target: "#password", error: null },
  { at: ago(1), ms: 10_000, verb: "click", target: 'button "Search the orders"', error: "element_not_found" },
];
const RUNS = [
  fakeTestRun("run-1", { at: ago(1), notReached: NOT_REACHED, calls: CALLS, agent: "Atlas" }),
  fakeTestRun("run-2", { at: ago(2), does: "page", name: null, ms: null }),
  fakeTestRun("run-3", {
    ...{ at: ago(3), name: "orders.reconcile_the_payments_of_the_whole_month_with_the_bank" },
    failure: fakeFailure("There is no table called lines"),
  }),
  fakeTestRun("run-4", { at: ago(30), version: 7, does: "schedule", name: "every-morning" }),
];
const RUNS_AT = `/org/${ORG_ID}/app-test-runs/orders`;
const looked = (path: string, more: Partial<FakeState>, play: StoryObj["play"]): StoryObj =>
  screen(path, { state: (s: FakeState): FakeState => ({ ...s, appTools: [fakeAppTools()], ...more }), play });

const LISTENS = fakeTestRun("phone-1", {
  ...{ at: ago(2), does: "listener", name: "phone", ms: null },
  notReached: [kept("post", { place: "Sales", said: { text: "o-7 is paid", files: [] } })],
});
const TRIED = fakeExecution("48213", { isTest: true, version: 8, startedAt: ago(1), endedAt: ago(0.9) });
/** Each run, and what went on by itself after them. */
export const Runs: StoryObj = {
  ...looked(
    `${RUNS_AT}?version=8`,
    { appActivity: { testRuns: RUNS, testListeners: [LISTENS], executions: [TRIED] } },
    shows(".app-ver__row"),
  ),
  parameters: {
    covers: { route: "/org/$orgId/app-test-runs/$app/", files: ["components/workspace-app/tests/TestRuns.tsx"] },
  },
};
export const NoRunYet: StoryObj = looked(`${RUNS_AT}?version=8`, {}, shows(".ac-empty"));

/** What nobody got of it, as it would have looked, and then what really happened. */
export const OneRun: StoryObj = {
  ...looked(
    `${RUNS_AT}/run-1`,
    {
      appActivity: {
        testRuns: [
          fakeTestRun("run-1", {
            ...{ at: ago(1), notReached: NOT_REACHED, calls: CALLS, visits: VISITS, agent: "Atlas" },
            ...{ given: '{"customer":"c-12","items":[{"sku":"a-1","count":3}]}', answered: '{"id":"o-7"}' },
            lines: [{ level: "log", text: "3 items reserved", at: ago(1) }],
          }),
        ],
      },
    },
    shows(".app-act__whole"),
  ),
  parameters: {
    covers: {
      route: "/org/$orgId/app-test-runs/$app/$run",
      files: ["components/workspace-app/tests/TestRunPage.tsx"],
    },
  },
};
export const OneRunThatReachedNobody: StoryObj = looked(
  `${RUNS_AT}/run-3`,
  { appActivity: { testRuns: RUNS } },
  shows(".app-act__whole"),
);

/** The other side of an app's Activity tab: its Versions' tests, never among what the app itself did. */
export const OnTheActivityTab: StoryObj = looked(
  `/org/${ORG_ID}/app-manage/orders?tab=activity&of=tests`,
  {
    appActivity: { testRuns: RUNS, testListeners: [LISTENS], executions: [TRIED] },
  },
  shows(".app-ver__row"),
);

/** One that a test started: it says that it is one, has nothing to decide, and leads back to its Version's runs. */
export const AnExecutionOfATest: StoryObj = looked(
  `/org/${ORG_ID}/app-manage/orders/executions/48213`,
  { appActivity: { executions: [TRIED] } },
  shows(".ac-back"),
);
