import type { Meta, StoryObj } from "@storybook/react-vite";
import { type FakeAppTools, fakeAppTool, fakeAppTools } from "../../test/fakes/workspace-apps";
import { ADA_ID, ATLAS_ID, ORG_ID } from "../app";
import { asMember, settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: ["components/workspace-app/AppTools.tsx", "components/workspace-app/AppsMadeHere.tsx"],
    },
  },
} satisfies Meta;
export default meta;

/** Settings › Connectors, as the workspace's owner sees it. */
export const Connectors: StoryObj = { ...settingsScreen(`/org/${ORG_ID}/settings/connectors`), tags: ["long-text"] };

/** The same section for a member with no extra permissions. */
export const Member: StoryObj = settingsScreen(`/org/${ORG_ID}/settings/connectors`, { state: asMember });

const madeHere = (app: FakeAppTools, path = `/org/${ORG_ID}/settings/connectors?service=app:app-orders`): StoryObj => ({
  ...settingsScreen(path, { state: { appTools: [app] } }),
  tags: ["long-text"],
});

/** The workspace's own apps, under what is connected. */
export const MadeInThisWorkspace = madeHere(fakeAppTools(), `/org/${ORG_ID}/settings/connectors`);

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
    ownerName: "Maria Fernanda Albuquerque de Vasconcelos",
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

export const NoToolsForAgents = madeHere(fakeAppTools({ tools: [] }));
