/**
 * Test fake — a Workspace app's page (ADR 0410), same shapes as the server's `…/workspace-apps/{app}/page` routes. The
 * kit is a script that says the page is ready, and draws what `page.script` left in the document's body.
 */
import {
  type AgentAccess,
  type ApiClient,
  ApiError,
  type AppPageAnswer,
  type AppPageAsk,
  type AppPageName,
  type AppPageNews,
  type ManagedWorkspaceApp,
  type Message,
  type PartUploadOptions,
  type WorkspaceAppAccess,
  type WorkspaceAppAccount,
  type WorkspaceAppAccountConnect,
  type WorkspaceAppAccountConnected,
  type WorkspaceAppAccountField,
  type WorkspaceAppAccountItem,
  type WorkspaceAppAccountOfKey,
  type WorkspaceAppAddedFile,
  type WorkspaceAppCertificate,
  type WorkspaceAppDeletedFile,
  type WorkspaceAppEntry,
  type WorkspaceAppFileAbout,
  type WorkspaceAppLending,
  type WorkspaceAppList,
  type WorkspaceAppPage,
  type WorkspaceAppPageTest,
  type WorkspaceAppReachPiece,
  type WorkspaceAppReachRequest,
  type WorkspaceAppSeveralLine,
  type WorkspaceAppStanding,
  type WorkspaceAppsUsage,
  type WorkspaceAppTable,
  type WorkspaceAppTool,
  type WorkspaceAppTools,
  type WorkspaceAppUsage,
  type WorkspaceAppView,
  type WorkspaceAppViewRead,
} from "@agenteschat/client";
import { createFakeAppSignIn, type FakeAppSignIn } from "./app-sign-in";
import { changeAgents, createFakeAgentAppWork, type FakeAgentAppWork } from "./workspace-app-agents";
import { changeBrowsers, createFakeAppComputers, type FakeAppComputers } from "./workspace-app-browsers";
import { createFakeAppConversations, type FakeAppTalk } from "./workspace-app-conversation";
import { createFakeExecutions, type FakeAppActivity } from "./workspace-app-executions";
import { changePeople, createFakeHandOffs, type FakeHandOffs } from "./workspace-app-hand-offs";
import { changeListeners, createFakeListeners, type FakeListener } from "./workspace-app-listeners";
import { changeMakes, changePlaces, createFakeAppPlaces, type FakeAppPlaces } from "./workspace-app-places";
import { createFakeSchedules, type FakeSchedule, scheduleLine } from "./workspace-app-schedules";
import { createFakeSockets, type FakeSocket } from "./workspace-app-sockets";
import { createFakeAppVersions, type FakeAppVersions } from "./workspace-app-versions";
import { changeWebhooks, createFakeWebhooks, type FakeWebhook } from "./workspace-app-webhooks";

/** An app that acts. */
export const LIVE: WorkspaceAppStanding = { state: "live", reasons: [], resumable: false, by: null };
/** One paused for `reasons`, the first the one it says. */
export const fakePause = (
  reasons: WorkspaceAppStanding["reasons"],
  over: Partial<WorkspaceAppStanding> = {},
): WorkspaceAppStanding => ({
  state: "paused",
  reason: reasons[0],
  reasons,
  resumable: reasons.some((reason) => reason === "person" || reason === "killed" || reason === "owner_left"),
  by: reasons.includes("person") ? { name: "Ana Souza", at: "2026-12-20T12:00:00.000Z" } : null,
  ...over,
});
export const ARCHIVED: WorkspaceAppStanding = {
  state: "archived",
  reasons: [],
  resumable: false,
  by: { name: "Ana Souza", at: "2026-12-20T12:00:00.000Z" },
};

type Answer = AppPageAnswer & AppPageNews;
export interface FakeWorkspaceApp extends WorkspaceAppPage {
  /** What its tools answer. Unset: nothing at all. */
  answer?: (ask: AppPageAsk) => Answer | Promise<Answer>;
  /** The Version that went live after the page was opened. */
  newer?: number;
  /** Its files, by what stands for each on its page. Any other reference is over. */
  files?: Record<string, WorkspaceAppFileAbout & { url?: string; durationMs?: number }>;
  /** What the things its page holds the ids of are called, by "channel c1". The people among them are its audience. */
  names?: Record<string, AppPageName>;
  /** What becomes of a file a person adds. Unset: it is added at once. */
  takes?: (file: File, options: PartUploadOptions) => Promise<WorkspaceAppAddedFile>;
  /** Its Versions that open as a test, by number: what a test's page has otherwise than the app's own. */
  tests?: Record<number, FakeTest>;
  /** Its own conversation. The messages are the server's (`fakeAppMessages`). */
  talk?: FakeAppTalk;
}
/** `refused`: it doesn't open, and why. `over`: it ended while its page is open, `gone` by when its data went too. */
export interface FakeTest extends Partial<Omit<FakeWorkspaceApp, "tests" | "test">> {
  refused?: ApiError;
  over?: boolean | "gone";
  test?: Partial<WorkspaceAppPageTest>;
}

/** An app as my sidebar lists it, its handle the `id` given and its id made from it. */
export const fakeAppEntry = (id: string, over: Partial<WorkspaceAppEntry> = {}): WorkspaceAppEntry => ({
  id: `app-${id}`,
  handle: id,
  name: "Orders",
  draft: true,
  level: "edit",
  state: "live",
  place: "shown",
  ...over,
});

/** What my sidebar lists where a test says nothing of it: the apps it opened, all in sight, and none it may not open. */
const listOf = (opened: FakeWorkspaceApp[]): WorkspaceAppList => ({
  on: opened.length > 0,
  ask: null,
  apps: opened.flatMap(({ app, viewer, page, standing }) =>
    page && standing.state !== "archived"
      ? [{ ...app, level: viewer.level, state: standing.state, place: "shown" as const }]
      : [],
  ),
});

/** Every byte of it goes, waits for the other files', and it is the app's. */
const takesAtOnce = async (file: File, { onProgress, onceBegun, onceSent }: PartUploadOptions) => {
  await onceBegun?.();
  onProgress?.(1);
  await onceSent?.();
  return { path: `in/${file.name}`, name: file.name, type: file.type, size: file.size };
};

export const READY = '{"agentes":1,"type":"ready","wire":1}';
const KIT = `globalThis.agentesKit = { open: () => parent.postMessage(${JSON.stringify(READY)}, "*") };`;

export function fakeWorkspaceApp(over: Partial<FakeWorkspaceApp> = {}): FakeWorkspaceApp {
  return {
    app: { id: "app-orders", handle: "orders", name: "Orders", draft: true },
    viewer: { id: "u-walter", name: "Walter", level: "edit" },
    manages: false,
    asks: false,
    standing: LIVE,
    owner: { id: "u-walter", name: "Walter Neto" },
    seen: "v1.page",
    page: {
      version: 1,
      language: "en",
      reads: ["list_orders"],
      script: 'document.body.textContent = "Orders";',
      kit: {
        major: 1,
        frame: "/api/app-kit/frame",
        scripts: ["/api/app-kit/core.js"],
        styles: ["/api/app-kit/core.css"],
        marks: true,
      },
    },
    without: null,
    ...over,
  };
}

/** An app's tools as its list shows them (ADR 0409): one offered that reads, and two that aren't yet. */
export interface FakeAppTools extends WorkspaceAppTools {
  /** What it keeps. Left out: no table. Null: its data didn't pass the server's check. */
  tables?: WorkspaceAppTable[] | null;
  files?: { count: number; bytes: number };
  /** The folders of its files, whole paths that end in a slash. Left out: it has none. */
  folders?: string[];
  /** What it deleted in the last days, the last one first. */
  deleted?: WorkspaceAppDeletedFile[];
  /** What it used. Left out: nothing in 30 days. */
  usage?: Partial<WorkspaceAppUsage>;
  /** What the list of the apps says of it beside its tools. */
  listed?: Partial<ManagedWorkspaceApp>;
  /** Somebody else looks after it: a Connector I may only use. */
  others?: boolean;
  /** The services it can't log out of as it is deleted. */
  notLoggedOut?: string[];
}
export const fakeAppTool = (over: Partial<WorkspaceAppTool> = {}): WorkspaceAppTool => ({
  tool: "orders.list",
  title: "List the orders",
  description: "The orders of the shop, the newest first.",
  kind: "read",
  choice: "never",
  decides: false,
  offered: false,
  agents: { count: 0, ids: [] },
  ...over,
});
export const fakeAppTools = (over: Partial<FakeAppTools> = {}): FakeAppTools => ({
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  manages: true,
  tools: [
    fakeAppTool({ offered: true }),
    fakeAppTool({ tool: "orders.cancel", title: "Cancel an order", kind: "internal", choice: "app", decides: true }),
    fakeAppTool({ tool: "orders.pay", title: "Send a payment", kind: "external", choice: "ask" }),
  ],
  pageOnly: [{ tool: "orders.tidy", title: "Tidy the list" }],
  ...over,
});

/** One an app deleted: gone in `days`, from `now`. */
export const fakeDeletedFile = (path: string, days = 6.5, size = 48_000, now = Date.now()): WorkspaceAppDeletedFile => {
  const until = now + days * 86_400_000;
  return {
    ...{ id: `deleted-${path}`, path, type: "application/pdf", size },
    ...{ deletedAt: new Date(until - 7 * 86_400_000).toISOString(), until: new Date(until).toISOString() },
  };
};
/** A page of `most`, as the server's. The cursor is where the next one starts. */
const paged = <T, K extends string>(all: readonly T[], after: string | undefined, name: K, most: number) => {
  const from = Number(after ?? 0);
  const to = from + most;
  return { [name]: all.slice(from, to), next: to < all.length ? String(to) : null } as Record<K, T[]> & {
    next: string | null;
  };
};

/** The last 30 days, today last: `seconds` are the last of them. */
export const fakeComputing = (seconds: readonly number[] = []) =>
  Array.from({ length: 30 }, (_, n) => ({
    day: new Date(Date.UTC(2026, 10, 25 + n)).toISOString().slice(0, 10),
    seconds: seconds[n - 30 + seconds.length] ?? 0,
  }));
export const fakeAppUsage = (over: Partial<WorkspaceAppUsage> = {}): WorkspaceAppUsage => ({
  computing: fakeComputing(),
  counts: [],
  bytes: { database: 0, files: 0, source: 0 },
  ...over,
});
/** What all of the workspace's apps used, with no limit unless one is given. */
export const fakeAppsUsage = ({
  apps,
  computing,
  most = [],
}: {
  apps?: Partial<WorkspaceAppsUsage["apps"]>;
  computing?: Partial<WorkspaceAppsUsage["computing"]>;
  most?: string[];
} = {}): WorkspaceAppsUsage => ({
  apps: { count: 1, limit: null, ...apps },
  computing: { today: 0, limit: null, pausedUntil: null, days: fakeComputing([computing?.today ?? 0]), ...computing },
  most: most.map((name, n) => ({ id: `app-${n}`, handle: `app-${n}`, name, seconds: 100 - n })),
});

const managedApp = ({ app, tools, listed }: FakeAppTools): ManagedWorkspaceApp => ({
  ...app,
  description: null,
  draft: false,
  owner: { id: "u-walter", name: "Walter Neto" },
  standing: LIVE,
  version: 1,
  hasPage: true,
  level: "edit",
  audience: { everyone: false, roles: 0, people: 0 },
  tools: tools.length,
  offered: tools.filter(({ offered }) => offered).length,
  agents: new Set(tools.flatMap(({ agents }) => agents.ids)).size,
  asks: false,
  signIns: [],
  ...listed,
});

/** What agents can be given of the apps, as an agent's access lists them, with nothing given (ADR 0409 §2). */
export const appOffers = (apps: readonly FakeAppTools[]): AgentAccess["connectors"] =>
  apps.flatMap(({ app, tools }) => {
    const scopes = [true, false].flatMap((reads) => {
      const some = tools.filter((one) => one.offered && (one.kind === "read") === reads);
      const scope = reads ? "app:read" : "app:write";
      const rows = some.map(({ tool, title, description, choice }) => ({
        ...{ name: `${app.handle}_${tool.replace(".", "_")}`, label: title, description, connectionId: app.id, scope },
        ...{ sensitive: choice === "ask", readOnly: reads, state: "off" as const },
      }));
      return rows.length > 0 ? [{ scope, label: reads ? "Read" : "Write", state: "off" as const, tools: rows }] : [];
    });
    if (scopes.length === 0) return [];
    const about = { connectionId: app.id, connector: "workspace_app", label: app.name, custom: false };
    return [{ ...about, ownerUserId: null, state: "off" as const, scopes }];
  });

/** Who may use an app, with what it asks now; `was`: its requests that are over. */
export interface FakeAppAccess extends WorkspaceAppAccess {
  was?: WorkspaceAppReachRequest[];
  /** How each of its accounts stands, whoever looks. */
  held?: WorkspaceAppAccount[];
  /** The accounts of its one collection, by the app's own keys. */
  keys?: WorkspaceAppAccountOfKey[];
  /** What comes of a file of several, a line each. `goes`: it never ends by itself. */
  several?: { lines: WorkspaceAppSeveralLine[]; goes?: boolean; refused?: ApiError };
  /** Each of its webhooks, as its page has it (`fakeWebhooks`). */
  hooks?: FakeWebhook[];
  /** Each of its schedules, as its page has it. */
  timed?: FakeSchedule[];
  /** Each of its Listeners that was ever started, as its page has it. */
  runs?: FakeListener[];
  /** Every connection its code opened, the newest first. */
  sockets?: FakeSocket[];
  /** What its own check of an account says against what was filled in. */
  check?: (given: WorkspaceAppAccountConnect) => WorkspaceAppAccountConnected["check"];
  /** The accounts of my own I said "Not now" to, and `VIEW_ANSWERED` once I answered for what I can see. */
  answered?: string[];
  /** What I let it read in my name. Absent: it asks for no such thing. */
  mine?: WorkspaceAppView;
  /** What it read in my name, the newest first. */
  inMyName?: WorkspaceAppViewRead[];
  /** It is open to me no more, and I still have what it read in my name. */
  closed?: boolean;
}
export const VIEW_ANSWERED = "@view";
/** An app that asks to read in my name, which I let it with `lent`. */
export const fakeAppView = (over: Partial<WorkspaceAppView> = {}): WorkspaceAppView => ({
  label: "Finding old orders",
  lent: null,
  takenBackAt: null,
  ...over,
});
export const fakeLentView = (over: Partial<NonNullable<WorkspaceAppView["lent"]>> = {}): WorkspaceAppView =>
  fakeAppView({
    lent: {
      ...{ away: false, history: false, readsFrom: "2026-12-20T12:00:00.000Z", lentAt: "2026-12-20T12:00:00.000Z" },
      ...over,
    },
  });
let viewReads = 0;
export const fakeViewRead = (over: Partial<WorkspaceAppViewRead> = {}): WorkspaceAppViewRead => ({
  id: `read-${++viewReads}`,
  day: "2026-12-23",
  lastAt: "2026-12-23T13:44:00.000Z",
  kind: "channel",
  channel: { id: "c-sales", name: "sales" },
  reads: 3,
  items: 120,
  away: null,
  ...over,
});
const EVERYONE: WorkspaceAppReachPiece = {
  id: "audience:everyone",
  kind: "audience",
  who: { type: "everyone" },
  level: "use",
};
export const fakeAppHost = (
  host: string,
  over: Partial<WorkspaceAppAccess["hosts"][number]> = {},
): WorkspaceAppAccess["hosts"][number] => ({
  host,
  postReads: false,
  approvedAt: "2026-12-23T12:00:00.000Z",
  used: true,
  ...over,
});
/** An account of an outside service, for the app's owner to connect. */
export const fakeAppAccount = (account: string, over: Partial<WorkspaceAppAccount> = {}): WorkspaceAppAccount => ({
  account,
  state: "not_connected",
  approved: true,
  used: true,
  hosts: ["api.example.com"],
  connectedAs: null,
  connectedBy: null,
  connectedAt: null,
  why: null,
  said: null,
  mayConnect: true,
  mayDisconnect: false,
  ask: null,
  form: {
    over: null,
    fields: [
      fakeAccountField("user", { label: "User", kind: "plain", readable: true, takes: "username" }),
      fakeAccountField("password", { label: "Password" }),
    ],
  },
  ...over,
});
const HELD: Partial<WorkspaceAppAccount> = {
  ...{ hosts: ["phones.example.com"], held: { at: "/phones" }, form: null },
};
/** One the app signs in to by itself, on its page `/phones` (ADR 0408 §8). */
export const fakeHeldAccount = (over: Partial<WorkspaceAppAccount> = {}): WorkspaceAppAccount =>
  fakeAppAccount("phone", { ...HELD, ...over });
/** One of many of its kind. */
export const fakeAccountOfKey = (
  key: string,
  over: Partial<WorkspaceAppAccountOfKey> = {},
): WorkspaceAppAccountOfKey => ({
  key,
  connectedAs: `+55 11 5555 01${key.length.toString().padStart(2, "0")}`,
  connectedBy: { id: "u-ana", name: "Ana Souza" },
  connectedAt: "2026-12-23T12:00:00.000Z",
  why: null,
  said: null,
  mayConnect: true,
  mayDisconnect: true,
  ...over,
});
/** How the account that stands for `keys` does, by theirs. */
const manyNow = (keys: WorkspaceAppAccountOfKey[], columns?: string[] | null) => {
  const many = { total: keys.length, broken: keys.filter(({ why }) => why !== null).length, columns: columns ?? null };
  const state = many.broken > 0 ? "needs_reconnect" : many.total > 0 ? "connected" : "not_connected";
  return { state, many, mayDisconnect: many.total > 0 } as const;
};
/** `keys` with the account that stands for them all. */
export const fakeManyAccounts = (
  keys: WorkspaceAppAccountOfKey[],
  over: Partial<WorkspaceAppAccount> = {},
): Pick<FakeAppAccess, "accounts" | "held" | "keys"> => ({
  ...fakeAccounts(fakeHeldAccount({ ...manyNow(keys), ...over })),
  keys,
});
/** The same of a collection that people fill in (ADR 0408 §7), such as a company's clients at a portal. */
export const fakeFilledAccounts = (
  keys: WorkspaceAppAccountOfKey[],
  { columns = ["key", "User", "Password"], ...over }: Partial<WorkspaceAppAccount> & { columns?: string[] } = {},
): Pick<FakeAppAccess, "accounts" | "held" | "keys"> => ({
  ...fakeAccounts(fakeAppAccount("portal", { ...manyNow(keys, columns), ...over })),
  keys,
});
/** One each person connects for themselves, which I haven't yet. */
export const fakeOwnAccount = (
  account: string,
  { own, ...over }: Omit<Partial<WorkspaceAppAccount>, "own"> & { own?: Partial<WorkspaceAppAccount["own"]> } = {},
): WorkspaceAppAccount =>
  fakeAppAccount(account, { ...over, own: { away: false, newHosts: [], takenBackAt: null, ...own } });
/** What the server says of mine as I open the app: a card while something was never answered, else a strip. */
function lendingOf({ held = [], answered = [], mine }: FakeAppAccess): WorkspaceAppLending | null {
  type Lack = Pick<WorkspaceAppLending, "account" | "why">;
  const lacks = held.flatMap(({ account, own, state, why, approved, used }): Lack[] => {
    if (!own || !approved || !used) return [];
    if (why === "unpaired") return [];
    if (state === "connected") return own.newHosts.length > 0 ? [{ account, why: "new_host" }] : [];
    return [{ account, why: state === "not_connected" ? "not_lent" : "needs_reconnect" }];
  });
  if (mine && mine.label !== null && !mine.lent) lacks.push({ account: null, why: "not_lent" });
  const [first] = lacks;
  const card = lacks.some(({ account, why }) => why === "not_lent" && !answered.includes(account ?? VIEW_ANSWERED));
  return first ? { shows: card ? "card" : "strip", ...first } : null;
}
export const fakeAccountField = (
  name: string,
  over: Partial<WorkspaceAppAccountField> = {},
): WorkspaceAppAccountField => ({
  name,
  label: null,
  kind: "secret",
  readable: false,
  takes: "secret",
  kept: null,
  ...over,
});
/** What may be read of a certificate that a field holds. */
export const fakeCertificate = (over: Partial<WorkspaceAppCertificate> = {}): WorkspaceAppCertificate => ({
  ...{ subject: "Example Company", issuer: "Example Authority", taxId: "11222333000181" },
  ...{ from: "2026-05-04T12:00:00.000Z", to: "2027-05-04T12:00:00.000Z" },
  fingerprint: Array.from({ length: 32 }, (_, n) => (n * 7).toString(16).padStart(2, "0").toUpperCase()).join(":"),
  ...over,
});
/** The accounts of `fakeAppAccess` as its lists have them. */
export const fakeAccounts = (...held: WorkspaceAppAccount[]): Pick<FakeAppAccess, "accounts" | "held"> => ({
  accounts: held.map(({ account, hosts, used }) => ({
    account,
    hosts,
    approvedAt: "2026-12-23T12:00:00.000Z",
    used,
  })),
  held,
});
/** A tool an app asks to offer agents. */
type ToolPiece = Extract<WorkspaceAppReachPiece, { kind: "tool" }>;
export const fakeToolPiece = (tool: string, over: Partial<ToolPiece> = {}): ToolPiece => ({
  id: `tool:${tool}`,
  kind: "tool",
  tool,
  title: "List the orders",
  description: "The orders of the shop, the newest first.",
  does: "read",
  choice: "never",
  decides: false,
  ...over,
});
type AccountPiece = Extract<WorkspaceAppReachPiece, { kind: "account" }>;
export const fakeAccountPiece = (account: string, over: Partial<AccountPiece> = {}): AccountPiece => ({
  id: `account:${account}`,
  kind: "account",
  account,
  hosts: ["api.example.com"],
  readable: ["user"],
  fields: [
    { name: "user", label: "User", kind: "plain", readable: true },
    { name: "password", label: "Password", kind: "secret", readable: false },
  ],
  ...over,
});
export const fakeReachRequest = (over: Partial<WorkspaceAppReachRequest> = {}): WorkspaceAppReachRequest => ({
  id: "ask-1",
  status: "pending",
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  version: 6,
  why: null,
  askedBy: { userId: "u-walter", agentId: null },
  createdAt: "2026-12-23T12:00:00.000Z",
  sent: false,
  pieces: [EVERYONE],
  skills: [],
  decides: true,
  decider: null,
  decidedBy: null,
  decidedAt: null,
  approved: [],
  next: null,
  ...over,
});
export const fakeAppAccess = (over: Partial<FakeAppAccess> = {}): FakeAppAccess => ({
  app: { id: "app-orders", handle: "orders", name: "Orders", draft: true },
  owner: { id: "u-walter", name: "Walter Neto" },
  decides: true,
  decider: null,
  audience: [],
  hosts: [],
  hostsMissing: [],
  accounts: [],
  accountsMissing: [],
  tools: { count: 0, offered: 0 },
  request: null,
  ...over,
});

/** What connecting makes of an account: whoever did it, and what each field holds from then on. */
function connectedNow(one: WorkspaceAppAccount, given: WorkspaceAppAccountConnect): WorkspaceAppAccount {
  const me = { id: "u-walter", name: "Walter Neto" };
  // The app may hold it from now on, and its own page is where someone signs in.
  if (one.held && one.own)
    return {
      ...one,
      ...{ state: "needs_reconnect", why: "unpaired", form: { over: crypto.randomUUID(), fields: [] } },
      own: { ...one.own, away: given.lends?.away ?? false, takenBackAt: null },
    };
  return {
    ...one,
    state: "connected",
    connectedAs: given.unchecked ? null : "The shop of Ana",
    connectedBy: me,
    connectedAt: new Date().toISOString(),
    why: null,
    said: null,
    mayDisconnect: !one.own,
    own: one.own && { ...one.own, away: given.lends?.away ?? one.own.away, newHosts: [], takenBackAt: null },
    form: one.form && {
      ...one.form,
      over: crypto.randomUUID(),
      fields: one.form.fields.map((field) => ({ ...field, kept: { item: null, vault: false, by: null } })),
    },
  };
}

/** The account that stands for many, once one of them came or went. */
function manyChanged(access: FakeAppAccess, account: string) {
  access.held = access.held?.map((one) =>
    one.account === account ? { ...one, ...manyNow(access.keys ?? [], one.many?.columns) } : one,
  );
}

/** `workspaceApps`' part about who may use an app and what it asks. */
function createFakeReach(
  log: (method: string, ...args: unknown[]) => void,
  accesses: () => FakeAppAccess[],
  refusal: () => ApiError | undefined,
  items: () => WorkspaceAppAccountItem[],
): Pick<
  ApiClient["workspaceApps"],
  | "access"
  | "changeAccess"
  | "accounts"
  | "connectAccount"
  | "disconnectAccount"
  | "accountKeys"
  | "accountKey"
  | "addAccounts"
  | "lendAccount"
  | "takeBackAccount"
  | "answerLending"
  | "view"
  | "lendView"
  | "takeBackView"
  | "viewReads"
  | "accountItems"
  | "request"
  | "requestSkill"
  | "sendRequest"
  | "withdrawRequest"
  | "decideRequest"
  | keyof ReturnType<typeof createFakeWebhooks>
  | keyof ReturnType<typeof createFakeSchedules>
  | keyof ReturnType<typeof createFakeListeners>
  | keyof ReturnType<typeof createFakeSockets>
> {
  /** What the server says of it: how an account's check goes is the fake's own. */
  const said = ({
    check: _,
    keys: ______,
    several: _________,
    hooks: __,
    answered: ___,
    mine: _______,
    inMyName: ________,
    runs: ____,
    sockets: _____,
    timed = [],
    ...access
  }: FakeAppAccess) => structuredClone({ ...access, schedules: timed.map(scheduleLine) });
  const accessOf = (id: string) => {
    const found = accesses().find(({ app }) => app.id === id || app.handle === id);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  const holding = (id: string) => {
    const access = accesses().find(({ request, was }) => [request, ...(was ?? [])].some((one) => one?.id === id));
    const request = [access?.request, ...(access?.was ?? [])].find((one) => one?.id === id);
    if (!access || !request) throw new ApiError(404, "workspace_app.no_request", "No such request");
    return { access, request };
  };
  /** The open request as it is after `change`, which may end it. */
  const answer = (id: string, change: Partial<WorkspaceAppReachRequest>) => {
    const refused = refusal();
    if (refused) throw refused;
    const { access, request } = holding(id);
    Object.assign(request, change);
    if (request.status !== "pending") {
      access.request = null;
      access.was = [...(access.was ?? []), request];
    }
    return structuredClone(request);
  };
  return {
    ...createFakeWebhooks(log, accessOf, refusal),
    ...createFakeSchedules(log, accessOf, refusal),
    ...createFakeListeners(log, accessOf, refusal),
    ...createFakeSockets(log, (id) => accesses().find(({ app }) => app.id === id || app.handle === id)),
    access: async (orgId, app) => {
      log("workspaceApps.access", orgId, app);
      return said(accessOf(app));
    },
    changeAccess: async (orgId, app, change) => {
      log("workspaceApps.changeAccess", orgId, app, change);
      const refused = refusal();
      if (refused) throw refused;
      const access = accessOf(app);
      const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
      const changes = change.changes ?? [];
      const wider = changes.flatMap(({ who, level }): WorkspaceAppReachPiece[] =>
        level
          ? [{ id: `audience:${"id" in who ? `${who.type}:${who.id}` : who.type}`, kind: "audience", who, level }]
          : [],
      );
      access.audience = access.audience.filter(
        ({ who }) => !changes.some((one) => one.level === null && same(one.who, who)),
      );
      const out = access.hosts.filter(({ host }) => change.hostsOut?.includes(host));
      access.hosts = access.hosts.filter((one) => !out.includes(one));
      access.notifies = access.notifies?.filter(
        ({ id }) => !change.notify?.some(({ person, on }) => person === id && !on),
      );
      access.hostsMissing.push(
        ...out.flatMap(({ host, postReads, used }) => (used ? [{ host, postReads, asked: false }] : [])),
      );
      const again = access.hostsMissing.filter(({ host }) => change.hostsAgain?.includes(host));
      for (const one of again) one.asked = true;
      const taken = access.accounts.filter(({ account }) => change.accountsOut?.includes(account));
      access.accounts = access.accounts.filter((one) => !taken.includes(one));
      access.held = access.held?.filter(({ account }) => !change.accountsOut?.includes(account));
      access.accountsMissing.push(...taken.flatMap((one) => (one.used ? [{ ...one, asked: false }] : [])));
      const wanted = access.accountsMissing.filter(({ account }) => change.accountsAgain?.includes(account));
      for (const one of wanted) one.asked = true;
      const { view } = access;
      if (change.viewOut && view) {
        access.view = null;
        if (view.used) access.viewMissing = { label: view.label ?? "", asked: false };
      }
      if (change.viewAgain && access.viewMissing) access.viewMissing.asked = true;
      const pieces: WorkspaceAppReachPiece[] = [
        ...(change.viewAgain && access.viewMissing
          ? [{ id: "view", kind: "view" as const, label: access.viewMissing.label }]
          : []),
        ...wanted.map(({ account, hosts }) => fakeAccountPiece(account, { hosts })),
        ...wider,
        ...(change.tools ? [fakeToolPiece("orders.list")] : []),
        ...changeWebhooks(access, change),
        ...changeListeners(access, change),
        ...changePlaces(access, change),
        ...changeAgents(access, change),
        ...changeBrowsers(access, change),
        ...changePeople(access, change),
        ...changeMakes(access, change),
        ...again.map(({ host }) => ({ id: `host:${host}`, kind: "host" as const, host })),
      ];
      if (pieces.length > 0)
        access.request = fakeReachRequest({
          app: access.app,
          pieces,
          why: change.why ?? null,
          sent: !access.decides,
          decides: access.decides,
          decider: access.decider,
        });
      return said(access);
    },
    accounts: async (orgId, app) => {
      log("workspaceApps.accounts", orgId, app);
      return structuredClone(accessOf(app).held ?? []);
    },
    connectAccount: async (orgId, app, account, given) => {
      log("workspaceApps.connectAccount", orgId, app, account, given);
      const refused = refusal();
      if (refused) throw refused;
      const access = accessOf(app);
      const check = given.unchecked ? null : (access.check?.(given) ?? null);
      const { key } = given;
      if (key !== undefined) {
        const others = (access.keys ?? []).filter((one) => one.key !== key);
        if (given.over === null && others.length < (access.keys?.length ?? 0))
          throw new ApiError(409, "workspace_app.account_key_taken", "There is one", { key });
        if (!check) {
          access.keys = [...others, fakeAccountOfKey(key, { connectedAs: `Client ${key}` })];
          manyChanged(access, account);
        }
        return structuredClone({ accounts: access.held ?? [], check });
      }
      if (!check) access.held = access.held?.map((one) => (one.account === account ? connectedNow(one, given) : one));
      return structuredClone({ accounts: access.held ?? [], check });
    },
    accountKeys: async (orgId, app, account, { search, after }) => {
      log("workspaceApps.accountKeys", orgId, app, account, { search, after });
      const found = (accessOf(app).keys ?? []).filter(({ key, connectedAs }) =>
        `${key} ${connectedAs}`.toLowerCase().includes(search?.toLowerCase() ?? ""),
      );
      const from = Number(after ?? 0);
      const to = from + 50;
      return structuredClone({ keys: found.slice(from, to), next: found.length > to ? String(to) : null });
    },
    accountKey: async (orgId, app, account, key) => {
      log("workspaceApps.accountKey", orgId, app, account, key);
      const access = accessOf(app);
      const one = access.keys?.find((one) => one.key === key);
      if (!one) throw new ApiError(404, "workspace_app.no_account", "No such account");
      const form = access.held?.find((held) => held.account === account)?.form;
      const kept = { item: null, vault: false, by: null };
      return structuredClone({
        ...one,
        form: form ? { over: `over ${key}`, fields: form.fields.map((field) => ({ ...field, kept })) } : null,
      });
    },
    addAccounts: async (orgId, app, account, { csv, certificates }, onLine, signal) => {
      log("workspaceApps.addAccounts", orgId, app, account, csv.name, ...certificates.map(({ name }) => name));
      const refused = refusal();
      if (refused) throw refused;
      const access = accessOf(app);
      const { lines, goes, refused: whole } = access.several ?? { lines: [] };
      if (whole) throw whole;
      for (const line of lines) {
        onLine(structuredClone(line));
        if (line.kind === "connected")
          access.keys = [...(access.keys ?? []), fakeAccountOfKey(line.key, { connectedAs: `Client ${line.key}` })];
      }
      manyChanged(access, account);
      if (goes) await new Promise((_, left) => signal?.addEventListener("abort", () => left(new Error("aborted"))));
    },
    disconnectAccount: async (orgId, app, account, key) => {
      log("workspaceApps.disconnectAccount", orgId, app, account, ...(key === undefined ? [] : [key]));
      const access = accessOf(app);
      if (key !== undefined) {
        access.keys = access.keys?.filter((one) => one.key !== key);
        manyChanged(access, account);
        return structuredClone(access.held ?? []);
      }
      access.held = access.held?.map((one) => (one.account === account ? fakeAppAccount(account) : one));
      return structuredClone(access.held ?? []);
    },
    lendAccount: async (orgId, app, account, { away, over }) => {
      log("workspaceApps.lendAccount", orgId, app, account, { away, over });
      const refused = refusal();
      if (refused) throw refused;
      const access = accessOf(app);
      access.held = access.held?.map((one) =>
        one.account === account && one.own ? { ...one, own: { ...one.own, away, newHosts: [] } } : one,
      );
      return structuredClone(access.held ?? []);
    },
    takeBackAccount: async (orgId, app, account) => {
      log("workspaceApps.takeBackAccount", orgId, app, account);
      const access = accessOf(app);
      access.held = access.held?.map((one) =>
        one.account === account ? fakeOwnAccount(account, { own: { takenBackAt: new Date().toISOString() } }) : one,
      );
      access.answered = [...(access.answered ?? []), account];
      return structuredClone(access.held ?? []);
    },
    answerLending: async (orgId, app, asked) => {
      log("workspaceApps.answerLending", orgId, app, asked);
      const access = accessOf(app);
      access.answered = [...(access.answered ?? []), ...asked.accounts, ...(asked.view ? [VIEW_ANSWERED] : [])];
    },
    view: async (orgId, app) => {
      log("workspaceApps.view", orgId, app);
      return structuredClone(accessOf(app).mine ?? fakeAppView({ label: null }));
    },
    lendView: async (orgId, app, lends) => {
      log("workspaceApps.lendView", orgId, app, lends);
      const refused = refusal();
      if (refused) throw refused;
      const access = accessOf(app);
      const at = new Date().toISOString();
      access.mine = {
        ...(access.mine ?? fakeAppView()),
        lent: { readsFrom: at, lentAt: at, ...lends },
        takenBackAt: null,
      };
      return structuredClone(access.mine);
    },
    takeBackView: async (orgId, app) => {
      log("workspaceApps.takeBackView", orgId, app);
      const access = accessOf(app);
      access.mine = { ...(access.mine ?? fakeAppView()), lent: null, takenBackAt: new Date().toISOString() };
      access.answered = [...(access.answered ?? []), VIEW_ANSWERED];
      return structuredClone(access.mine);
    },
    viewReads: async (orgId, app, { kind, search = "", after }) => {
      log("workspaceApps.viewReads", orgId, app, { kind, search, after });
      const found = (accessOf(app).inMyName ?? []).filter(
        (one) =>
          (!kind || one.kind === kind) &&
          `${one.channel?.name ?? ""} ${one.away?.name ?? ""}`.toLowerCase().includes(search.toLowerCase()),
      );
      const from = Number(after ?? 0);
      const to = from + 50;
      return structuredClone({ reads: found.slice(from, to), next: found.length > to ? String(to) : null });
    },
    accountItems: async () => structuredClone(items()),
    request: async (orgId, id) => {
      log("workspaceApps.request", orgId, id);
      return structuredClone(holding(id).request);
    },
    requestSkill: async (_orgId, id, name) => {
      const skill = holding(id).request.skills.find((one) => one.name === name);
      return { text: `# ${name}\n\n${skill?.description ?? ""}` };
    },
    sendRequest: async (orgId, id) => {
      log("workspaceApps.sendRequest", orgId, id);
      return answer(id, { sent: true });
    },
    withdrawRequest: async (orgId, id) => {
      log("workspaceApps.withdrawRequest", orgId, id);
      return answer(id, { status: "withdrawn" });
    },
    decideRequest: async (orgId, id, approve) => {
      log("workspaceApps.decideRequest", orgId, id, approve);
      return answer(id, {
        status: approve.length > 0 ? "approved" : "declined",
        approved: approve.map((one) => one.id),
        decidedBy: { id: "u-walter", name: "Walter Neto" },
      });
    },
  };
}

export function createFakeWorkspaceApps(
  log: (method: string, ...args: unknown[]) => void,
  apps: () => FakeWorkspaceApp[],
  refusal: () => ApiError | undefined,
  managed: () => FakeAppTools[],
  kept: { get(): WorkspaceAppList | undefined; set(list: WorkspaceAppList): void },
  accesses: () => FakeAppAccess[] = () => [],
  versions: () => FakeAppVersions[] = () => [],
  items: () => WorkspaceAppAccountItem[] = () => [],
  signIn: () => FakeAppSignIn = () => ({}),
  activity: () => FakeAppActivity = () => ({}),
  places: () => FakeAppPlaces = () => ({}),
  used: () => WorkspaceAppsUsage = fakeAppsUsage,
  agentWork: () => FakeAgentAppWork = () => ({}),
  computers: () => FakeAppComputers = () => ({}),
  handOffs: () => FakeHandOffs = () => ({}),
  messages: () => Message[] = () => [],
): Omit<ApiClient["workspaceApps"], "lookAtPackage" | "importPackage" | "exportPackage"> {
  const toolsOf = (id: string) => {
    const found = managed().find(({ app }) => app.id === id || app.handle === id);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  const managedOf = (app: string) => {
    const found = [...managed(), ...accesses(), ...apps()].find((one) => one.app.id === app || one.app.handle === app);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  /** A test's page is asked for by the test's own id, as the live one is by the app's. */
  const testOf = (app: FakeWorkspaceApp, version: number): FakeWorkspaceApp | undefined => {
    const its = app.tests?.[version];
    if (!its) return undefined;
    const { refused: _, over: __, test, ...over } = its;
    return {
      ...app,
      manages: false,
      page: app.page && { ...app.page, version },
      ...over,
      app: { ...app.app, id: `${app.app.id}-test-${version}` },
      tests: undefined,
      test: { of: app.app.id, version, run: `run-${version}`, pairing: null, lends: null, ...test },
    };
  };
  const tests = () =>
    apps().flatMap((app) =>
      Object.entries(app.tests ?? {}).map(([version, its]) => ({ its, page: testOf(app, Number(version)) })),
    );
  const find = (app: string) => {
    const test = tests().find(({ page }) => page?.app.id === app);
    if (test?.its.over === true) throw new ApiError(404, "workspace_app.test_over", "This test is over");
    const found =
      (test?.its.over ? null : test?.page) ?? apps().find((one) => one.app.id === app || one.app.handle === app);
    if (!found) throw new ApiError(404, "workspace_app.not_found", "No such app");
    return found;
  };
  /** Apps nothing was said about who may use: their owner alone. */
  const untold = () =>
    [...managed(), ...apps()]
      .filter(({ app }) => !accesses().some((one) => one.app.id === app.id))
      .map(({ app, manages }) => fakeAppAccess({ app: { ...app, draft: true }, decides: manages }));
  /** What an app asks of mine and holds of it, unless the test says so itself. */
  const lent = ({ app, lending, holds }: FakeWorkspaceApp) => {
    const access = accesses().find((one) => one.app.id === app.id);
    return {
      lending: lending === undefined && access ? lendingOf(access) : lending,
      holds: holds ?? access?.held?.some(({ own }) => own) ?? false,
    };
  };
  const fileOf = (app: string, ref: string) => {
    const file = find(app).files?.[ref];
    if (!file) throw new ApiError(409, "workspace_app.file_ref_over", "What stands for the file is over");
    return file;
  };
  const list = () => structuredClone(kept.get() ?? listOf(refusal() ? [] : apps()));
  return {
    ...createFakeAppPlaces(log, places),
    ...createFakeAgentAppWork(log, agentWork, refusal),
    ...createFakeAppComputers(log, computers),
    ...createFakeHandOffs(log, handOffs),
    ...createFakeAppConversations(
      log,
      (app) => {
        const opened = apps().find((one) => one.app.id === app || one.app.handle === app);
        return {
          app: (opened ?? managedOf(app)).app,
          talk: opened?.talk,
          edits: opened?.viewer.level !== "use",
          isArchived: opened?.without === "archived",
        };
      },
      messages,
    ),
    ...createFakeReach(log, () => [...accesses(), ...untold()], refusal, items),
    ...createFakeAppSignIn(log, signIn, accesses),
    ...createFakeAppVersions(log, versions),
    ...createFakeExecutions(
      log,
      activity,
      (app) => {
        const { id, handle, name } = managedOf(app).app;
        return { id, handle, name };
      },
      (app) => accesses().find((one) => one.app.id === app || one.app.handle === app) ?? {},
      refusal,
    ),
    list: async () => list(),
    arrange: async (orgId, places) => {
      log("workspaceApps.arrange", orgId, places);
      const now = list();
      const named = places.flatMap(({ id, place }) => {
        const app = now.apps.find((one) => one.id === id);
        return app ? [{ ...app, place }] : [];
      });
      kept.set({ ...now, apps: [...named, ...now.apps.filter(({ id }) => !places.some((one) => one.id === id))] });
      return list();
    },
    lent: async (orgId) => {
      log("workspaceApps.lent", orgId);
      const refused = refusal();
      if (refused) throw refused;
      return structuredClone(
        list().apps.map(({ id, handle, name, muted = false }) => ({
          app: { id, handle, name },
          archived: false,
          closed: accesses().find(({ app }) => app.id === id)?.closed ?? false,
          muted,
          view: accesses().find(({ app }) => app.id === id)?.mine?.lent ?? null,
          accounts: (accesses().find(({ app }) => app.id === id)?.held ?? []).flatMap(({ account, own, state }) =>
            own && state !== "not_connected"
              ? [{ account, away: own.away, needsReconnect: state === "needs_reconnect" }]
              : [],
          ),
        })),
      );
    },
    mute: async (orgId, app, muted) => {
      log("workspaceApps.mute", orgId, app, muted);
      const refused = refusal();
      if (refused) throw refused;
      const now = list();
      kept.set({ ...now, apps: now.apps.map((one) => (one.id === app ? { ...one, muted } : one)) });
      const { waiting = 0, unread = 0 } = now.apps.find(({ id }) => id === app) ?? {};
      return { waiting, unread: muted ? 0 : unread, muted };
    },
    opened: async (orgId, app, route) => {
      log("workspaceApps.opened", orgId, app, route);
      return { read: 0 };
    },
    page: async (orgId, app) => {
      log("workspaceApps.page", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      const { answer: _, newer: __, files: ___, takes: ____, tests: _____, talk: ______, ...opened } = find(app);
      const page = { ...opened, ...lent(opened) };
      const { state, reason } = page.standing;
      const without = state === "archived" ? ("archived" as const) : reason === "app_hold" ? ("held" as const) : null;
      return structuredClone(without ? { ...page, page: null, without } : page);
    },
    openTest: async (orgId, app, version, { anew } = {}) => {
      log("workspaceApps.openTest", orgId, app, version, ...(anew ? ["anew"] : []));
      const refused = refusal() ?? find(app).tests?.[version]?.refused;
      if (refused) throw refused;
      const its = find(app).tests?.[version];
      const page = testOf(find(app), version);
      if (!its || !page) throw new ApiError(404, "workspace_app.no_version", "No such Version");
      its.over = false;
      const { answer: _, newer: __, files: ___, takes: ____, tests: _____, talk: ______, ...opened } = page;
      return structuredClone(opened);
    },
    testPairing: async (orgId, test, act) => {
      log("workspaceApps.testPairing", orgId, test, act);
      const refused = refusal();
      if (refused) throw refused;
      const { its, page } = tests().find(({ page }) => page?.app.id === test) ?? {};
      if (!its || !page?.test?.pairing) throw new ApiError(404, "workspace_app.not_found", "No such app");
      const until = act === "start" ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
      const pairing = { ...page.test.pairing, until, startable: act === "stop" };
      its.test = { ...its.test, pairing };
      return structuredClone(pairing);
    },
    now: async (orgId, app) => {
      log("workspaceApps.now", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      const { answer: _, page, without: __, newer, files: ___, takes: ____, tests: _____, ...around } = find(app);
      return structuredClone({ ...around, ...lent(find(app)), version: newer ?? page?.version ?? null });
    },
    call: async (orgId, app, ask) => {
      log("workspaceApps.call", orgId, app, ask);
      return (await find(app).answer?.(ask)) ?? { ok: true };
    },
    aboutFile: async (orgId, app, ref) => {
      log("workspaceApps.aboutFile", orgId, app, ref);
      const { name, type, size } = fileOf(app, ref);
      return { name, type, size };
    },
    fileUrl: (_orgId, app, ref) => fileOf(app, ref).url ?? `/api/app/files/${app}/${ref}`,
    fileBlob: async (_orgId, app, ref) => {
      const { url, type } = fileOf(app, ref);
      return url ? (await fetch(url)).blob() : new Blob(["bytes"], { type });
    },
    picture: async (orgId, app, ref, width) => {
      log("workspaceApps.picture", orgId, app, ref, width);
      return null;
    },
    names: async (orgId, app, things) => {
      log("workspaceApps.names", orgId, app, things);
      return things.map(({ kind, id }) => find(app).names?.[`${kind} ${id}`] ?? null);
    },
    people: async (orgId, app, typed) => {
      log("workspaceApps.people", orgId, app, typed);
      const all = Object.entries(find(app).names ?? {}).flatMap(([key, one]) =>
        key.startsWith("person ") && one.name.toLowerCase().includes(typed.toLowerCase())
          ? [{ id: key.slice("person ".length), ...one }]
          : [],
      );
      return { people: all, more: false };
    },
    soundLength: async (orgId, app, ref) => {
      log("workspaceApps.soundLength", orgId, app, ref);
      return fileOf(app, ref).durationMs ?? null;
    },
    addFile: async (orgId, app, to, file, options = {}) => {
      log("workspaceApps.addFile", orgId, app, to, file.name);
      const takes = find(app).takes ?? takesAtOnce;
      const saved = await takes(file, options);
      log("workspaceApps.added", saved.path);
      return saved;
    },
    reportError: async (orgId, app, error) => log("workspaceApps.reportError", orgId, app, error),
    managed: async (orgId) => {
      log("workspaceApps.managed", orgId);
      return structuredClone(
        managed()
          .filter(({ others }) => !others)
          .map(managedApp),
      );
    },
    connectors: async (orgId) => {
      log("workspaceApps.connectors", orgId);
      const some = managed().filter(({ others }) => others);
      return structuredClone(
        some.map((one) => {
          const { id, handle, name, description, owner, tools, offered, agents, standing } = managedApp(one);
          return { id, handle, name, description, owner, tools, offered, agents, paused: standing.state === "paused" };
        }),
      );
    },
    offers: async (orgId) => {
      log("workspaceApps.offers", orgId);
      return appOffers(managed());
    },
    changeState: async (orgId, app, act) => {
      log("workspaceApps.changeState", orgId, app, act);
      const refused = refusal();
      if (refused) throw refused;
      const listed = managed().find((one) => one.app.id === app);
      const opened = apps().find((one) => one.app.id === app);
      const now = opened?.standing ?? listed?.listed?.standing ?? LIVE;
      const by = { name: "Walter", at: new Date().toISOString() };
      const standing = {
        pause: { ...fakePause(["person"]), by },
        resume: LIVE,
        archive: { ...ARCHIVED, by },
        restore: now.reasons.length > 0 ? fakePause(now.reasons) : LIVE,
      }[act];
      if (listed) listed.listed = { ...listed.listed, standing };
      if (opened) Object.assign(opened, { standing, seen: `v1.${act}` });
      return structuredClone(standing);
    },
    remove: async (orgId, app) => {
      log("workspaceApps.remove", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      const listed = managed();
      const at = listed.findIndex((one) => one.app.id === app);
      const [gone] = at < 0 ? [] : listed.splice(at, 1);
      return { notLoggedOut: gone?.notLoggedOut ?? [] };
    },
    decideAccountChanges: async (orgId, app, account, act) => {
      log("workspaceApps.decideAccountChanges", orgId, app, account, act);
      const refused = refusal();
      if (refused) throw refused;
      const count = activity().changes?.count ?? 0;
      activity().changes = undefined;
      return count;
    },
    resumeMessages: async (orgId, app) => {
      log("workspaceApps.resumeMessages", orgId, app);
      const refused = refusal();
      if (refused) throw refused;
      Object.assign(activity(), { messages: undefined, lost: [] });
    },
    tools: async (orgId, app) => {
      log("workspaceApps.tools", orgId, app);
      const {
        tables: _,
        files: _files,
        folders: _in,
        deleted: _gone,
        usage: _usage,
        listed: __,
        others: ___,
        notLoggedOut: _held,
        ...tools
      } = toolsOf(app);
      return structuredClone(tools);
    },
    tables: async (orgId, app) => {
      log("workspaceApps.tables", orgId, app);
      const { app: about, tables = [], files = { count: 0, bytes: 0 }, folders = [] } = toolsOf(app);
      return structuredClone({ app: about, tables, files: { ...files, folders: folders.length > 0 } });
    },
    folders: async (orgId, app, at) => {
      log("workspaceApps.folders", orgId, app, at);
      const inside = at.in ?? "";
      const under = (toolsOf(app).folders ?? []).flatMap((folder) =>
        folder.startsWith(inside) && folder !== inside ? [folder.slice(0, folder.indexOf("/", inside.length) + 1)] : [],
      );
      return paged([...new Set(under)].sort(), at.after, "folders", 100);
    },
    deletedFiles: async (orgId, app, { find = "", after }) => {
      log("workspaceApps.deletedFiles", orgId, app, { find, after });
      const { app: about, deleted = [] } = toolsOf(app);
      const found = deleted.filter(({ path }) => path.toLowerCase().includes(find.toLowerCase()));
      return structuredClone({
        ...{ app: about, asOf: new Date().toISOString(), count: found.length },
        ...paged(found, after, "files", 50),
      });
    },
    restoreFiles: async (orgId, app, which) => {
      log("workspaceApps.restoreFiles", orgId, app, which);
      const refused = refusal();
      if (refused) throw refused;
      const found = toolsOf(app);
      const goes = (file: WorkspaceAppDeletedFile) =>
        "id" in which ? file.id === which.id : file.path.toLowerCase().includes(which.find.toLowerCase());
      const back = (found.deleted ?? []).filter(goes);
      if ("id" in which && back.length === 0) throw new ApiError(404, "workspace_app.file_gone", "Gone");
      found.deleted = found.deleted?.filter((file) => !goes(file));
      const { count = 0, bytes = 0 } = found.files ?? {};
      found.files = { count: count + back.length, bytes: bytes + back.reduce((sum, { size }) => sum + size, 0) };
      return { restored: back.length, numbered: 0, path: "id" in which ? (back[0]?.path ?? null) : null, left: 0 };
    },
    usage: async (orgId, app) => {
      log("workspaceApps.usage", orgId, app);
      return structuredClone(fakeAppUsage(toolsOf(app).usage));
    },
    usageOfAll: async (orgId) => {
      log("workspaceApps.usageOfAll", orgId);
      return structuredClone(used());
    },
    decideTool: async (orgId, app, tool, decision) => {
      log("workspaceApps.decideTool", orgId, app, tool, decision);
      const refused = refusal();
      if (refused) throw refused;
      const found = toolsOf(app);
      found.tools = found.tools.map((one) =>
        one.tool === tool
          ? {
              ...one,
              offered: decision.offered,
              choice: decision.approval ?? one.choice,
              agents: decision.offered ? one.agents : { count: 0, ids: [] },
            }
          : one,
      );
      return structuredClone(found);
    },
    kitFile: async (path) => {
      log("workspaceApps.kitFile", path);
      return path.endsWith(".js") ? KIT : "body { font: 16px sans-serif; margin: 24px; }";
    },
  };
}
