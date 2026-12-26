import type { ManagedWorkspaceApp, WorkspaceAppAccess, WorkspaceAppDownload } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import { ADMIN_ROLE_ID, type FakeState } from "../../test/fake-api";
import { fakeGivenAgent } from "../../test/fakes/workspace-app-agents";
import { fakeAppComputer, fakeGivenBrowser } from "../../test/fakes/workspace-app-browsers";
import { fakeAskedPerson } from "../../test/fakes/workspace-app-hand-offs";
import { fakeMakes, fakeReadPlace } from "../../test/fakes/workspace-app-places";
import { fakeSchedule } from "../../test/fakes/workspace-app-schedules";
import { fakeAppVersions } from "../../test/fakes/workspace-app-versions";
import { fakeWebhook, fakeWebhooks } from "../../test/fakes/workspace-app-webhooks";
import {
  ARCHIVED,
  type FakeAppAccess,
  type FakeAppTools,
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppHost,
  fakeAppTool,
  fakeAppTools,
  fakeComputing,
  fakeDeletedFile,
  fakePause,
  fakeReachRequest,
  fakeToolPiece,
} from "../../test/fakes/workspace-apps";
import { ADA_ID, ATLAS_ID, NOW, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/App manage page",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/app-manage/$app",
      files: [
        "components/workspace-app/manage/AppManagePage.tsx",
        "components/workspace-app/manage/ReachTab.tsx",
        "components/workspace-app/manage/AppAgents.tsx",
        "components/workspace-app/manage/AppBrowsers.tsx",
        "components/workspace-app/manage/WhoCanUse.tsx",
        "components/workspace-app/manage/NotifiedBeyond.tsx",
        "components/workspace-app/manage/DataTab.tsx",
        "components/workspace-app/manage/FilesKept.tsx",
        "components/workspace-app/manage/DeletedFiles.tsx",
        "components/workspace-app/manage/UsageTab.tsx",
        "components/workspace-app/manage/TakeBack.tsx",
        "components/workspace-app/OutsideHosts.tsx",
        "components/workspace-app/ReadPlaces.tsx",
        "components/workspace-app/webhooks/AppWebhooks.tsx",
        "components/workspace-app/listeners/AppListeners.tsx",
        "components/workspace-app/schedules/AppSchedules.tsx",
        "components/workspace-app/AppTools.tsx",
        "components/workspace-app/AppState.tsx",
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
/** Presses what matches, and waits for the dialog it opens. */
const asks = (selector: string, nth?: number) => async () => {
  await userEvent.click(await found(selector, nth));
  await found('[role="dialog"]');
};

/** Brings what matches to the top of the window, for a picture shows no more than that. */
const scrolls = (selector: string) => async () => {
  (await found(selector)).scrollIntoView();
};

const LONG = "Orders and invoices of the shops of the whole south region";
const ORDERS = { id: "app-orders", handle: "orders", name: "Orders" };
const PEOPLE = [
  "Ana Souza",
  "Maria Fernanda Albuquerque de Vasconcelos e Silva",
  "Li",
  "Bruno Costa",
  "Юлия Соколова",
  "bartholomew.featherstonehaugh-cholmondeley@example.com",
  "Carla Dias",
];
const withPeople = (s: FakeState): FakeState => {
  const [first] = s.members;
  if (!first) return s;
  const more = PEOPLE.map((name, n) => ({
    ...first,
    userId: `u-${n}`,
    name,
    handle: `p${n}`,
    role: "member" as const,
  }));
  return { ...s, members: [...s.members, ...more] };
};
type Who = WorkspaceAppAccess["audience"][number];
interface Managed {
  app?: Partial<FakeAppTools>;
  access?: Partial<FakeAppAccess>;
  tab?: string;
  more?: Partial<FakeState>;
  play?: () => Promise<void>;
}
/** How the list of the apps counts those an app is open to, and its tools. */
const counted = ({ audience = [], tools }: Partial<FakeAppAccess> = {}): Partial<ManagedWorkspaceApp> => ({
  audience: {
    everyone: audience.some(({ who }) => who.type === "everyone"),
    roles: audience.filter(({ who }) => who.type === "role").length,
    people: audience.filter(({ who }) => who.type === "person").length,
  },
  ...(tools && { tools: tools.count, offered: tools.offered }),
});
const at = ({ app, access, tab, more, play = shows('[role="tabpanel"] .ac-setrow, .ac-empty') }: Managed): StoryObj =>
  screen(`/org/${ORG_ID}/app-manage/orders${tab ? `?tab=${tab}` : ""}`, {
    state: (s: FakeState): FakeState => ({
      ...withPeople(s),
      appTools: [fakeAppTools({ app: ORDERS, ...app, listed: { ...counted(access), ...app?.listed } })],
      appAccesses: [fakeAppAccess({ app: { ...ORDERS, draft: false }, ...access })],
      appVersions: [fakeAppVersions()],
      ...more,
    }),
    play,
  });

const approvedAt = "2026-12-01T00:00:00.000Z";
const everyone: Who = { who: { type: "everyone" }, level: "use", approvedAt };
const role: Who = { who: { type: "role", id: ADMIN_ROLE_ID }, level: "edit", approvedAt };
const person = (id: string, level: Who["level"] = "use"): Who => ({ who: { type: "person", id }, level, approvedAt });

const six: Partial<FakeAppAccess> = {
  audience: [everyone, role, person("u-joao", "edit")],
  hosts: [fakeAppHost("api.example.com"), fakeAppHost("search.example.com:8443", { postReads: true })],
  tools: { count: 1, offered: 1 },
};
/** What it reaches, in six pieces. */
export const SixPieces = at({ access: six });

const twenty: Partial<FakeAppAccess> = {
  audience: [everyone, role, person("u-joao", "edit"), ...PEOPLE.map((_, n) => person(`u-${n}`))],
  hosts: [
    fakeAppHost("api.example.com"),
    fakeAppHost("search.example.com:8443", { postReads: true }),
    ...["maps", "mail", "rates", "stock"].map((name) => fakeAppHost(`${name}.example.com`)),
    fakeAppHost("old.example.com", { used: false }),
  ],
  tools: { count: 3, offered: 3 },
};
/** The same in twenty. */
export const TwentyPieces = at({ access: twenty });

const channel = "returns-and-refunds-of-every-shop-of-the-whole-south-region-2026";
const stopped = { private: true, stopped: "private" } as const;
const FAR_PLACES: Partial<FakeAppAccess> = {
  places: [
    fakeReadPlace("mine", {
      ...stopped,
      place: { id: "ch-far", name: channel },
      again: true,
      reads: Array(14).fill(0),
    }),
    fakeReadPlace("theirs", { ...stopped, place: null, member: false, history: true }),
    fakeReadPlace("gone", { place: null, stopped: "gone", used: false }),
    ...Array.from({ length: 30 }, (_, n) =>
      fakeReadPlace(`region_${n + 1}`, {
        place: { id: `ch-${n}`, name: `region-${n + 1}` },
        ...{ posts: n % 2 === 0, hears: true },
        reads: Array.from({ length: 14 }, (_, day) => (day * 3571 * (n + 1)) % 50_000),
      }),
    ),
  ],
  placesMissing: [
    { need: "returns", is: "channel", label: `${LONG}, ${"quarterly".repeat(6)}`, asked: false },
    { need: "rules", is: "wiki", label: "The shop's rules", asked: true },
  ],
  otherReads: Array.from({ length: 14 }, (_, day) => day * 3571),
};
/** The longest names there are, one address taken back and one asked for again, dozens behind "See all", and a request. */
export const WorstCase = at({
  app: {
    app: { ...ORDERS, name: LONG },
    listed: {
      owner: { id: "u-1", name: PEOPLE[1] ?? "" },
      standing: fakePause(["computing", "killed", "person"]),
    },
  },
  access: {
    ...twenty,
    app: { ...ORDERS, name: LONG, draft: false },
    audience: [
      ...(twenty.audience ?? []).filter(({ who }) => who.type !== "everyone"),
      ...Array.from({ length: 34 }, (_, n) => person(`gone-${n}`, n % 2 ? "edit" : "use")),
    ],
    hosts: [
      fakeAppHost("*"),
      fakeAppHost("*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com", {
        postReads: true,
        used: false,
      }),
      ...Array.from({ length: 30 }, (_, n) => fakeAppHost(`region-${n + 1}.example.com`)),
    ],
    hostsMissing: [
      { host: "receipts-and-invoices-of-every-supplier.accounting.example.com", postReads: false, asked: false },
      { host: "maps.example.com", postReads: false, asked: true },
    ],
    ...fakeWebhooks(
      fakeWebhook("payments_and_refunds_of_every_shop_of_the_whole_south_region_v2", {
        pausedAt: approvedAt,
        halted: { count: 1000, groups: [] },
      }),
      fakeWebhook("taken_back", { approvedAt: null, halted: { count: 1, groups: [] } }),
      ...Array.from({ length: 18 }, (_, n) => fakeWebhook(`region_${n + 1}`)),
    ),
    listeners: [
      {
        ...{ listener: "receive_messages_of_every_shop_of_the_whole_south_region_v2", approvedAt },
        ...{ used: true, keys: 50 },
      },
      { listener: "prices", approvedAt, used: false, keys: 0 },
    ],
    listenersMissing: [
      { listener: "follow_the_statement_of_the_bank_of_the_whole_south_region", asked: false },
      { listener: "stock", asked: true },
    ],
    timed: [
      fakeSchedule("reconcile_invoices_of_every_shop_of_the_whole_south_region_v2", {
        pausedAt: approvedAt,
        missed: 1200,
        timing: { cron: "7,11,29 6-21/5 1,15 1-6 1-5", timezone: "America/Argentina/ComodRivadavia" },
        last: { slot: approvedAt, outcome: "failed" },
      }),
      ...Array.from({ length: 49 }, (_, n) => fakeSchedule(`shelves_${n + 1}`, { timing: { every: 900_000 } })),
    ],
    notifies: PEOPLE.map((name, n) => ({ id: `told-${n}`, name, approvedAt })),
    ...FAR_PLACES,
    tools: { count: 128, offered: 41 },
    request: fakeReachRequest({
      app: { ...ORDERS, name: LONG },
      pieces: [{ id: "host:maps.example.com", kind: "host", host: "maps.example.com" }, fakeToolPiece("orders.list")],
    }),
  },
});

/** One that reaches nothing, and is its owner's alone. */
export const NothingYet = at({ app: { listed: { draft: true, version: null, hasPage: false } } });

/** Asked before a person, and before an address, is taken back. */
export const TakingAccessBack = at({ access: six, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });
export const TakingAnAddressBack = at({
  access: {
    hosts: [
      fakeAppHost("*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com", {
        postReads: true,
      }),
    ],
  },
  play: asks('[role="tabpanel"] .ac-setrow .ac-btn'),
});

/** People it may notify who can't open it, and what is asked before one is taken back. */
const told: Partial<FakeAppAccess> = {
  ...six,
  audience: [role, person("u-joao", "edit")],
  notifies: [0, 1].map((n) => ({ id: `u-${n}`, name: PEOPLE[n] ?? "", approvedAt })),
};
export const NotifiesOthers = at({ access: told });
/**
 * Every kind of piece at once: its accounts, its outside hosts, its webhooks, what keeps running, its schedules, whom it is
 * open to, whom it notifies and its tools.
 */
export const EveryKind = at({
  access: {
    ...told,
    ...fakeWebhooks(
      fakeWebhook("orders"),
      fakeWebhook("shop", { pausedAt: approvedAt, halted: { count: 5, groups: [] } }),
    ),
    listeners: [
      { listener: "whatsapp", approvedAt, used: true, keys: 3 },
      { listener: "prices", approvedAt, used: true, keys: 0 },
    ],
    timed: [
      fakeSchedule("morning"),
      fakeSchedule("shelves", { timing: { every: 900_000 }, offAt: approvedAt, nextAt: null }),
    ],
    ...fakeAccounts(
      fakeAppAccount("bank"),
      fakeAppAccount("shop", {
        state: "connected",
        connectedAs: "Ana's shop",
        connectedBy: { id: "u-0", name: PEOPLE[0] ?? "" },
        connectedAt: approvedAt,
        mayDisconnect: true,
      }),
    ),
  },
  play: shows('[role="tabpanel"] .ac-setrow button:not([aria-haspopup])'),
});
/** Asked before what keeps running is stopped for good. */
export const TakingAListenerBack = at({
  access: { listeners: [{ listener: "whatsapp", approvedAt, used: true, keys: 3 }] },
  play: asks('[role="tabpanel"] .ac-setrow .ac-btn'),
});
export const TakingANotifiedBack = at({
  access: { ...told, app: { ...ORDERS, name: LONG, draft: false } },
  play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1),
});

/** The places of the workspace it reads, how often, and what is asked before one is taken back or read again. */
const reads: Partial<FakeAppAccess> = {
  places: [
    fakeReadPlace("room", { history: true, hears: true }),
    fakeReadPlace("notes", { is: "folder", label: "Delivery notes", place: null, everywhere: true }),
    fakeReadPlace("rules", { is: "wiki", label: "The shop's rules", place: null, reads: Array(14).fill(0) }),
    fakeReadPlace("eng", { ...stopped, place: { id: "ch-eng", name: "eng" }, again: true }),
  ],
};
export const ReadsPlaces = at({ access: reads, play: shows(".ac-usage-days") });
export const TakingAPlaceBack = at({ access: reads, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });
export const ReadingAPlaceAgain = at({ access: reads, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -2) });

/** The agents it may give work to: one that waits for its manager, one at work, a private one, and what nobody chose. */
const LONG_WORK = `Reading each order of ${LONG} and saying what is missing from it`;
const working: Partial<FakeAppAccess> = {
  agents: [
    fakeGivenAgent("reader", { agent: { id: ADA_ID, name: "Ada", manages: true } }),
    fakeGivenAgent("writer", {
      agent: { id: ATLAS_ID, name: "Atlas", manages: false },
      ...{ isOn: true, share: 25, level: "act", approved: "act", label: LONG_WORK },
    }),
    fakeGivenAgent("old", {
      agent: { id: "a-far", name: null, manages: false },
      isOn: false,
      label: null,
      used: false,
    }),
  ],
  agentsMissing: [
    { need: "checker", label: LONG_WORK, asked: false },
    { need: "sorter", label: "Sorting the returns", asked: true },
  ],
};
export const GivesWork = at({
  access: working,
  play: async () => (await found('[role="tabpanel"] .ac-setrow .ac-btn', -1)).scrollIntoView(),
});
export const TakingAnAgentBack = at({ access: working, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });

/** Browsers on a connected computer: one it opens, one whose computer lets no app any more, and one it was never given. */
const drives: Partial<FakeAppAccess> = {
  browsers: [
    fakeGivenBrowser("portal", {
      certificates: ["portal"],
      openedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    }),
    fakeGivenBrowser("bank", {
      label: LONG_WORK,
      sites: ["bank.example.com", "*.quarterly-statements-with-the-bank-of-the-south-region.accounting.example.com"],
      computer: fakeAppComputer("The old laptop in the stock room of the shop of Porto Alegre", {
        why: "switched_off",
      }),
      used: false,
    }),
  ],
  browsersMissing: [
    { need: "forms", label: LONG_WORK, sites: ["forms.example.com"], asked: false },
    { need: "maps", label: "Finding the shops", sites: ["maps.example.com"], asked: true },
  ],
};
export const DrivesABrowser = at({
  access: drives,
  play: async () => (await found('[role="tabpanel"] .ac-setrow .ac-btn', -1)).scrollIntoView({ block: "center" }),
});
export const TakingABrowserBack = at({ access: drives, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });

/** The people it may ask to come to a page of its browser, one no Version asks, and one nobody chose. */
const asksPeople: Partial<FakeAppAccess> = {
  people: [
    fakeAskedPerson("helper"),
    fakeAskedPerson("signer", { label: LONG_WORK, person: { id: "u-long", name: LONG }, used: false }),
  ],
  peopleMissing: [{ need: "reader", label: LONG_WORK, asked: false }],
};
export const AsksPeople = at({
  access: asksPeople,
  play: async () => (await found('[role="tabpanel"] .ac-setrow .ac-btn', -1)).scrollIntoView({ block: "center" }),
});
export const TakingAPersonBack = at({ access: asksPeople, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });

/** It asks people to let it read in their name: how many do, over its places, and before all of that is taken back. */
const inNames: Partial<FakeAppAccess> = {
  ...reads,
  app: { ...ORDERS, name: LONG, draft: false },
  view: { label: `${LONG}, for each person who uses it`, approvedAt, used: true, hears: true, lent: 137 },
};
export const ReadsInNames = at({ access: inNames, play: scrolls(".ac-usage-days") });
export const StoppingReadsInNames = at({
  access: { ...inNames, places: [] },
  play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1),
});
export const AskedNobodyToRead = at({
  access: { places: [], viewMissing: { label: "Finding old orders", asked: false } },
});

/** Channels it posts in: beside reading one, by itself, and one that turned private. */
const posts: Partial<FakeAppAccess> = {
  places: [
    fakeReadPlace("room", { posts: true, history: true, hears: true }),
    fakeReadPlace("results", { posts: true, messages: false, place: { id: "ch-eng", name: "eng" } }),
    fakeReadPlace("far", {
      ...stopped,
      posts: true,
      messages: false,
      place: { id: "ch-far", name: channel },
      again: true,
    }),
  ],
};
export const PostsInChannels = at({ access: posts, play: shows(".ac-usage-days") });
export const TakingAPostedChannelBack = at({ access: posts, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });

/** What it makes in the workspace: one it has, one no Version uses, one taken back, and what is said before that. */
const makes: Partial<FakeAppAccess> = {
  app: { ...ORDERS, name: LONG, draft: false },
  places: [],
  makes: [fakeMakes("files", `${LONG}, ${"quarterly".repeat(6)}`), { ...fakeMakes("pages"), label: null, used: false }],
  makesMissing: [{ what: "tasks", label: "An invoice somebody has to check", asked: false }],
};
export const MakesInTheWorkspace = at({
  access: makes,
  play: async () => (await found('[role="tabpanel"] .ac-setrow', -1)).scrollIntoView({ block: "center" }),
});
export const StoppingWhatItMakes = at({ access: makes, play: asks('[role="tabpanel"] .ac-setrow .ac-btn', -1) });

/** By how it stands. */
export const Paused = at({ access: six, app: { listed: { standing: fakePause(["person"]) } } });
export const NeedsAnUpdate = at({ access: six, app: { listed: { standing: fakePause(["outdated", "person"]) } } });
export const Archived = at({ access: six, app: { listed: { standing: ARCHIVED } } });
/** Work of it waits for the computer its browsers open on. */
const awayFrom = (computer: string) => ({ appActivity: { away: { computer, count: 12, since: approvedAt } } });
export const WaitsForAComputer = at({ access: six, more: awayFrom("Studio") });
export const WaitsForAComputerLong = at({
  ...{ access: six, app: { listed: { standing: fakePause(["outdated", "person"]) } } },
  more: awayFrom("The computer of the accounting department of the whole south region, beside the window"),
});
/** Archiving asks first. */
export const Archiving = at({
  access: six,
  app: { app: { ...ORDERS, name: LONG } },
  play: asks(".ac-pagehead .ac-btn", 1),
});

/** "Delete" behind the page's ⋯, and what goes and stays before it is (ADR 0414 §6). */
const deletes = async () => {
  await userEvent.click(await found('.ac-pagehead [aria-haspopup="menu"]'));
  await userEvent.click(await found('[role="menuitem"]', -1));
  await found('[role="dialog"]');
};
export const Deleting = at({ access: six, play: deletes });
/** It signed in at more services than are named, and its own name fills the dialog's. */
export const DeletingLong = at({
  access: six,
  app: {
    app: { ...ORDERS, name: LONG },
    listed: {
      signIns: [
        "accounts.a-very-long-provider-name.example.com",
        "login.example.com",
        "mail.example.com",
        "phone.example.com",
        "search.example.com",
        "zebra.example.com",
      ],
    },
  },
  play: deletes,
});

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
/** Which of its tools agents may be given, whether each asks, and the agents that have one. */
export const Tools = at({
  tab: "tools",
  app: { tools: TOOLS },
  play: async () => {
    await userEvent.click(await found('[role="tabpanel"] .ac-disclosure__summary'));
    await found(".app-tools__agents a");
  },
});
/** Where the workspace's agents never ask, "Ask every time" asks nobody. */
export const ToolsNeverAsking = at({
  tab: "tools",
  app: { tools: TOOLS.map((tool) => ({ ...tool, offered: true })) },
  more: { approvalsLevel: "never" },
});
/** The same for the app's owner, who reads what someone else decides and may only take a tool back. */
export const ToolsToRead = at({ tab: "tools", app: { tools: TOOLS, manages: false } });
/** Long titles in the app's own words, and tools that have no title but their name. */
export const ToolsLong = at({
  tab: "tools",
  app: {
    app: { ...ORDERS, name: LONG },
    listed: { owner: { id: "u-1", name: PEOPLE[1] ?? "" } },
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
  },
});
export const NoTools = at({ tab: "tools", app: { tools: [] } });

/** Its Versions, a tab among the others at their own address. */
export const Versions: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders?tab=versions`, {
  state: (s: FakeState): FakeState => ({ ...s, appTools: [fakeAppTools()], appVersions: [fakeAppVersions()] }),
  play: shows(".app-ver__row"),
});

const day = 86_400_000;
const download = {
  state: "ready" as const,
  folder: null,
  leftOut: 0,
  size: 3_400_000,
  createdAt: NOW.toISOString(),
  expiresAt: new Date(NOW.getTime() + day).toISOString(),
};
/** What of it I may take out, with the last zip of each I asked for. */
const data = ({ tables = null, files = null }: { [K in "tables" | "files"]?: WorkspaceAppDownload | null } = {}) => ({
  workspaceAppData: [
    {
      ...{ ...ORDERS, mine: true },
      ...{ tables: { bytes: 40_000, download: tables }, files: { count: 312, bytes: 840_000_000, download: files } },
    },
  ],
});
const gone = (path: string, days?: number, size?: number) => fakeDeletedFile(path, days, size, NOW.getTime());
const FOLDERS = ["invoices/2025/", "invoices/2026/", "photos/"];
const FEW: Partial<FakeAppTools> = {
  tables: [
    { name: "orders", rows: 1240, more: false, bytes: 2_400_000 },
    { name: "order_lines", rows: 100_000, more: true, bytes: 48_000_000 },
    { name: "suppliers", rows: 1, more: false, bytes: 16_384 },
  ],
  files: { count: 312, bytes: 840_000_000 },
  folders: FOLDERS,
  deleted: [
    gone("invoices/2026/plan.pdf", 6.9, 412_000),
    gone("photos/shop.jpg", 3.2, 2_800_000),
    gone("old.csv", 0.4),
  ],
};
/** What it keeps, by table and in files, with what takes each out, and what it deleted in the last days. */
export const Data = at({ tab: "data", app: FEW, more: data() });
/** One folder's zip on its way: one is made at a time. */
export const DataFolder = at({
  tab: "data",
  app: FEW,
  more: data({ tables: download, files: { ...download, state: "making", folder: "invoices/2026/", size: null } }),
  play: scrolls(".ac-section:nth-of-type(2)"),
});
/** Thousands of files, thousands deleted, names nobody can break, and a zip the storage had lost some files of. */
export const DataLong = at({
  tab: "data",
  app: {
    tables: [
      {
        name: "quarterly_reconciliation_of_invoices_with_the_bank_statement_v2",
        rows: 100_000,
        more: true,
        bytes: 1.4e12,
      },
      { name: "t", rows: null, more: false, bytes: 8192 },
      ...Array.from({ length: 58 }, (_, n) => ({ name: `region_${n + 1}`, rows: n, more: false, bytes: 8192 * n })),
    ],
    files: { count: 1_000_000, bytes: 9.7e12 },
    folders: FOLDERS,
    deleted: [
      gone(
        "quarterly reconciliation of every region/2026/ReconciliationOfInvoicesWithTheBankStatementOfTheSouthRegionFinalVersion.xlsx",
      ),
      gone("отчёты/2026/сводная таблица по регионам.xlsx", 5),
      gone("写真/東京本店の外観と入口.jpg", 4),
      gone("a", 1),
      ...Array.from({ length: 4000 }, (_, n) => gone(`archive/scan-${n + 1}.tiff`, 2, 19_000_000)),
    ],
  },
  more: data({
    tables: { ...download, state: "failed", size: null },
    files: {
      ...download,
      ...{ folder: "quarterly reconciliation of every region/2026/", leftOut: 1204, size: 5.2e12 },
    },
  }),
  play: scrolls(".ac-section:nth-of-type(2)"),
});
export const DataNone = at({ tab: "data", more: data() });
/** Files and no table, nothing deleted yet. */
export const DataFiles = at({
  tab: "data",
  app: { files: { count: 1, bytes: 4096 } },
  more: data({ files: { ...download, state: "failed", size: null } }),
});
export const DataNotRead = at({
  tab: "data",
  app: { tables: null, files: { count: 1, bytes: 4096 } },
  play: shows(".ac-empty"),
});
/** The folder a zip is made of: the first level. */
export const DataPicksFolder = at({
  tab: "data",
  app: FEW,
  more: data(),
  play: asks(".ac-section:nth-of-type(2) .ac-btn--ghost"),
});
/** Inside of one, with more folders than a page holds and names of every length. */
export const DataPicksFolderLong = at({
  tab: "data",
  app: {
    ...FEW,
    folders: [
      "a/ReconciliationOfInvoicesWithTheBankStatementOfTheSouthRegionFinalVersion/",
      "a/written reports of the field teams of every region, with their approvals and receipts/",
      ...Array.from({ length: 140 }, (_, n) => `a/${String(n + 1).padStart(4, "0")}/`),
    ],
  },
  more: data(),
  play: async () => {
    await asks(".ac-section:nth-of-type(2) .ac-btn--ghost")();
    await userEvent.click(await found('[role="dialog"] button.ac-setrow'));
    await found('[role="dialog"] .app-made__all', 1);
  },
});
/** Before all of them are restored. */
export const DataRestoresAll = at({
  tab: "data",
  app: FEW,
  more: data(),
  play: asks(".ac-section:nth-of-type(3) .ac-section__action .ac-btn"),
});

const times = (measure: string, word: string, today: number, total: number) => ({ measure, word, today, total });
const MONTH = Array.from({ length: 30 }, (_, n) => (n % 7 > 4 ? 0 : 40 + ((n * 37) % 90)));
/** What it used in 30 days, compared to no limit. */
export const Usage = at({
  tab: "usage",
  app: {
    usage: {
      computing: fakeComputing(MONTH),
      counts: [
        times("calls", "page", 84, 2310),
        times("calls", "agent", 12, 410),
        times("calls", "schedule", 24, 720),
        times("outside", "", 60, 1804),
        times("builds", "", 1, 9),
        times("starts", "", 5, 122),
      ],
      bytes: { database: 2_400_000, files: 840_000_000, source: 48_000 },
    },
  },
});
/** Every count there is, big ones, and each way it was refused or stopped. */
export const UsageLong = at({
  tab: "usage",
  app: {
    usage: {
      computing: fakeComputing([0.3, 0, 0, 86_400, 12_000, 3600, 5]),
      counts: [
        ...["page", "agent", "schedule", "webhook", "execution", "listener", "event"].map((way) =>
          times("calls", way, 1_284_310, 98_120_455),
        ),
        ...["outside", "executions", "builds", "starts"].map((what) => times(what, "", 0, 7_450_002)),
        ...[
          "message_too_large",
          "answer_too_large",
          "timed_out",
          "rate_limited",
          "rate_limited.posts_a_day",
          "limit_reached.calls_in_flight",
          "limit_reached.bytes_in_flight",
          "limit_reached.requests_open",
          "limit_reached.uploads_a_day",
          "limit_reached.executions_in_flight",
          "sql_refused.size",
          "store_full",
          "host_not_approved",
          "needs_approval",
          "not_bound",
          "not_lent",
          "needs_reconnect",
          "read_only",
          "sql_refused",
          "paused",
        ].map((word) => times("refusals", word, 3, 1240)),
        times("kills", "memory", 1, 5),
        times("kills", "computing", 0, 2),
      ],
      bytes: { database: 9.7e12, files: 9.7e12, source: 8_000_000 },
    },
  },
});
export const UsageNone = at({ tab: "usage" });

/** While it loads, and for whoever doesn't look after it. */
export const Loading: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders`, {
  prepare: (api) => {
    api.workspaceApps.managed = () => new Promise(() => {});
  },
  reads: 1,
});
export const Gone: StoryObj = screen(`/org/${ORG_ID}/app-manage/orders`, { play: shows(".ac-empty") });
