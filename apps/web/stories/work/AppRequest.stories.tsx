import type { WorkspaceAppReachPiece, WorkspaceAppReachRequest } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import {
  type FakeAppAccess,
  fakeAppAccess,
  fakeReachRequest,
  fakeToolPiece,
  fakeWorkspaceApp,
} from "../../test/fakes/workspace-apps";
import { ADA_ID, NOW, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/App requests",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/notifications",
      files: ["components/workspace-app/ReachRequest.tsx", "components/workspace-app/ShareApp.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const body = () => within(document.body);
const says = (words: string | RegExp) => async () => {
  await body().findByText(words, {}, { timeout: 5000 });
};
const press = async (name: string | RegExp) =>
  userEvent.click(await body().findByRole("button", { name }, { timeout: 5000 }));

const EVERYONE: WorkspaceAppReachPiece = {
  id: "audience:everyone",
  kind: "audience",
  who: { type: "everyone" },
  level: "use",
};
const JOAO: WorkspaceAppReachPiece = {
  id: "audience:person:u-joao",
  kind: "audience",
  who: { type: "person", id: "u-joao" },
  level: "edit",
};
const LIST = fakeToolPiece("orders.list");
const PAY = fakeToolPiece("orders.pay", {
  title: "Send a payment",
  description: "Pays a supplier's invoice.",
  does: "external",
  choice: "ask",
});
const ANYWHERE = fakeToolPiece("orders.fetch", {
  title: "Read a site",
  description: "Reads the page at an address.",
  does: "external",
  choice: "ask",
  anywhere: true,
});
const SKILL = { name: "orders-by-phone", description: "How to take an order that comes by phone." };

/** What Orders asks, opened in the inbox. */
const inbox = (
  asks: Partial<WorkspaceAppReachRequest>,
  play: () => Promise<void>,
  access: Partial<FakeAppAccess> = {},
) =>
  screen(`/org/${ORG_ID}/notifications?item=0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001`, {
    state: {
      notifications: [
        notification({
          id: "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001",
          kind: "workspace_app_request",
          waiting: true,
          actors: [],
          source: { requestId: "ask-1", label: asks.app?.name ?? "Orders" },
          latest: { title: asks.app?.name ?? "Orders", text: asks.why ?? "" },
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        }),
      ],
      appAccesses: [fakeAppAccess({ request: fakeReachRequest(asks), ...access })],
    },
    play,
  });

/** One thing: no box, one button. */
export const OneThing: StoryObj = inbox({}, says("Everyone in the workspace can use it"));

/** A few things, each with its box, and how each tool asks. */
export const AFew: StoryObj = inbox(
  {
    pieces: [EVERYONE, JOAO, LIST, PAY],
    skills: [SKILL],
    askedBy: { userId: "u-joao", agentId: ADA_ID },
    why: "The shop takes orders in three places.",
  },
  says("orders-by-phone"),
);

/** What reaches anywhere starts unticked, and says so. */
export const ReachesAnywhere: StoryObj = inbox({ pieces: [EVERYONE, PAY, ANYWHERE] }, says("Reaches anywhere"));

const many = Array.from({ length: 9 }, (_, i) =>
  fakeToolPiece(`orders.report_${i}`, { title: `Report ${i + 1}`, description: "Adds up a month." }),
);

/** Past six things they stand in groups, and "Tick all" left out what reaches anywhere. */
export const ManyInGroups: StoryObj = inbox({ pieces: [EVERYONE, JOAO, ...many, ANYWHERE] }, async () => {
  await press("Untick all");
  await press("Tick all");
  await says("11 of 12 ticked")();
});

const LONG = "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen und vierteljährliche Lagerabstimmung";

/** The longest names, a name with no space in it and a tool with no title but its name. */
export const LongNames: StoryObj = inbox(
  {
    app: { id: "app-orders", handle: "orders", name: LONG },
    version: 1284,
    why: `${LONG}. ${"Everyone at the counter types the same order twice. ".repeat(8)}`,
    pieces: [
      EVERYONE,
      fakeToolPiece("accounts_payable.invoices.reconcile_with_supplier_statement", {
        title: "accounts_payable.invoices.reconcile_with_supplier_statement",
        description:
          "Compares every open invoice with the statement the supplier sent, line by line, and lists each one.",
        does: "internal",
        choice: "app",
        decides: true,
      }),
      { ...ANYWHERE, title: LONG },
    ],
    skills: [{ ...SKILL, name: "reconcile-accounts-payable-with-the-supplier-statement" }, SKILL],
  },
  says("Reaches anywhere"),
);

/** Something was left out. */
export const PartlyApproved: StoryObj = inbox({ pieces: [EVERYONE, LIST, ANYWHERE] }, async () => {
  await press("Approve 2");
  await press("What it asked for");
  await says("2 of 3 approved")();
});

/** A later Version asks for something else: this one says so and leads to it. */
export const OutOfDate: StoryObj = inbox({}, says(/Version 7 asks for something else/), {
  request: fakeReachRequest({ id: "ask-2", version: 7, pieces: [EVERYONE, LIST] }),
  was: [fakeReachRequest({ status: "superseded", next: { id: "ask-2", version: 7 } })],
});

/** The app opened by who manages it, with `access`. */
const managed = (access: Partial<FakeAppAccess>, more: Partial<FakeState>, play: () => Promise<void>) =>
  screen(`/org/${ORG_ID}/apps/orders`, {
    state: {
      openedApps: [fakeWorkspaceApp({ manages: true, page: null, without: "no_page" })],
      appAccesses: [fakeAppAccess(access)],
      ...more,
    },
    play,
  });
const NOT_MINE = { decides: false, decider: { id: "u-joao", name: "João Lima" } };

/** Its owner doesn't decide: the request, opened over the app, goes to the one person who does. */
export const AskingTheOneWhoDecides: StoryObj = managed(
  { ...NOT_MINE, request: fakeReachRequest({ ...NOT_MINE, pieces: [EVERYONE, LIST] }) },
  {},
  async () => {
    await press("See the request");
    await body().findByRole("button", { name: "Ask João Lima" });
  },
);

/** Who may use the app, for whoever approves by themselves. */
export const Share: StoryObj = managed({ tools: { count: 3, offered: 0 } }, {}, async () => {
  await press("Share");
  await says(/Offer its 3 tools to agents/)();
});

/** The same for its owner, who asks and says why, with someone asked for already. */
export const ShareByAsking: StoryObj = managed(
  {
    ...NOT_MINE,
    app: { id: "app-orders", handle: "orders", name: LONG, draft: false },
    audience: [{ who: { type: "everyone" }, level: "use", approvedAt: NOW.toISOString() }],
    request: fakeReachRequest({ ...NOT_MINE, sent: true, pieces: [JOAO] }),
  },
  {},
  async () => {
    await press("Share");
    await says("Waiting for approval")();
  },
);
