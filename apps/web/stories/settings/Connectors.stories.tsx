import type { Meta, StoryObj } from "@storybook/react-vite";
import { ARCHIVED, type FakeAppTools, fakeAppTool, fakeAppTools, fakePause } from "../../test/fakes/workspace-apps";
import { ORG_ID } from "../app";
import { asMember, settingsScreen } from "./page";

const meta = {
  title: "Web/Settings/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: ["components/workspace-app/AppsMadeHere.tsx", "components/workspace-app/AppChips.tsx"],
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
