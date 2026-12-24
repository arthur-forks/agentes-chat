import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeAppVersions, fakeAppVersions, fakeVersion } from "../../test/fakes/workspace-app-versions";
import { ORG_ID, screen } from "../app";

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
) =>
  screen(`/org/${ORG_ID}/app-versions/orders${path}`, {
    state: (s: FakeState): FakeState => ({ ...s, appVersions: [fakeAppVersions(over)] }),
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
export const GoingLive: StoryObj = at("/8", { versions: [whole, ...others] }, asked);
export const GoingBack: StoryObj = at("/6", {}, asked);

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
      ],
      between: Array.from({ length: 5 }, (_, i) => ({ number: 1284 - i, message: i % 2 ? long : "Mend the totals" })),
      betweenMore: 8,
      tables: { runs: ["0002_a.sql", "0003_b.sql"], stays: [], problem: null },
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
