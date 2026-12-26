import type { WorkspaceAppReachPiece, WorkspaceAppReachRequest } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { notification } from "../../test/fakes/notifications";
import { fakeAgentPiece } from "../../test/fakes/workspace-app-agents";
import { fakeAppComputer, fakeBrowserPiece } from "../../test/fakes/workspace-app-browsers";
import { fakePersonPiece } from "../../test/fakes/workspace-app-hand-offs";
import { fakeListenerPiece } from "../../test/fakes/workspace-app-listeners";
import { fakePlacePiece } from "../../test/fakes/workspace-app-places";
import { fakeWebhookPiece } from "../../test/fakes/workspace-app-webhooks";
import {
  type FakeAppAccess,
  fakeAccountPiece,
  fakeAppAccess,
  fakeReachRequest,
  fakeToolPiece,
  fakeWorkspaceApp,
} from "../../test/fakes/workspace-apps";
import { ADA_ID, ENG_ID, NOW, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/App requests",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/notifications",
      files: [
        "components/workspace-app/ReachRequest.tsx",
        "components/workspace-app/AgentPick.tsx",
        "components/workspace-app/BrowserPick.tsx",
        "components/workspace-app/PersonPick.tsx",
        "components/workspace-app/PlacePick.tsx",
        "components/workspace-app/ShareApp.tsx",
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
const press = async (selector: string, nth?: number) => userEvent.click(await found(selector, nth));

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

const LONG = "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen und vierteljährliche Lagerabstimmung";

/** What Orders asks, opened in the inbox. */
const inbox = (
  asks: Partial<WorkspaceAppReachRequest>,
  play: () => Promise<void>,
  access: Partial<FakeAppAccess> = {},
  more: Partial<FakeState> | ((s: FakeState) => FakeState) = {},
) =>
  screen(`/org/${ORG_ID}/notifications?item=0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001`, {
    state: (s: FakeState): FakeState => ({
      ...(typeof more === "function" ? more(s) : { ...s, ...more }),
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
    }),
    play,
  });

/** Whether it may ask people to let it read in their name, which each of them decides for themselves. */
export const ReadsInNames: StoryObj = inbox(
  { pieces: [{ id: "view", kind: "view", label: LONG }] },
  shows(".wa-reach__piece"),
);

/** One thing: no box, one button. */
export const OneThing: StoryObj = inbox({}, shows(".wa-reach__piece"));

const A_FEW = {
  pieces: [EVERYONE, JOAO, LIST, PAY],
  skills: [SKILL],
  askedBy: { userId: "u-joao", agentId: ADA_ID },
  why: "The shop takes orders in three places.",
};

/** A few things, each with its box, and how each tool asks. */
export const AFew: StoryObj = inbox(A_FEW, shows(".wa-reach__skills"));

/** The same where the workspace's agents never ask: a tool set to ask every time asks nobody. */
export const NeverAsking: StoryObj = inbox(A_FEW, shows(".wa-reach__skills"), {}, { approvalsLevel: "never" });

/** What agents are told with its tools, read before anything is approved. */
export const ItsSkill: StoryObj = inbox(A_FEW, async () => {
  await press(".wa-reach__skills button");
  await found('[role="dialog"] .ac-md, [role="dialog"] p');
});

/** What reaches anywhere starts unticked, and says so. */
export const ReachesAnywhere: StoryObj = inbox(
  { pieces: [EVERYONE, PAY, ANYWHERE] },
  shows(".wa-reach__piece[data-off]"),
);

const API: WorkspaceAppReachPiece = { id: "host:api.example.com", kind: "host", host: "api.example.com" };
const SEARCH: WorkspaceAppReachPiece = {
  id: "host:search.example.com:8443",
  kind: "host",
  host: "search.example.com:8443",
  postReads: true,
};
const FAR = "*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com";
const WEB: WorkspaceAppReachPiece = { id: "web", kind: "web", anywhere: true };

/** One host its new Version calls. */
export const OneOutsideAddress: StoryObj = inbox({ pieces: [API] }, shows(".wa-reach__piece"));

/** The hosts it calls, one whose POST only reads, and any public site, which warns and starts unticked. */
export const OutsideAddresses: StoryObj = inbox(
  { pieces: [API, SEARCH, { id: `host:${FAR}`, kind: "host", host: FAR }, WEB] },
  shows(".wa-reach__piece[data-off]"),
);

const SHOP = fakeAccountPiece("shop");
const TAXES = fakeAccountPiece("taxes", {
  hosts: ["services.taxes.example.com"],
  readable: [],
  fields: [{ name: "company", label: "The company's certificate", kind: "certificate", readable: false }],
});
/** The accounts its new Version uses: which part of each the app's code reads, and when each is connected. */
export const ItsAccounts: StoryObj = inbox(
  { pieces: [SHOP, fakeAccountPiece("bank", { hosts: ["bank.example.com", FAR], readable: [] }), TAXES, API] },
  shows('.wa-reach__piece [role="combobox"]'),
);

/** One its code signs in to by itself: it says first that the code can read the sign-in, with no fields to name. */
export const HeldAccount: StoryObj = inbox(
  { pieces: [fakeAccountPiece("phone", { hosts: ["phones.example.com"], readable: [], fields: [], held: true }), API] },
  shows(".wa-reach__piece"),
);

/** Addresses outside services may call it at: one checked, one a `GET` runs its code by, and one nobody checks. */
export const WhatKeepsRunning: StoryObj = inbox(
  {
    pieces: [
      fakeListenerPiece("prices"),
      fakeListenerPiece("receive_messages_of_every_shop_of_the_whole_south_region_v2", {
        hosts: ["*", "*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com"],
      }),
    ],
  },
  shows(".wa-reach__piece"),
);
export const ItsWebhooks: StoryObj = inbox(
  {
    pieces: [
      fakeWebhookPiece("orders"),
      fakeWebhookPiece("whatsapp", { methods: ["GET", "POST"], respond: ["GET"] }),
      fakeWebhookPiece("payments_and_refunds_of_every_shop_of_the_whole_south_region_v2", {
        methods: ["DELETE", "PATCH", "POST", "PUT"],
        check: { kind: "none", header: null, account: null, field: null, made: null },
      }),
    ],
  },
  shows(".wa-reach__piece"),
);

const ROOM = fakePlacePiece("room", { history: true });
/** A channel, a folder and the wiki: the first two are given nothing until whoever decides picks which. */
export const ItsPlaces: StoryObj = inbox(
  {
    pieces: [
      ROOM,
      fakePlacePiece("notes", { is: "folder", label: "Delivery notes" }),
      fakePlacePiece("rules", { is: "wiki", label: "The shop's rules" }),
    ],
  },
  shows('.wa-reach__picks [role="combobox"]'),
);

const WORK = { pieces: [fakeAgentPiece("reader"), fakeAgentPiece("writer", { label: LONG })] };
/** Agents to give work to: nothing is given until whoever decides picks which. */
export const ItsAgents: StoryObj = inbox(WORK, shows('.wa-reach__picks [role="combobox"]'));
/** One is picked, and what it may do is chosen beside it. */
export const AnAgentPicked: StoryObj = inbox(WORK, async () => {
  await press('.wa-reach__picks [role="combobox"]');
  await press('[role="option"]');
  await press('.wa-reach__picks [role="combobox"]', 1);
  await press('[role="option"]', -1);
});

const DRIVES = {
  pieces: [
    fakeBrowserPiece("portal"),
    fakeBrowserPiece("bank", { label: LONG, sites: ["bank.example.com", FAR, "*.statements.example.org"] }),
  ],
};
const COMPUTERS: Partial<FakeState> = {
  appComputers: {
    computers: [
      fakeAppComputer("Office Mac", { whyNoCertificate: "no_certificates" }),
      fakeAppComputer("The old laptop in the stock room of the shop of Porto Alegre", { online: false }),
      fakeAppComputer("Studio", { why: "switched_off" }),
      fakeAppComputer("Mini", { why: "old_runner" }),
      fakeAppComputer("Workspace computer"),
    ],
  },
};
/** Browsers on a connected computer: nothing is given until whoever decides picks which one. */
export const ItsBrowsers: StoryObj = inbox(DRIVES, shows('.wa-reach__picks [role="combobox"]'), {}, COMPUTERS);
/** One that shows certificates says whose, and where their keys are meanwhile. */
export const ItShowsACertificate: StoryObj = inbox(
  {
    pieces: [
      fakeBrowserPiece("portal", { certificates: ["portal"] }),
      fakeBrowserPiece("bank", {
        label: LONG,
        sites: [FAR],
        certificates: ["portalDeNotasFiscaisDaPrefeitura", "bank"],
      }),
    ],
  },
  shows('.wa-reach__picks [role="combobox"]'),
  {},
  COMPUTERS,
);
/** Few computers may have its key: the others say why. */
export const PickingAComputerForACertificate: StoryObj = inbox(
  { pieces: [fakeBrowserPiece("portal", { certificates: ["portal"] })] },
  async () => {
    await press('.wa-reach__picks [role="combobox"]');
    await found('[role="option"]');
  },
  {},
  COMPUTERS,
);
/** The computers to pick from: one that opens none for apps says why. */
export const PickingAComputer: StoryObj = inbox(
  DRIVES,
  async () => {
    await press('.wa-reach__picks [role="combobox"]');
    await found('[role="option"]');
  },
  {},
  COMPUTERS,
);
/** One that goes on where the first browser runs, whose owner lets no app any more, and a workspace with no computer. */
export const ComputerThatLetsNone: StoryObj = inbox(
  { pieces: [fakeBrowserPiece("portal", { adds: ["forms.example.com"], now: "computer-studio" })] },
  shows(".wa-reach__note"),
  {},
  COMPUTERS,
);
export const NoComputer: StoryObj = inbox(DRIVES, shows('.wa-reach__picks [role="combobox"]'));

/** Somebody to come to a page of its browser: nobody is asked until whoever decides picks who. */
const ASKS_PEOPLE = { pieces: [fakePersonPiece("helper"), fakePersonPiece("signer", { label: LONG })] };
export const ItsPeople: StoryObj = inbox(ASKS_PEOPLE, shows('.wa-reach__picks [role="combobox"]'));
export const APersonPicked: StoryObj = inbox(ASKS_PEOPLE, async () => {
  await press('.wa-reach__picks [role="combobox"]');
  await press('[role="option"]');
});

/** Channels to post in: only that, with reading it, and one it reads already. */
export const ItsPosts: StoryObj = inbox(
  {
    pieces: [
      fakePlacePiece("results", { posts: true, reads: false, label: "Where the results go" }),
      fakePlacePiece("room", { posts: true, history: true }),
      fakePlacePiece("returns", { posts: true, adds: ["post"], label: LONG }),
    ],
  },
  shows('.wa-reach__picks [role="combobox"]'),
);

const makes = (what: "files" | "pages" | "tasks", label: string) =>
  ({ id: `makes:${what}`, kind: "makes", what, label }) as const;
/** What it would make in the workspace, each to say yes or no to by itself. */
export const ItsMakes: StoryObj = inbox(
  { pieces: [makes("files", "The report of each month"), makes("pages", LONG), makes("tasks", "An invoice to check")] },
  shows(".wa-reach__piece"),
);

/** With #eng private. */
const privately = (s: FakeState): FakeState => ({
  ...s,
  channels: s.channels.map((one) => (one.id === ENG_ID ? { ...one, visibility: "private" as const } : one)),
});
/** A private channel picked for it: who may come to see it is said before it is given. */
export const APrivateChannel: StoryObj = inbox(
  { pieces: [ROOM] },
  async () => {
    await press('.wa-reach__picks [role="combobox"]');
    await press('[role="option"]:has(path)');
    await found(".wa-reach__picks + .wa-reach__note");
  },
  {},
  privately,
);

/** Opening an app that reads private channels to more people: a yes of its own, and nobody's who isn't in them. */
export const OpensPrivateChannels: StoryObj = inbox(
  {
    pieces: [
      {
        ...EVERYONE,
        privately: { places: ["eng", "returns-and-refunds-of-the-whole-south-region"], more: 41, member: true },
      },
      { ...JOAO, privately: { places: [null], more: 1, member: false } },
      LIST,
    ],
  },
  shows(".wa-reach__piece"),
);

/** Someone it isn't open to, whom it wants to notify all the same. */
export const NotifySomeoneElse: StoryObj = inbox(
  { pieces: [EVERYONE, { id: "notify:u-joao", kind: "notify", person: "u-joao" }] },
  shows(".wa-reach__piece"),
);

const many = Array.from({ length: 9 }, (_, i) =>
  fakeToolPiece(`orders.report_${i}`, { title: `Report ${i + 1}`, description: "Adds up a month." }),
);

/** Past six things they stand in groups, and "Tick all" left out what reaches anywhere. */
export const ManyInGroups: StoryObj = inbox({ pieces: [API, WEB, EVERYONE, JOAO, ...many, ANYWHERE] }, async () => {
  await press(".wa-reach .ac-grouphead button", -1);
  await press(".wa-reach .ac-grouphead button", -1);
});

/** The longest names, a name with no space in it and a tool with no title but its name. */
export const LongNames: StoryObj = inbox(
  {
    app: { id: "app-orders", handle: "orders", name: LONG },
    version: 1284,
    why: `${LONG}. ${"Everyone at the counter types the same order twice. ".repeat(8)}`,
    pieces: [
      EVERYONE,
      fakeAccountPiece("accounts_payable.reconciliation_with_the_bank_of_the_south_region", {
        hosts: [FAR, "sign-in.example.com:8443"],
        readable: ["identifier_of_the_customer_at_the_accounting_portal_of_the_region", "user"],
        fields: [
          {
            name: "identifier_of_the_customer_at_the_accounting_portal_of_the_region",
            label: null,
            kind: "plain",
            readable: true,
          },
          { name: "user", label: "User", kind: "plain", readable: true },
        ],
      }),
      fakeToolPiece("accounts_payable.invoices.reconcile_with_supplier_statement", {
        title: "accounts_payable.invoices.reconcile_with_supplier_statement",
        description:
          "Compares every open invoice with the statement the supplier sent, line by line, and lists each one.",
        does: "internal",
        choice: "app",
        decides: true,
      }),
      { ...ANYWHERE, title: LONG },
      fakePlacePiece("quarterly_reconciliation_with_the_bank_of_the_south_region", { label: LONG, history: true }),
    ],
    skills: [{ ...SKILL, name: "reconcile-accounts-payable-with-the-supplier-statement" }, SKILL],
  },
  shows(".wa-reach__piece[data-off]"),
);

/** Something was left out. */
export const PartlyApproved: StoryObj = inbox({ pieces: [EVERYONE, LIST, ANYWHERE] }, async () => {
  await press(".ac-approval button.ac-btn--primary");
  await press("details > summary");
  await found(".wa-reach__was");
});

/** Nothing of it was approved. */
export const Declined: StoryObj = inbox({ pieces: [EVERYONE, LIST] }, async () => {
  await press(".ac-approval__actions button", -1);
  await press("details > summary");
  await found(".wa-reach__was");
});

/** A later Version asks for something else: this one says so and leads to it. */
export const OutOfDate: StoryObj = inbox({}, shows(".ac-approval--done"), {
  request: fakeReachRequest({ id: "ask-2", version: 7, pieces: [EVERYONE, LIST] }),
  was: [fakeReachRequest({ status: "superseded", next: { id: "ask-2", version: 7 } })],
});

/** It asks for the Version it names, and a newer one was built since. */
/** A later Version is live: what is asked is told by that one. */
export const OpensALaterOne: StoryObj = inbox({ ...A_FEW, version: 7, newer: 9, opens: 8 }, shows(".wa-reach__skills"));
export const NewerVersion: StoryObj = inbox({ ...A_FEW, version: 7, newer: 9 }, shows(".wa-reach__skills"));

/** The app opened by who manages it, with `access`. */
const managed = (access: Partial<FakeAppAccess>, play: () => Promise<void>) => {
  const reads = fakeAppAccess(access);
  return screen(`/org/${ORG_ID}/apps/orders`, {
    state: {
      openedApps: [
        fakeWorkspaceApp({
          app: reads.app,
          manages: true,
          asks: reads.request !== null,
          page: null,
          without: "no_page",
        }),
      ],
      appAccesses: [reads],
    },
    play,
  });
};
const NOT_MINE = { decides: false, decider: { id: "u-joao", name: "João Lima" } };

/** Its owner doesn't decide: the request, opened over the app, goes to the one person who does. */
export const AskingTheOneWhoDecides: StoryObj = managed(
  { ...NOT_MINE, request: fakeReachRequest({ ...NOT_MINE, pieces: [EVERYONE, LIST] }) },
  async () => {
    await press(".app-page__strip button");
    await found('[role="dialog"] .wa-reach');
  },
);

/** Who may use the app, for whoever approves by themselves. */
export const Share: StoryObj = managed({ tools: { count: 3, offered: 0 } }, async () => {
  await press(".app-page__strip button");
  await found('[role="dialog"] [role="switch"]');
});

/** The same for its owner, who asks and says why, with someone asked for already. */
export const ShareByAsking: StoryObj = managed(
  {
    ...NOT_MINE,
    app: { id: "app-orders", handle: "orders", name: LONG, draft: false },
    audience: [{ who: { type: "everyone" }, level: "use", approvedAt: NOW.toISOString() }],
    request: fakeReachRequest({ ...NOT_MINE, sent: true, pieces: [JOAO] }),
  },
  async () => {
    await press(".app-page__acts button");
    await found('[role="dialog"] textarea');
  },
);
