import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import {
  type FakeAppVersions,
  type FakeVersion,
  fakeAppVersions,
  fakeNotRebuilt,
  fakeRebuilt,
  fakeVersion,
} from "../../test/fakes/workspace-app-versions";
import { fakeAppAccess, fakeReachRequest, fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ATLAS_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/App Versions",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-versions/$app/$version",
      files: [
        "components/workspace-app/versions/AppVersionPage.tsx",
        "components/workspace-app/versions/GoLive.tsx",
        "components/workspace-app/versions/VersionFilePage.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. */
const found = async (selector: string): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = document.querySelector<HTMLElement>(selector);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const shows = (selector: string) => async () => {
  await found(selector);
};
const at = (
  path: string,
  over: Partial<FakeAppVersions> = {},
  play = shows(".app-ver__row, .app-ver__file, .ac-diff"),
  more: Partial<FakeState> = {},
) =>
  screen(`/org/${ORG_ID}/app-versions/orders${path}`, {
    state: (s: FakeState): FakeState => ({ ...s, appVersions: [fakeAppVersions(over)], ...more }),
    play,
  });
const asked = async () => {
  await userEvent.click(await found(".ac-pagehead .ac-btn--primary"));
  await found('[role="dialog"] .app-ver__part');
};

/** The newest first: one ready, the live one, one its agent still tries, one that waits for approval. */
const listed = {
  live: 7,
  versions: [
    fakeVersion(10, { state: "waits", message: "Read the supplier's prices" }),
    fakeVersion(9, { state: "held", message: "Try another way to add up the totals" }),
    ...fakeAppVersions().versions,
  ],
};
export const Listed: StoryObj = {
  ...at("", listed),
  parameters: {
    covers: {
      route: "/org/$orgId/app-versions/$app/",
      files: ["components/workspace-app/versions/AppVersionsPage.tsx"],
    },
  },
};
/** For someone who may have the app changed and makes nothing live. */
export const ListedToRead: StoryObj = at("", { ...listed, manages: false, alone: true });
export const ListedLoading: StoryObj = screen(`/org/${ORG_ID}/app-versions/orders`, {
  prepare: (api) => {
    api.workspaceApps.versions = () => new Promise(() => {});
  },
  reads: 1,
});
export const NoneYet: StoryObj = at("", { live: null, versions: [] }, shows(".ac-empty"));

/** agentes.chat built the live one again for a newer App kit: the one it made is there to make live. */
export const BuiltAgain: StoryObj = at("", fakeRebuilt(), shows(".app-ver__rebuilt"));
/** What it couldn't build, with what in the source has to change, and the way to ask for it. */
const LONG = { ...fakeAppVersions().app, name: "Orders and invoices of the shops of the whole south region" };
const { rebuild: failed } = fakeNotRebuilt();
export const NotBuiltAgain: StoryObj = at(
  "",
  {
    app: LONG,
    ...(failed && {
      rebuild: {
        ...failed,
        problems: [
          ...failed.problems,
          ...Array.from(
            { length: 12 },
            (_, i) =>
              `lib/reports/quarterly-totals-of-every-shop-${i}.tsx, line ${i + 1}: Type '{ columns: Column<Order>[]; dense: true; }' is not assignable to type 'TableProps<Order>'.`,
          ),
        ],
      },
    }),
  },
  shows(".app-ver__rebuilt .ac-btn"),
  {
    openedApps: [
      fakeWorkspaceApp({
        app: LONG,
        manages: true,
        talk: { builder: { id: ATLAS_ID, name: "Atlas", handle: "atlas" } },
      }),
    ],
  },
);

/** What it changes, what agents are told, its packages and its source. */
const [ready] = fakeAppVersions().versions;
const whole = fakeVersion(8, {
  ...ready,
  changes: [
    ...(ready?.changes ?? []),
    {
      what: "tool",
      change: "changed",
      name: "orders.list",
      title: "List the orders",
      agents: true,
      does: { from: "read", to: "internal" },
    },
  ],
  endsForAgents: ["orders.list"],
  description: "The orders of the shop, with who asked for each and what it adds up to.",
  tools: [
    {
      name: "orders.list",
      title: "List the orders",
      description: "The orders of the shop, the newest first.",
      does: "internal",
      asks: "never",
      agents: true,
    },
    {
      name: "orders.cancel",
      title: "Cancel an order",
      description: "Marks an order as cancelled. It stays in the list.",
      does: "internal",
      asks: "ask",
      agents: true,
    },
  ],
  skills: [{ name: "closing-the-month", description: "How to close a month of orders." }],
  packages: [
    { name: "zod", version: "4.1.5" },
    { name: "date-fns", version: "4.1.0" },
  ],
  packagesMore: 3,
});
const others = fakeAppVersions().versions.slice(1);
export const Ready: StoryObj = at("/8", { versions: [whole, ...others] });
/** Whoever may change the app opens it as a test, and reads what its tests did. */
export const ReadyToTest: StoryObj = at("/8", { versions: [{ ...whole, tries: true }, ...others] });
export const GoingLive: StoryObj = at("/8", { versions: [whole, ...others] }, asked);
export const GoingBack: StoryObj = at("/6", {}, asked);

/** What it calls outside by now: every line of it, with any public site and a search that sends a question. */
const FAR = `*.${"supplier-returns-reconciliation".repeat(2)}.warehouse.example.com:8443`;
const outside: FakeVersion["changes"] = [
  { what: "host", change: "added", name: "api.example.com", postReads: false },
  { what: "host", change: "added", name: "search.example.com", postReads: true },
  { what: "host", change: "added", name: null, postReads: false },
  { what: "host", change: "changed", name: "files.example.com:8443", postReads: true },
  { what: "host", change: "removed", name: "old.example.com", postReads: false },
];
const calls = fakeVersion(8, { ...whole, message: "Read the supplier's prices", changes: outside });
export const GoingLiveWithHosts: StoryObj = at("/8", { versions: [calls, ...others] }, asked);

/** The places of the workspace it reads by now. */
const places: FakeVersion["changes"] = [
  { what: "place", change: "added", name: "The orders people write there", is: "channel", history: true },
  { what: "place", change: "added", name: "Delivery notes", is: "folder" },
  { what: "place", change: "removed", name: "The shop's rules", is: "wiki" },
];
export const GoingLiveWithPlaces: StoryObj = at(
  "/8",
  { versions: [fakeVersion(8, { ...whole, message: "Read what the shops write", changes: places }), ...others] },
  asked,
);

/** What outside services may call from then on, and one that ends. */
export const GoingLiveWithWebhooks: StoryObj = at(
  "/8",
  {
    versions: [
      fakeVersion(8, {
        ...whole,
        message: "Take orders from WhatsApp",
        changes: [{ what: "webhook", change: "removed", name: "shop", methods: ["POST"], signed: true }],
        opens: [
          { webhook: "whatsapp", methods: ["GET", "POST"], unsigned: false },
          {
            webhook: "payments_and_refunds_of_every_shop_of_the_whole_south_region_v2",
            methods: ["POST"],
            unsigned: true,
          },
        ],
      }),
      ...others,
    ],
  },
  asked,
);

/** When its code runs by itself from then on: a new time, one that moves, one a person switched off, and one that ends. */
export const GoingLiveWithSchedules: StoryObj = at(
  "/8",
  {
    versions: [
      fakeVersion(8, {
        ...whole,
        message: "Count the shelves during the day",
        changes: [
          { what: "schedule", change: "removed", name: "night", timing: { cron: "0 2 * * *", timezone: "Etc/UTC" } },
        ],
        starts: [
          {
            schedule: "morning",
            timing: { cron: "0 9 * * 1-5", timezone: "America/Sao_Paulo" },
            was: { cron: "0 8 * * *", timezone: "America/Sao_Paulo" },
            off: false,
          },
          { schedule: "shelves", timing: { every: 900_000 }, was: null, off: false },
          {
            schedule: "reconcile_invoices_of_every_shop_of_the_whole_south_region_v2",
            timing: { cron: "7,11,29 6-21/5 1,15 1-6 1-5", timezone: "America/Argentina/ComodRivadavia" },
            was: { every: 86_400_000 },
            off: true,
          },
        ],
      }),
      ...others,
    ],
  },
  asked,
);

/** What keeps running: one that starts, many that start again with the new code, and one that ends for good. */
export const GoingLiveWithListeners: StoryObj = at(
  "/8",
  {
    versions: [
      fakeVersion(8, {
        ...whole,
        message: "Answer the messages of every shop",
        listeners: [
          { listener: "receive_messages_of_every_shop_of_the_whole_south_region_v2", keys: 50, does: "restarts" },
          { listener: "prices", keys: 0, does: "starts" },
          { listener: "stock", keys: 1, does: "stops" },
        ],
      }),
      ...others,
    ],
  },
  asked,
);

/** Work that lasts days is in flight: some moves, some stays, some has no place in it, and some is Halted. */
const inFlight = [
  { name: "renewContracts", count: 214, halted: 2, moves: true },
  { name: "remindCustomers", count: 1, halted: 0, moves: false },
  { name: "importOrders", count: 3, halted: 38, moves: null },
];
export const GoingLiveWithExecutions: StoryObj = at(
  "/8",
  {
    versions: [{ ...whole, executions: inFlight, tables: { runs: [], stays: [], problem: null } }, ...others],
  },
  asked,
);
/** The tables change under what stays behind. */
export const GoingLiveLeavesExecutions: StoryObj = at(
  "/8",
  { versions: [{ ...whole, executions: inFlight }, ...others] },
  asked,
);

/** What it calls still waits: the app's request stands on its page, to decide on right there. */
const request = fakeReachRequest({
  id: "ask-8",
  version: 8,
  pieces: [
    { id: "host:api.example.com", kind: "host", host: "api.example.com" },
    { id: "host:search.example.com", kind: "host", host: "search.example.com", postReads: true },
  ],
});
export const WaitsForHosts: StoryObj = at(
  "/8",
  {
    versions: [
      {
        ...calls,
        state: "waits",
        request: "ask-8",
        changes: outside?.slice(0, 2),
        waitsFor: [
          { kind: "host", name: "api.example.com" },
          { kind: "host", name: "search.example.com", postReads: true },
        ],
      },
      ...others,
    ],
  },
  shows(".wa-reach"),
  { appAccesses: [fakeAppAccess({ request })] },
);

/** Going back to one whose host was taken back since: the dialog asks for it instead. */
const taken: FakeAppVersions["versions"] = fakeAppVersions().versions.map((one) =>
  one.number === 6
    ? {
        ...one,
        state: "waits",
        mayAsk: true,
        changes: [{ what: "host", change: "added", name: "api.example.com", postReads: false }],
        waitsFor: [{ kind: "host", name: "api.example.com" }],
      }
    : one,
);
export const GoingBackAsks: StoryObj = at("/6", { versions: taken }, asked);
/** Once it is asked for, the request stands where that was said. */
export const GoingBackAsked: StoryObj = at(
  "/6",
  { versions: taken, went: { state: "asked", request: "ask-6" } },
  async () => {
    await asked();
    await userEvent.click(await found('[role="dialog"] .ac-btn--primary'));
    await found('[role="dialog"] .wa-reach');
  },
  {
    appAccesses: [
      fakeAppAccess({ request: { ...request, id: "ask-6", version: 6, pieces: request.pieces.slice(0, 1) } }),
    ],
  },
);

/** Someone else was faster: the dialog says so, and what changes by now. */
export const LiveChangedMeanwhile: StoryObj = at("/8", { versions: [whole, ...others], overtakenBy: 6 }, async () => {
  await asked();
  await userEvent.click(await found('[role="dialog"] .ac-btn--primary'));
  await found('[role="dialog"] [role="alert"]');
});

/** Something in it has to be approved before anybody makes it live. */
export const WaitsForApproval: StoryObj = at("/8", {
  versions: [
    fakeVersion(8, {
      state: "waits",
      message: "Read the supplier's prices",
      waitsFor: [
        { kind: "account", name: "supplier", need: { is: "account", label: "The supplier's shop" } },
        { kind: "host", name: "api.example.com" },
        { kind: "host", name: null },
      ],
    }),
    ...others,
  ],
});

/** Its page while it loads, and once there is no such Version. */
export const Loading: StoryObj = screen(`/org/${ORG_ID}/app-versions/orders/8`, {
  prepare: (api) => {
    api.workspaceApps.version = () => new Promise(() => {});
  },
  reads: 1,
});
export const Gone: StoryObj = at("/99", {}, shows(".ac-empty"));

/** Hundreds of files, names with no space in them, long words of its maker, and every kind of change. */
const far: FakeVersion["executions"] = [
  { name: "reconciliationOverviewOfEverySupplierWithTheReturnsOfTheQuart", count: 12_408, halted: 0, moves: true },
  { name: "renew", count: 1, halted: 0, moves: false },
  { name: "warehouseReconciliationOfEverySupplierAndEveryReturn", count: 980, halted: 1204, moves: null },
];
const long = "Quarterly warehouse reconciliation with the returns of every supplier, by month and by warehouse";
export const WorstCase: StoryObj = at("/1284", {
  app: { id: "app-orders", handle: "orders", name: long, draft: false },
  live: 1271,
  versions: [
    fakeVersion(1284, {
      state: "ready",
      message: `${long}. ${long}. Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen.`,
      changes: [
        { what: "name", from: "Orders", to: long },
        { what: "language", from: "en", to: "pt-BR" },
        { what: "page", change: "added" },
        {
          what: "tool",
          change: "changed",
          name: "warehouse.reconciliation.supplierReturnsOverview",
          title: "warehouse.reconciliation.supplierReturnsOverviewByMonth",
          agents: true,
          does: { from: "read", to: "external" },
          asks: { from: "never", to: "ask" },
        },
        { what: "skill", change: "removed", name: "closing-the-month" },
        { what: "durable", change: "added", name: "reconciliation.everyQuarter" },
        { what: "host", change: "added", name: FAR, postReads: true },
      ],
      between: Array.from({ length: 5 }, (_, i) => ({ number: 1284 - i, message: i % 2 ? long : "Mend the totals" })),
      betweenMore: 8,
      tables: { runs: ["0002_a.sql", "0003_b.sql"], stays: [], problem: null },
      executions: far,
      built: false,
      packages: Array.from({ length: 14 }, (_, i) => ({
        name: i % 3 ? `package-${i}` : `@quarterly-warehouse/reconciliation-overview-${i}`,
        version: "10.12.1-rc.3",
      })),
      packagesMore: 212,
      files: [
        ...Array.from({ length: 300 }, (_, i) => ({
          path: `lib/reconciliation/supplierReturns/part-${i}.ts`,
          size: 1200 + i,
          change: i % 40 ? null : ("changed" as const),
        })),
        { path: `assets/${"reconciliationOverviewOfEverySupplier".repeat(4)}.png`, size: 4_194_304, change: "added" },
        { path: "index.ts", size: 2048, change: "removed" },
      ],
    }),
    fakeVersion(1271, { state: "live" }),
  ],
});

export const WorstCaseGoingLive: StoryObj = { ...WorstCase, play: asked };

/** A file against the live one: what didn't change is folded, and long lines wrap. */
const lines = Array.from({ length: 60 }, (_, i) => `  { sku: "${1000 + i}", amount: ${i * 3} },`);
const text = (rows: string[]) => ["export const orders = [", ...rows, "];"].join("\n");
const side = (version: number, shown: string | null) => ({ version, size: 2048, text: shown, cut: false });
const texts = {
  "index.ts": {
    now: side(8, text(lines.with(30, `  { sku: "1030", note: "${long}. ${long}." },`))),
    before: side(7, text(lines)),
  },
  "logo.png": { now: side(8, null), before: side(7, null) },
};
const files = [fakeVersion(8, { state: "ready", texts }), ...others];
export const FileChanged: StoryObj = at("/8?file=index.ts", { versions: files });
export const FileNotText: StoryObj = at("/8?file=logo.png", { versions: files }, shows(".app-ver__quiet"));
