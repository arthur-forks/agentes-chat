import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import {
  ARCHIVED,
  type FakeAppTools,
  fakeAppsUsage,
  fakeAppTool,
  fakeAppTools,
  fakeComputing,
  fakePause,
} from "../../test/fakes/workspace-apps";
import { ORG_ID } from "../app";
import { asMember, settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/workspace-app/AppsMadeHere.tsx",
        "components/workspace-app/AppChips.tsx",
        "components/workspace-app/AppsUsage.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** Settings › Connectors, as the workspace's owner sees it. */
export const Connectors: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/connectors`), tags: ["long-text"] };

/** The same section for a member with no extra permissions. */
export const Member: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/connectors`, { state: asMember });

const LIST = `/org/${ORG_ID}/settings/connectors`;
const madeHere = (app: FakeAppTools | FakeAppTools[]): StoryObj => ({
  ...settingsScreen(LIST, { state: { appTools: [app].flat() } }),
  tags: ["long-text"],
});

/** The workspace's own apps, under what is connected. */
export const MadeInThisWorkspace = madeHere(fakeAppTools());

const made = (id: string, name: string, listed: FakeAppTools["listed"] = {}, tools = 0): FakeAppTools =>
  fakeAppTools({
    app: { id: `app-${id}`, handle: id, name },
    tools: Array.from({ length: tools }, (_, n) => fakeAppTool({ tool: `${id}.${n}`, offered: n === 0 })),
    listed,
  });
const EVERYONE = { everyone: true, roles: 0, people: 0 };

/** What whoever manages the apps reads of each: how it stands, whose it is, who can use it, what agents are offered. */
export const EveryStateOfAnApp = madeHere([
  made("orders", "Orders", { audience: EVERYONE, asks: true }, 3),
  made("holidays", "Holidays", { draft: true, version: null, hasPage: false }),
  made("stock", "Stock count", {
    standing: fakePause(["person"]),
    audience: { everyone: false, roles: 1, people: 3 },
  }),
  made("travel", "Travel", {
    draft: true,
    standing: fakePause(["owner_left", "killed", "person"]),
    owner: null,
    asks: true,
  }),
  made("fleet", "Fleet", { standing: ARCHIVED, audience: EVERYONE }, 2),
]);

const NAMES = [
  "Orders",
  "Stock count",
  "Holidays",
  "Invoices and receipts of the shops of the whole south region",
  "R",
];
/** Two hundred of them, the first ones in sight, with a search. */
export const TwoHundredApps = madeHere(
  Array.from({ length: 200 }, (_, n) =>
    made(`a${n}`, `${NAMES[n % NAMES.length]} ${n + 1}`, {
      ...(n % 7 === 3 ? { standing: fakePause(["killed"]) } : {}),
      audience: { everyone: false, roles: n % 4, people: n },
      ...(n % 3 === 0 ? { owner: null } : {}),
    }),
  ),
);

const HOUR = 3600;
const DAYS = Array.from({ length: 29 }, (_, n) => (n % 7 > 4 ? 0 : 1200 + ((n * 977) % 7000)));
/** What the workspace's apps use, against its limits where an operator set them, on a server with a billing service. */
const used = (
  today: number,
  {
    limit = null,
    apps = 3,
    room = null,
    paused = false,
  }: { limit?: number | null; apps?: number; room?: number | null; paused?: boolean } = {},
): StoryObj => ({
  ...settingsScreen(LIST, {
    state: {
      appTools: [made("orders", "Orders", { ...(paused && { standing: fakePause(["computing"]) }) })],
      authConfig: { billingUrl: "https://billing.example.com" },
      appsUsage: fakeAppsUsage({
        apps: { count: apps, limit: room },
        computing: {
          ...{ today, limit, days: fakeComputing([...DAYS, today]) },
          pausedUntil: paused ? "2026-12-25T00:00:00.000Z" : null,
        },
        most: ["Orders", NAMES[3] ?? "", "Stock count"],
      }),
    },
  }),
  play: async () => {
    const [title] = await within(document.body).findAllByText("Last 30 days", {}, { timeout: 5000 });
    title?.closest("section")?.scrollIntoView({ block: "end" });
  },
});
/** Numbers by themselves, as on any server where nobody set a limit. */
export const AppsUsageWithoutLimits = used(1.6 * HOUR);
export const AppsUsageUnderTheLimits = used(2 * HOUR, { limit: 10 * HOUR, room: 25 });
/** 80% of the day's computing: whoever manages billing gets the way to more. */
export const AppsUsageNearTheLimit = used(8 * HOUR, { limit: 10 * HOUR, room: 25 });
/** Used up, which pauses them all until tomorrow, and no room for another app. */
export const AppsUsageAtTheLimits = used(10.2 * HOUR, { limit: 10 * HOUR, apps: 25, room: 25, paused: true });

const HELPDESK = "Finds the shop's tickets, reads one and answers it in the shop's name.";
const connector = (id: string, name: string, over: Partial<FakeAppTools> = {}, tools = 3): FakeAppTools => {
  const app = made(id, name, { hasPage: false, audience: EVERYONE, description: HELPDESK, ...over.listed }, tools);
  return { ...app, ...over, listed: app.listed };
};
const having = (count: number) =>
  Array.from({ length: 3 }, (_, n) =>
    fakeAppTool({
      tool: `find.${n}`,
      offered: n < 2,
      agents: { count, ids: Array.from({ length: count }, (__, i) => `a-${i}`) },
    }),
  );

/** One an agent made for a service without a Connector: what it is for, its tools and the agents that have some. */
export const AConnector = madeHere(connector("helpdesk", "Helpdesk", { tools: having(2) }));

const THEIRS = { others: true, listed: { owner: { id: "u-bia", name: "Bia Lima" }, description: HELPDESK } };
/** The same to somebody who may only use it, Paused too: it says whose it is and opens nothing. */
export const ConnectorsOfOthers: StoryObj = {
  ...settingsScreen(LIST, {
    state: (s) => ({
      ...asMember(s),
      appTools: [
        connector("helpdesk", "Helpdesk", { ...THEIRS, tools: having(2) }),
        connector("rates", "Rates", {
          others: true,
          listed: { owner: null, description: null, standing: fakePause(["killed"]) },
        }),
      ],
    }),
    // A member with nothing of their own starts on Personal: these are the team's, the first of the two.
    play: async () => userEvent.click((await within(document.body).findAllByRole("radio"))[0] as HTMLElement),
  }),
  tags: ["long-text"],
};

/** The longest name and description, one of each kind of row. */
export const ConnectorsWorstCase = madeHere([
  connector("mine", NAMES[3] ?? "", {
    tools: having(140),
    listed: {
      description:
        "Reconciles every invoice of the previous quarter with the bank's statement at https://statements.accounting-of-the-south-region.example.com/quarterly/2026 and tells the finance team what is missing, what is late and what was paid twice, in the words of the shop that sent it, for each one of its suppliers.",
      draft: true,
      asks: true,
      standing: fakePause(["person"]),
      owner: { id: "u-1", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" },
    },
  }),
  connector("theirs", `${NAMES[3]} and of the north`, {
    others: true,
    listed: {
      description: "Keeps_the_orders_of_the_shop_and_of_each_supplier_in_one_place_without_a_single_space_in_its_name",
      standing: fakePause(["killed"]),
      owner: { id: "u-1", name: "Maria Fernanda Albuquerque de Vasconcelos e Silva" },
    },
  }),
]);
