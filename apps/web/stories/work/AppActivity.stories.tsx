import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { fakeAgentWork } from "../../test/fakes/workspace-app-agents";
import {
  type FakeAppActivity,
  type FakeExecution,
  fakeAppEntry,
  fakeExecution,
  fakeFailedStep,
  fakeFailure,
  fakeStep,
  fakeTry,
} from "../../test/fakes/workspace-app-executions";
import { type FakeListener, fakeListener } from "../../test/fakes/workspace-app-listeners";
import { fakeSchedule } from "../../test/fakes/workspace-app-schedules";
import { fakeClosedSocket, fakeSocket } from "../../test/fakes/workspace-app-sockets";
import { fakeHaltedCalls, fakeWebhook, fakeWebhooks } from "../../test/fakes/workspace-app-webhooks";
import { type FakeAppAccess, fakeAppAccess, fakeAppTools, fakePause } from "../../test/fakes/workspace-apps";
import { NOW, ORG_ID, screen } from "../app";

/* What an app does and did (ADR 0405 §11): its Activity tab, the lists of its executions, and the page of one. */
const meta = {
  title: "Web/Work/App activity",
  tags: ["long-text", "mid-width"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app/executions/$execution",
      files: [
        "components/workspace-app/activity/ActivityTab.tsx",
        "components/workspace-app/activity/ExecutionsPage.tsx",
        "components/workspace-app/activity/ExecutionPage.tsx",
        "components/workspace-app/activity/ExecutionSteps.tsx",
        "components/workspace-app/activity/ActivityParts.tsx",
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

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();
const APP = `/org/${ORG_ID}/app-manage/orders`;
const LONG_NAME = "Orders and invoices of the shops of the whole south region";
const LONG_TITLE =
  "Order 48213 of Maria Fernanda Albuquerque de Vasconcelos e Silva, paid in three parts, to be sent to the shop of Porto Alegre and invoiced to bartholomew.featherstonehaugh-cholmondeley@example.com before Friday";
const LONG_ERROR = [
  "The payment service answered 422 for https://api.example.com/v3/organizations/south-region/charges/ch_9f8e7d6c5b4a39281706f5e4d3c2b1a0/capture",
  ...Array.from({ length: 60 }, (_, i) => `    at capture (charges.ts:${i + 12}:9)`),
].join("\n");
const STOCK = { id: "app-stock", handle: "stock", name: "Stock" };
const LONG_APP = { id: "app-orders", handle: "orders", name: LONG_NAME };

interface Scene {
  app?: Parameters<typeof fakeAppTools>[0];
  access?: Partial<FakeAppAccess>;
  play?: () => Promise<void>;
  state?: Partial<FakeState>;
}
const at = (path: string, activity: FakeAppActivity, { app, access, play, state }: Scene = {}): StoryObj =>
  screen(path, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appTools: [fakeAppTools(app), fakeAppTools({ app: STOCK, tools: [] })],
      appAccesses: [fakeAppAccess(access)],
      appActivity: activity,
      ...state,
    }),
    play: play ?? shows(".page .ac-list, .page .ac-empty"),
  });

const step = (name: string, hours: number, over: Parameters<typeof fakeStep>[1] = {}) =>
  fakeStep(name, { startedAt: ago(hours), endedAt: ago(hours - 0.001), ...over });
const REFUSED = "The card was refused. Ask the customer for another one.";
const HALTED_STEPS = [
  step("reserve the stock", 3, {
    result: {
      text: '{"kept":[{"sku":"MUG-01","count":2},{"sku":"TEE-07","count":1}],"until":"2026-12-26"}',
      cut: false,
    },
    calls: [
      fakeTry({
        at: ago(3),
        ended: ago(2.999),
        changes: { items: 3, orders: 1, "reservations of the shops": null },
        log: {
          lines: [
            { level: "log", text: "3 items in stock", at: ago(3) },
            { level: "warn", text: "MUG-01 is nearly out", at: ago(2.9995) },
          ],
          cut: false,
        },
      }),
    ],
  }),
  step("until the shop opens", 2.9, { kind: "sleep", options: null, calls: [] }),
  fakeFailedStep("charge the card", REFUSED, {
    startedAt: ago(2),
    endedAt: ago(1.5),
    tries: 3,
    calls: [
      fakeTry({
        at: ago(1.5),
        ended: ago(1.499),
        failure: fakeFailure(REFUSED),
        log: { lines: [{ level: "error", text: "422 from the payment service", at: ago(1.5) }], cut: false },
      }),
      fakeTry({ at: ago(1.7), ended: null, counted: false }),
      fakeTry({ at: ago(2), ended: ago(1.999), failure: fakeFailure("It took too long", { cause: "timed_out" }) }),
    ],
    outside: {
      calls: [
        { host: "api.example.com", method: "POST", status: 422, error: null, ms: 912, at: ago(1.5) },
        { host: "api.example.com", method: "POST", status: null, error: "timed_out", ms: 30_000, at: ago(2) },
      ],
      more: false,
    },
  }),
];
const halted = (id: string, over: Parameters<typeof fakeExecution>[1] = {}): FakeExecution =>
  fakeExecution(id, {
    state: "halted",
    function: "fulfilOrder",
    title: `Order ${id} of Ana Souza`,
    startedAt: ago(3),
    startsAt: ago(3),
    beganAt: ago(3),
    steps: HALTED_STEPS,
    input: { text: '{"order":48213,"gift":false}', cut: false },
    link: "/orders/48213",
    version: 3,
    halted: {
      why: "step_failed",
      step: "charge the card",
      stepId: "step-charge the card",
      at: ago(1.5),
      failure: fakeFailure(REFUSED),
    },
    acts: { cancel: true, retry: { same: 3, current: 5, before: null } },
    ...over,
  });
const MIXED: FakeExecution[] = [
  halted("48213"),
  halted("48210", { startedAt: ago(5) }),
  fakeExecution("48209", { state: "running", title: "Order 48209 of Li", startedAt: ago(0.1) }),
  fakeExecution("48208", { state: "sleeping", title: "Order 48208 of Bruno Costa", startedAt: ago(20) }),
  fakeExecution("48207", { state: "waiting", title: null, function: "approveRefund", startedAt: ago(26) }),
  fakeExecution("48206", { title: "Order 48206 of Carla Dias", startedAt: ago(30), endedAt: ago(29.9) }),
  fakeExecution("48205", { state: "cancelled", startedAt: ago(50), endedAt: ago(49) }),
];
const STARTS: Partial<FakeAppAccess> = {
  ...fakeWebhooks(
    fakeWebhook("payments", { pausedAt: ago(2), lastCallAt: ago(1) }),
    fakeWebhook("orders", { halted: { count: 4, groups: [fakeHaltedCalls(4, { first: ago(9), last: ago(8) })] } }),
    fakeWebhook("new-customers-of-the-shops", { lastCallAt: null }),
  ),
  timed: [
    fakeSchedule("morning", { nextAt: ago(-21), last: { slot: ago(3), outcome: "done" } }),
    fakeSchedule("shelves", {
      timing: { cron: "*/15 9-17 * * 1-5", timezone: "Europe/Lisbon" },
      pausedAt: ago(5),
      missed: 20,
      last: { slot: ago(5), outcome: "failed" },
    }),
    fakeSchedule("night-count-of-every-shop", { timing: { every: HOUR }, offAt: ago(50), nextAt: null, last: null }),
  ],
};

/** One for each number it answers. */
const NUMBERS: FakeListener[] = [
  fakeListener("l1", {
    key: "+55 11 5550-0101",
    ...{ state: "halted", haltedFor: "endings", restarts: 5, since: ago(1), last: { at: ago(1), reason: "threw" } },
  }),
  fakeListener("l2", {
    key: "+55 11 5550-0102",
    ...{ state: "waiting", restarts: 2, since: ago(0), nextAt: ago(-0.002), last: { at: ago(0), reason: "returned" } },
  }),
  fakeListener("l3", { key: "+55 11 5550-0103", since: ago(30), status: "Connected, 3 chats open" }),
  fakeListener("l4", { listener: "prices", state: "stopped", stoppedBy: "person", since: ago(50) }),
];
const LONG_LISTENERS = Array.from({ length: 50 }, (_, n) =>
  fakeListener(`l${n}`, {
    listener: "receive_messages_of_every_shop_of_the_whole_south_region_v2",
    key: n % 2 ? `${n}` : `bartholomew.featherstonehaugh-cholmondeley+shop-${n}@accounting.example.com`,
    status: n % 3 ? LONG_TITLE : null,
    ...{ restarts: 12_000, since: ago(400), last: { at: ago(400), reason: "crashed" } },
    ...(n === 0 ? { state: "halted", haltedFor: "computing" } : {}),
  }),
);

const TAB = `${APP}?tab=activity`;
/**
 * What needs a person first, under how many are in each state, then the newest executions, what keeps running, the
 * schedules and the webhooks.
 */
export const Tab = at(TAB, { executions: MIXED }, { access: { ...STARTS, runs: NUMBERS } });
/** Its code failed on messages it was told of: it is told of no more until somebody resumes it. */
const heard = { since: ago(3), skipped: 1284, failure: fakeFailure(REFUSED) };
export const MessagesStopped = at(TAB, { messages: heard });
/** And as it was told that a place was taken back, so it may keep what it copied there. */
export const LostPlaces = at(TAB, { lost: [{ need: "orders_room", since: ago(3), failure: fakeFailure(REFUSED) }] });
export const MessagesStoppedWorstCase = at(TAB, {
  messages: { ...heard, failure: fakeFailure(LONG_ERROR) },
  lost: [1, 2].map((n) => ({
    ...{ need: `messages_of_every_shop_of_the_whole_south_region_${n}`, since: ago(400) },
    failure: fakeFailure(LONG_ERROR),
  })),
});
/** Its code failed on what became of a sign-in it holds: a person has it told again, or lets it go. */
const changes = { account: "phone", count: 2, since: ago(3), failure: fakeFailure(REFUSED) };
export const ChangesUntold = at(TAB, { changes });
export const ChangesUntoldWorstCase = at(TAB, {
  changes: { ...changes, account: "phones_of_every_shop_of_the_whole_south_region", failure: fakeFailure(LONG_ERROR) },
});
export const DroppingChanges = at(
  TAB,
  { changes },
  {
    play: async () => {
      await userEvent.click(await found(".page .ac-acts.app-ver__more .ac-btn", 1));
      await found('[role="dialog"]');
    },
  },
);
/** Nothing waits for anybody. */
export const NothingWaits = at(TAB, { executions: MIXED.slice(2) });
/** One that only runs at its times, and never did yet. */
export const OnlySchedules = at(TAB, {}, { access: { timed: [fakeSchedule("morning", { last: null })] } });
/** One that only keeps running. */
export const OnlyListeners = at(TAB, {}, { access: { runs: NUMBERS.slice(2) } });
/** Connections that its code opened to outside services, from a tool that an agent calls and from a Listener. */
export const OnlyConnections = at(
  TAB,
  {},
  {
    access: {
      sockets: [
        fakeSocket("c1", { openedAt: ago(30) }),
        fakeClosedSocket(
          "c2",
          { at: ago(2), reason: "call_ended", code: 1001 },
          { openedAt: ago(2.01), openedIn: "tool", openedBy: "ask_the_scale", host: "scale.example.com" },
        ),
      ],
    },
  },
);
/** It never did anything by itself. */
export const Empty = at(TAB, {}, { play: shows(".ac-empty") });
/** For whoever manages the workspace's apps and isn't in this one's audience: facts, and the way in. */
export const TabFromOutside = at(TAB, { executions: MIXED, outside: ["orders"] }, { access: STARTS });
/** Long names, thousands of executions. */
export const TabWorstCase = at(
  TAB,
  {
    executions: [
      halted("1", { title: LONG_TITLE, function: "reconcileInvoicesOfEveryShopOfTheRegionWithTheBankStatement" }),
      halted("2", {
        title: LONG_TITLE,
        halted: { why: "another_path", step: null, stepId: null, at: ago(90), failure: null },
      }),
      ...Array.from({ length: 10_001 }, (_, i) => fakeExecution(`d${i}`, { startedAt: ago(100) })),
    ],
  },
  { app: { app: LONG_APP }, access: { ...STARTS, runs: LONG_LISTENERS } },
);

/** What was changed of it and what it did by itself, as the audit log has it (ADR 0414 §12). */
const ANA = { id: "u-ana", name: "Ana Souza" };
const ADA = { type: "agent" as const, id: "a-ada", name: "Ada" };
const about = (over: Record<string, unknown> = {}) => ({ app: "Orders", handle: "orders", ...over });
const SALES = { channelId: "c-sales", channel: { id: "c-sales", name: "sales", kind: "channel" as const } };
const ENTRIES = [
  fakeAppEntry("posted", { at: ago(1), action: "workspace_app.posted", details: about(), onBehalfOf: ANA, ...SALES }),
  fakeAppEntry("notified", { at: ago(2), details: about({ people: 12, waits: true }) }),
  fakeAppEntry("resumed", {
    at: ago(2.5),
    actor: { type: "person", ...ANA },
    action: "workspace_app.resumed",
    details: about(),
  }),
  fakeAppEntry("stopped", {
    at: ago(3),
    actor: { type: "system", id: null, name: null },
    action: "workspace_app.paused",
    details: about({ reason: "killed" }),
  }),
  fakeAppEntry("live", {
    at: ago(27),
    actor: ADA,
    action: "workspace_app.version_live",
    details: about({ version: 1 }),
    onBehalfOf: ANA,
  }),
  fakeAppEntry("made", {
    at: ago(28),
    actor: ADA,
    action: "workspace_app.created",
    details: about(),
    onBehalfOf: ANA,
  }),
];
const auditRow = ".audit-row";
export const Entries = at(TAB, { audit: ENTRIES }, { play: shows(auditRow) });
/** An app's post, opened: who was using it then, and where it went. */
export const EntryOpen = at(
  TAB,
  { audit: ENTRIES },
  {
    play: async () => {
      await userEvent.click(await found(auditRow));
      await found(".audit-panel__facts");
    },
  },
);
/** Long names, and more of them than a page holds. */
export const EntriesWorstCase = at(
  TAB,
  {
    audit: Array.from({ length: 45 }, (_, i) =>
      fakeAppEntry(`e-${i}`, {
        at: ago(i * 5),
        actor: { type: "app", id: LONG_APP.id, name: LONG_NAME },
        details: { app: LONG_NAME, handle: "orders", people: 12_840, waits: i % 2 === 0 },
        onBehalfOf: { id: "u-long", name: "Bartholomew Featherstonehaugh-Cholmondeley de Vasconcelos e Silva" },
      }),
    ),
  },
  { app: { app: LONG_APP }, play: shows(auditRow) },
);

const LIST = `${APP}/executions`;
export const List = at(LIST, {
  executions: [...MIXED, ...MIXED.map((one) => again(one, "b")), ...MIXED.map((one) => again(one, "c"))],
});
function again({ execution, steps }: FakeExecution, id: string): FakeExecution {
  return { steps, execution: { ...execution, id: `${execution.id}${id}` } };
}
List.parameters = { ...List.parameters, covers: { route: "/org/$orgId/app-manage/$app/executions/" } };
export const ListOfNoneLike = at(`${LIST}?state=waiting&title=Rio`, { executions: MIXED });
/** Those that Halted on one Step, decided on at once. */
export const HaltedTogether = at(`${LIST}?function=fulfilOrder&why=step_failed&step=charge%20the%20card`, {
  executions: MIXED,
});
export const CancelAllAsked = at(
  `${LIST}?function=fulfilOrder&why=step_failed&step=charge%20the%20card`,
  { executions: MIXED },
  {
    play: async () => {
      await userEvent.click(await found(".page .ac-btn:not(.ac-btn--primary)", -1));
      await found('[role="dialog"]');
    },
  },
);
const EVERY = `/org/${ORG_ID}/app-executions`;
/** Every app's in one list, for whoever manages them. */
export const EveryApp = at(EVERY, {
  executions: [
    fakeExecution("s1", { app: STOCK, title: "Count the shelves", state: "running", startedAt: ago(0.2) }),
    ...MIXED,
  ],
});
EveryApp.parameters = { ...EveryApp.parameters, covers: { route: "/org/$orgId/app-executions" } };
export const EveryAppWorstCase = at(
  EVERY,
  {
    executions: MIXED.map((one) => ({ ...one, execution: { ...one.execution, app: LONG_APP, title: LONG_TITLE } })),
    outside: ["stock"],
  },
  { app: { app: LONG_APP } },
);

const PAGE = `${APP}/executions/48213`;
const onStep = shows(".app-act__try, .app-act__name");
/** Halted: why, what its code said, what may be decided, and the Step it Halted on. */
export const Halted = at(PAGE, { executions: MIXED }, { play: onStep });
/** Another Step of it, at its own address: what it answered, logged and changed. */
export const OneStep = at(`${PAGE}?step=step-reserve%20the%20stock`, { executions: MIXED }, { play: onStep });
/** A Step whose code spoke with a service over a connection. */
export const StepWithConnections = at(
  `${PAGE}?step=step-reserve%20the%20stock`,
  { executions: MIXED },
  {
    play: onStep,
    access: {
      sockets: [
        fakeClosedSocket(
          "c1",
          { at: ago(2.999), by: "app", code: 1000 },
          { step: "step-reserve the stock", openedAt: ago(3), openedIn: "step", openedBy: "fulfilOrder" },
        ),
      ],
    },
  },
);
export const CancelAsked = at(
  PAGE,
  { executions: MIXED },
  {
    play: async () => {
      await onStep();
      await userEvent.click(await found(".ac-pagehead .ac-btn, header .ac-btn", -1));
      await found('[role="dialog"]');
    },
  },
);
export const Running = at(
  `${APP}/executions/1`,
  {
    executions: [
      fakeExecution("1", {
        state: "running",
        title: "Order 48209 of Li",
        startedBy: { via: "agent", person: "Joana Prado", agent: "Atlas", webhook: null, execution: null },
        movesTo: 5,
        steps: [
          step("reserve the stock", 0.4),
          step("charge the card", 0.1, {
            state: "again",
            tries: 1,
            endedAt: null,
            dueAt: ago(-0.05),
            failure: fakeFailure(REFUSED),
            calls: [fakeTry({ at: ago(0.1), ended: ago(0.099), failure: fakeFailure(REFUSED) })],
          }),
          step("tell the shop", 0.01, {
            state: "running",
            endedAt: null,
            calls: [fakeTry({ at: ago(0.01), ended: null })],
          }),
        ],
      }),
    ],
  },
  { play: onStep },
);
/** Its next Step waits for the computer its browsers open on, which is off, and says so on top of the app too. */
export const WaitsForItsBrowser = at(
  `${APP}/executions/1`,
  {
    away: { computer: LONG_NAME, count: 12_840, since: ago(30) },
    executions: [
      fakeExecution("1", {
        state: "running",
        title: LONG_TITLE,
        steps: [
          step("list the clients", 30),
          step(`read the statement of ${LONG_NAME} at the portal of the region`, 29.9, {
            ...{ state: "browser", tries: 0, endedAt: null, calls: [] },
          }),
        ],
      }),
    ],
  },
  { play: onStep, app: { app: LONG_APP } },
);
const command = (n: number, verb: string, target: string | null, ms = 380, error: string | null = null) => ({
  ...{ at: ago(0.1 - n / 10_000), ms, verb, target, error },
});
/** A Step that drove a browser: its last commands, the one that failed, and the rest on a press. */
export const DroveABrowser = at(
  `${APP}/executions/1`,
  {
    executions: [
      fakeExecution("1", {
        state: "running",
        title: "Report of December",
        steps: [
          step("file the report", 0.1, {
            state: "again",
            endedAt: null,
            dueAt: ago(-0.05),
            failure: fakeFailure("Nothing on the page matches"),
            calls: [
              fakeTry({
                at: ago(0.1),
                ended: ago(0.09),
                failure: fakeFailure("Nothing on the page matches"),
                visits: [
                  command(0, "open", "bank", 2100),
                  command(1, "goto", "shop.example.com", 900),
                  ...Array.from({ length: 34 }, (_, i) => command(i + 2, "fill", `#row-${i + 1} input[name="amount"]`)),
                  command(40, "click", `button of ${LONG_NAME} in the form of the shops of the whole south region`),
                  command(
                    41,
                    "waitFor",
                    "[data-testid=receipt-of-the-quarterly-statement]",
                    10_000,
                    "element_not_found",
                  ),
                ],
              }),
              fakeTry({ at: ago(0.2), ended: ago(0.199), visits: [command(0, "open", "bank", 5, "no_browser")] }),
            ],
          }),
        ],
      }),
    ],
  },
  { play: onStep },
);
export const Done = at(
  `${APP}/executions/1`,
  {
    executions: [
      fakeExecution("1", {
        title: "Order 48206 of Carla Dias",
        startedAt: ago(30),
        endedAt: ago(29.9),
        startedBy: {
          via: "execution",
          person: null,
          agent: null,
          webhook: null,
          execution: { id: "9", function: "nightlyOrders", title: null },
        },
        result: { text: '{"sent":true,"tracking":"BR48206"}', cut: false },
        log: { lines: [{ level: "log", text: "All set", at: ago(29.9) }], cut: false },
        steps: [step("reserve the stock", 30), step("send it", 29.95, { result: { text: '"BR48206"', cut: false } })],
      }),
    ],
  },
  { play: onStep },
);
/** It ended over 30 days ago. */
export const DetailGone = at(
  `${APP}/executions/1`,
  { executions: [fakeExecution("1", { detailed: false, startedAt: ago(1500), endedAt: ago(1499) })] },
  { play: shows(".ac-setnote") },
);
/** The app is paused, so nothing of it goes on. */
export const AppPaused = at(
  PAGE,
  { executions: MIXED },
  { play: onStep, app: { listed: { standing: fakePause(["person"]) } } },
);
export const FromOutside = at(PAGE, { executions: MIXED, outside: ["orders"] }, { play: onStep });
const manySteps = [
  ...Array.from({ length: 60 }, (_, i) =>
    step("import a page of invoices from the bank of the south region", 9 - i / 10, { id: `s${i}`, nth: i }),
  ),
  fakeFailedStep("reconcileInvoicesOfEveryShopOfTheRegionWithTheBankStatement", LONG_ERROR, {
    id: "worst",
    startedAt: ago(2),
    endedAt: ago(1.9),
  }),
];
/** Many Steps, a long title, a long error, a result that was cut. */
export const WorstCase = at(
  `${APP}/executions/1?step=worst`,
  {
    executions: [
      halted("1", {
        app: LONG_APP,
        title: LONG_TITLE,
        function: "reconcileInvoicesOfEveryShopOfTheRegionWithTheBankStatement",
        steps: manySteps,
        input: { text: JSON.stringify({ invoices: Array.from({ length: 60 }, (_, i) => `INV-${i}`) }), cut: true },
        acts: { cancel: true, retry: { same: 41_233, current: 41_240, before: 41_199 } },
        version: 41_233,
        halted: {
          why: "step_failed",
          step: "reconcileInvoicesOfEveryShopOfTheRegionWithTheBankStatement",
          stepId: "worst",
          at: ago(1.9),
          failure: fakeFailure(LONG_ERROR),
        },
      }),
    ],
  },
  { app: { app: LONG_APP }, play: onStep },
);
/** A Step that gave work to agents, and the wait for one's answer. */
const WORKS = {
  executions: [
    fakeExecution("1", {
      state: "waiting",
      title: "Order 48209 of Li",
      steps: [
        step("read what it says", 0.4, {
          work: [
            fakeAgentWork({ id: "1", task: "r-1" }),
            fakeAgentWork({ id: "2", agent: LONG_NAME, state: "waiting" }),
            fakeAgentWork({ id: "3", state: "failed", why: "answer_does_not_fit" }),
            fakeAgentWork({ id: "4", state: "out_of_budget" }),
            fakeAgentWork({ id: "5", need: "writer", agent: null, state: "unavailable" }),
          ],
        }),
        step("wait", 0.3, {
          ...{ kind: "wait", name: null, state: "waiting", forAgent: true, endedAt: null, options: null },
          ...{ calls: [], work: [fakeAgentWork({ id: "1", task: "r-1" })] },
        }),
      ],
    }),
  ],
};
export const GaveWork = at(`${APP}/executions/1?step=step-read%20what%20it%20says`, WORKS, { play: onStep });
export const WaitsForAnAgent = at(`${APP}/executions/1?step=step-wait`, WORKS, { play: shows(".app-act__name") });

/** There is no such execution. */
export const NoSuchExecution = at(`${APP}/executions/nope`, {}, { play: shows(".ac-empty") });
