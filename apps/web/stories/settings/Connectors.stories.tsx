import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import {
  ARCHIVED,
  type FakeAppTools,
  fakeAppAccess,
  fakeAppHost,
  fakeAppTool,
  fakeAppTools,
  fakePause,
} from "../../test/fakes/workspace-apps";
import { ADA_ID, ATLAS_ID, ORG_ID } from "../app";
import { asMember, settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/workspace-app/AppTools.tsx",
        "components/workspace-app/OutsideHosts.tsx",
        "components/workspace-app/AppsMadeHere.tsx",
        "components/workspace-app/AppState.tsx",
        "components/workspace-app/AppChips.tsx",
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
const madeHere = (app: FakeAppTools | FakeAppTools[], path = `${LIST}?service=app:app-orders`): StoryObj => ({
  ...settingsScreen(path, { state: { appTools: [app].flat() } }),
  tags: ["long-text"],
});

/** The workspace's own apps, under what is connected. */
export const MadeInThisWorkspace = madeHere(fakeAppTools(), LIST);

const TOOLS = [
  fakeAppTool({ offered: true, agents: { count: 3, ids: [ADA_ID, ATLAS_ID] } }),
  fakeAppTool({
    tool: "orders.cancel",
    title: "Cancel an order",
    kind: "internal",
    choice: "app",
    decides: true,
    offered: true,
  }),
  fakeAppTool({ tool: "orders.pay", title: "Send a payment", kind: "external", choice: "ask" }),
];

/** One of them open: which of its tools agents may be given, and whether each asks. */
export const ToolsForAgents = madeHere(fakeAppTools({ tools: TOOLS }));

/** The same for the app's owner, who reads what someone else decides and may only take a tool back. */
export const ToolsForAgentsRead = madeHere(fakeAppTools({ tools: TOOLS, manages: false }));

/** Long titles in the app's own words, and tools that have no title but their name. */
export const ToolsForAgentsLong = madeHere(
  fakeAppTools({
    app: { id: "app-orders", handle: "orders", name: "Orders and invoices of the shops of the whole south region" },
    listed: { owner: { id: "u-maria", name: "Maria Fernanda Albuquerque de Vasconcelos" } },
    tools: [
      fakeAppTool({
        title: "Reconcile every invoice of the previous quarter with the bank's statement and tell the finance team",
        kind: "internal",
        choice: "app",
        decides: true,
        offered: true,
        agents: { count: 41, ids: [ADA_ID] },
      }),
      fakeAppTool({
        tool: "accounting.reconciliation.quarterly_statement_with_bank",
        title: "accounting.reconciliation.quarterly_statement_with_bank",
        kind: "internal",
        offered: true,
      }),
    ],
  }),
);

const callsOutside: StoryObj = {
  ...settingsScreen(`${LIST}?service=app:app-orders`, {
    state: {
      appTools: [fakeAppTools({ tools: TOOLS })],
      appAccesses: [
        fakeAppAccess({
          notifies: [
            { id: "u-joao", name: "João Lima", approvedAt: "2026-12-20T12:00:00.000Z" },
            {
              id: "u-long",
              name: "Maximiliana Fernandes de Albuquerque Cavalcanti",
              approvedAt: "2026-12-20T12:00:00.000Z",
            },
          ],
          hosts: [
            fakeAppHost("api.example.com"),
            fakeAppHost("search.example.com:8443", { postReads: true }),
            fakeAppHost("*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com", {
              postReads: true,
              used: false,
            }),
            fakeAppHost("*"),
          ],
        }),
      ],
    },
  }),
  tags: ["long-text"],
};

/** What it may call outside: a name, one with a port, the longest there is, and any public site. */
export const OutsideAddresses: StoryObj = callsOutside;

/** Asked before one is taken back. */
export const OutsideAddressTakenBack: StoryObj = {
  ...callsOutside,
  play: async ({ canvasElement }) => {
    const [first] = await within(canvasElement).findAllByRole("button", { name: /search\.example\.com/ });
    if (first) await userEvent.click(first);
  },
};

export const NoToolsForAgents = madeHere(fakeAppTools({ tools: [] }));

const made = (id: string, name: string, listed: FakeAppTools["listed"] = {}, tools = 0): FakeAppTools =>
  fakeAppTools({
    app: { id: `app-${id}`, handle: id, name },
    tools: Array.from({ length: tools }, (_, n) => fakeAppTool({ tool: `${id}.${n}`, offered: n === 0 })),
    listed,
  });
const EVERYONE = { everyone: true, roles: 0, people: 0 };

/** What whoever manages the apps reads of each: how it stands, whose it is, who can use it, what agents are offered. */
export const EveryStateOfAnApp = madeHere(
  [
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
  ],
  LIST,
);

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
  LIST,
);

/** One of them, by how it stands. */
export const AnAppPaused = madeHere(
  made("orders", "Orders", { standing: fakePause(["person"]), audience: EVERYONE }, 3),
);
export const AnAppThatNeedsAnUpdate = madeHere(
  made("orders", "Orders", { standing: fakePause(["outdated", "person"]), audience: EVERYONE }, 3),
);
export const AnAppArchived = madeHere(made("orders", "Orders", { standing: ARCHIVED }, 3));

const pressed = (name: string) => async () => {
  const body = within(document.body);
  await userEvent.click(await body.findByRole("button", { name }, { timeout: 5000 }));
  await body.findByRole("dialog");
};
/** Archiving asks first. */
export const ArchivingAnApp: StoryObj = {
  ...madeHere(made("orders", "Orders and invoices of the shops of the whole south region", { audience: EVERYONE })),
  play: pressed("Archive"),
};
