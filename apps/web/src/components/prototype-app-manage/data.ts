// PROTOTYPE, throwaway: never merged. Made-up workspace apps, what they ask to reach and what they hold.
import type { IconName } from "@agenteschat/ui";

/** A piece of Reach: one thing an app may touch outside itself. */
export type Kind = "account" | "address" | "webhook" | "tools" | "post" | "read" | "agent" | "browser" | "notify" | "lend";

/** The heading a kind goes under once a request is long, and how a summary counts it. */
export const KINDS: Record<Kind, { group: string; icon: IconName; one: string; many: string }> = {
  account: { group: "Accounts", icon: "key", one: "account", many: "accounts" },
  address: { group: "Outside addresses", icon: "globe", one: "outside address", many: "outside addresses" },
  webhook: { group: "Calls from outside", icon: "bolt", one: "webhook", many: "webhooks" },
  tools: { group: "Tools for agents", icon: "plug", one: "tool for agents", many: "tools for agents" },
  post: { group: "Channels", icon: "channel", one: "channel to post in", many: "channels to post in" },
  read: { group: "Channels", icon: "eye", one: "place to read", many: "places to read" },
  agent: { group: "Agents", icon: "agent", one: "agent to give work to", many: "agents to give work to" },
  browser: { group: "Computers", icon: "computer", one: "browser", many: "browsers" },
  notify: { group: "People", icon: "bell", one: "way to notify people", many: "ways to notify people" },
  lend: { group: "People", icon: "audiencePeople", one: "ask to a person", many: "asks to a person" },
};

export type Choice = { label: string; as: "segmented" | "select"; options: { value: string; label: string }[]; value: string };
export type ToolKind = "reads" | "acts" | "changes";
export const TOOL_WORDS: Record<ToolKind, string> = {
  reads: "only reads",
  acts: "acts outside the workspace",
  changes: "changes the app's own data",
};
export type Tool = { name: string; kind: ToolKind };

export type Piece = {
  id: string;
  kind: Kind;
  /** What it is, in one short line. */
  title: string;
  /** The rest of the plain words. */
  words?: string;
  /** What to know before saying yes. */
  warn?: string;
  /** The one that starts unticked: it reaches far more than the rest. */
  loud?: boolean;
  choice?: Choice;
  tools?: Tool[];
};

export type AppFace = { name: string; color: string };
export type Ask = {
  id: string;
  app: AppFace;
  /** The version that asks. */
  version: number;
  why: string;
  pieces: Piece[];
};

export const CLINIC: AppFace = { name: "Clinic inbox", color: "green" };

const CHANNELS = [
  { value: "support", label: "#support" },
  { value: "front-desk", label: "#front-desk" },
  { value: "general", label: "#general" },
];
const SINCE: Choice = {
  label: "How far back",
  as: "segmented",
  options: [
    { value: "now", label: "From now on" },
    { value: "history", label: "With its history" },
  ],
  value: "now",
};

const TOOLS: Tool[] = [
  { name: "find_conversation", kind: "reads" },
  { name: "send_reply", kind: "acts" },
  { name: "close_conversation", kind: "changes" },
];

const account: Piece = {
  id: "account",
  kind: "account",
  title: "Use a WhatsApp Business account",
  words: "The workspace's. agentes.chat keeps the token and the app never sees it.",
  choice: {
    label: "When to connect",
    as: "segmented",
    options: [
      { value: "now", label: "Connect now" },
      { value: "later", label: "Later" },
    ],
    value: "now",
  },
};
const graph: Piece = {
  id: "graph",
  kind: "address",
  title: "Call graph.facebook.com with that account",
  words: "No other address gets the account.",
};
const webhook: Piece = {
  id: "webhook",
  kind: "webhook",
  title: "Receive calls from outside at an address of its own",
  words: "Signed by Meta, anything unsigned is refused.",
};
const tools: Piece = {
  id: "tools",
  kind: "tools",
  title: "Offer 3 tools to agents",
  words: "Agents who can use the app may call them.",
  tools: TOOLS,
};
const post: Piece = {
  id: "post",
  kind: "post",
  title: "Post in a channel as the app",
  words: "Its messages carry the app's name, never a person's.",
  choice: { label: "Channel", as: "select", options: CHANNELS, value: "support" },
};
const read: Piece = {
  id: "read",
  kind: "read",
  title: "Read #support",
  warn: "Everyone who can use the app may see what it shows from this private channel. Copies may remain after you take it back.",
  choice: SINCE,
};
const anySite: Piece = {
  id: "any-site",
  kind: "address",
  title: "Fetch any public site, with no credentials",
  warn: "Any site means any site. Whatever the app holds could be sent there.",
  loud: true,
};
const ada: Piece = {
  id: "ada",
  kind: "agent",
  title: "Give work to Ada, who may act",
  words: "Up to 10% of Ada's monthly budget.",
};
const browser: Piece = {
  id: "browser",
  kind: "browser",
  title: "Use a browser on portal.example.gov",
  words: "It is a full browser. Only the page's own address is checked.",
  choice: {
    label: "Computer",
    as: "select",
    options: [
      { value: "office", label: "Office server" },
      { value: "front", label: "Front desk Mac" },
    ],
    value: "office",
  },
};
const notify: Piece = {
  id: "notify",
  kind: "notify",
  title: "Notify people who use the app",
  words: "A notice in their inbox, in the app's name.",
};
const lend: Piece = {
  id: "lend",
  kind: "lend",
  title: "Ask a person to lend their view",
  words: "For one task the app sees what that person can see. They are asked each time.",
};

const few: Piece[] = [account, graph, webhook, tools, post];

const twenty: Piece[] = [
  account,
  {
    id: "sheets",
    kind: "account",
    title: "Use a Google account",
    words: "Marina Costa's own. agentes.chat keeps the token and the app never sees it.",
    choice: account.choice,
  },
  graph,
  { id: "sheets-api", kind: "address", title: "Call sheets.googleapis.com with the Google account" },
  { id: "media", kind: "address", title: "Call lookaside.fbsbx.com with the WhatsApp account", words: "Where Meta keeps voice notes and pictures." },
  { id: "status", kind: "address", title: "Fetch status.example.com, with no credentials" },
  { id: "holidays", kind: "address", title: "Fetch holidays.example.org, with no credentials" },
  { id: "maps", kind: "address", title: "Fetch maps.example.net, with no credentials" },
  anySite,
  webhook,
  {
    id: "webhook-receipts",
    kind: "webhook",
    title: "Receive delivery receipts at a second address",
    words: "Signed by Meta, anything unsigned is refused.",
  },
  tools,
  post,
  {
    id: "post-desk",
    kind: "post",
    title: "Post in a second channel as the app",
    choice: { label: "Channel", as: "select", options: CHANNELS, value: "front-desk" },
  },
  read,
  {
    id: "read-desk",
    kind: "read",
    title: "Read #front-desk",
    warn: "Everyone who can use the app may see what it shows from this channel. Copies may remain after you take it back.",
    choice: { ...SINCE, value: "history" },
  },
  ada,
  browser,
  notify,
  lend,
];

export const LONG_NAME = "Patient intake, reminders, rescheduling and no-show follow-up for all four clinic locations";
export const LONG_HOST = "very-long-subdomain.api.production.eu-west-3.internal-gateway.example-corporation.com:8443";

const worst: Piece[] = [
  {
    id: "w-account",
    kind: "account",
    title: "Use the account 🦷 Sorriso & Família 🦷 WhatsApp Business (matriz e filiais)",
    words: "The workspace's. agentes.chat keeps the token and the app never sees it.",
    choice: account.choice,
  },
  { id: "w-host", kind: "address", title: `Call ${LONG_HOST} with that account`, words: "No other address gets the account." },
  {
    id: "w-post",
    kind: "post",
    title: "Post in a channel as the app",
    choice: {
      label: "Channel",
      as: "select",
      options: [
        { value: "ar", label: "#الدعم-الفني-للعملاء-والمواعيد" },
        { value: "ja", label: "#サポート窓口-予約変更-キャンセル受付" },
      ],
      value: "ar",
    },
  },
  {
    id: "w-read",
    kind: "read",
    title: "Read #サポート窓口-予約変更-キャンセル受付",
    warn: "Everyone who can use the app may see what it shows from this private channel. Copies may remain after you take it back.",
    choice: SINCE,
  },
  {
    id: "w-tools",
    kind: "tools",
    title: "Offer 3 tools to agents",
    tools: [
      { name: "find_conversation_by_patient_phone_or_national_id_or_booking_reference", kind: "reads" },
      { name: "s", kind: "acts" },
      { name: "close_conversation", kind: "changes" },
    ],
  },
  anySite,
];

export type AskSet = "one" | "few" | "twenty" | "worst" | "stale" | "done";
export const ASK_SETS: { value: AskSet; label: string }[] = [
  { value: "one", label: "One thing" },
  { value: "few", label: "Five things" },
  { value: "twenty", label: "Twenty things" },
  { value: "worst", label: "Worst case" },
  { value: "stale", label: "Out of date" },
  { value: "done", label: "Decided" },
];

const WHY = "Version 8 answers patients on WhatsApp. It cannot reach these yet.";

export function asksOf(set: AskSet): Ask[] {
  if (set === "one") return [{ id: "one", app: CLINIC, version: 8, why: "Version 8 shows the last messages from #support beside each patient.", pieces: [read] }];
  if (set === "twenty") return [{ id: "twenty", app: CLINIC, version: 8, why: WHY, pieces: twenty }];
  if (set === "worst")
    return [
      { id: "worst", app: { name: LONG_NAME, color: "rose" }, version: 8, why: WHY, pieces: worst },
      { id: "worst-x", app: { name: "X", color: "indigo" }, version: 2, why: "X keeps a count in a sheet.", pieces: [{ ...graph, id: "x-host", title: "Fetch x.example.com, with no credentials", words: undefined }] },
    ];
  return [{ id: set, app: CLINIC, version: 8, why: WHY, pieces: few }];
}

/** "1 account · 2 outside addresses · 3 tools for agents", in the order the kinds are listed. */
export function summaryOf(pieces: Piece[]): string[] {
  const out: string[] = [];
  for (const kind of Object.keys(KINDS) as Kind[]) {
    const of = pieces.filter((p) => p.kind === kind);
    const n = kind === "tools" ? of.reduce((sum, p) => sum + (p.tools?.length ?? 0), 0) : of.length;
    if (n > 0) out.push(`${n} ${n === 1 ? KINDS[kind].one : KINDS[kind].many}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The list of every app
// ---------------------------------------------------------------------------------------------------------------

export type AppState = "live" | "draft" | "paused" | "archived";
export type AppRow = AppFace & {
  id: string;
  owner: string;
  state: AppState;
  /** Why it is paused, and who paused it. */
  why?: string;
  reach: string;
  version: number;
};
export type AppSet = "few" | "forty" | "worst";
export const APP_SETS: { value: AppSet; label: string }[] = [
  { value: "few", label: "Six apps" },
  { value: "forty", label: "Forty apps" },
  { value: "worst", label: "Worst case" },
];

const fewApps: AppRow[] = [
  { id: "clinic", ...CLINIC, owner: "Marina Costa", state: "live", reach: "1 account · 2 outside addresses · 3 tools for agents", version: 7 },
  {
    id: "filings",
    name: "Monthly filings",
    color: "indigo",
    owner: "Rafael Lima",
    state: "paused",
    why: "Paused by Rafael Lima. Its browser kept failing on the portal.",
    reach: "1 browser · 1 outside address · 2 tools for agents",
    version: 12,
  },
  { id: "brain", name: "Second brain", color: "violet", owner: "Marina Costa", state: "draft", reach: "Reaches nothing yet", version: 1 },
  { id: "shifts", name: "Shift swaps", color: "amber", owner: "Tiago Nunes", state: "live", reach: "1 channel to post in · 1 way to notify people", version: 3 },
  { id: "stock", name: "Stock count", color: "teal", owner: "Tiago Nunes", state: "live", reach: "1 account · 1 outside address", version: 5 },
  { id: "survey", name: "Old survey", color: "graphite", owner: "Marina Costa", state: "archived", reach: "1 outside address", version: 4 },
];

const COLORS = ["green", "indigo", "violet", "rose", "amber", "teal", "graphite"];
const NAMES = [
  "Delivery board",
  "Lab results",
  "Supplier prices",
  "Room booking",
  "Insurance claims",
  "Recall list",
  "Payroll check",
  "Waiting room",
  "Referral letters",
  "Equipment log",
  "Holiday planner",
  "Receipts",
  "Onboarding",
  "Price list",
  "Cleaning rota",
  "Feedback wall",
  "Newsletter",
  "Birthday cards",
  "Car pool",
  "Lost and found",
  "Training tracker",
  "Stock alerts",
  "Night calls",
  "Lunch orders",
  "Key register",
  "Visitor log",
  "Contracts",
  "Tax calendar",
  "Mileage",
  "Petty cash",
  "Patient forms",
  "Fridge temperatures",
  "Call backs",
  "Print queue",
];
const OWNERS = ["Marina Costa", "Rafael Lima", "Tiago Nunes", "Helena Duarte"];
const REACHES = [
  "Reaches nothing outside itself",
  "1 outside address",
  "1 account · 1 outside address · 2 tools for agents",
  "1 channel to post in",
  "2 tools for agents · 1 place to read",
];
const fortyApps: AppRow[] = [
  ...fewApps,
  ...NAMES.map((name, i): AppRow => {
    const state: AppState = i % 11 === 4 ? "paused" : i % 9 === 7 ? "draft" : i % 13 === 12 ? "archived" : "live";
    return {
      id: `g${i}`,
      name,
      color: COLORS[i % COLORS.length] as string,
      owner: OWNERS[i % OWNERS.length] as string,
      state,
      why: state === "paused" ? "Paused by agentes.chat. It went over its size limit." : undefined,
      reach: REACHES[i % REACHES.length] as string,
      version: 1 + ((i * 7) % 23),
    };
  }),
];

const worstApps: AppRow[] = [
  { id: "long", name: LONG_NAME, color: "rose", owner: "Maria Eduarda Albuquerque Vasconcelos de Sá", state: "live", reach: "12 accounts · 48 outside addresses · 3 webhooks · 126 tools for agents · 14 places to read · 2 browsers", version: 1284 },
  { id: "x", name: "X", color: "indigo", owner: "Li", state: "live", reach: "Reaches nothing outside itself", version: 2 },
  { id: "emoji", name: "🦷🦷🦷", color: "amber", owner: "Tiago Nunes", state: "draft", reach: "Reaches nothing yet", version: 1 },
  { id: "ar", name: "صندوق الوارد للعيادة والمواعيد", color: "teal", owner: "Rafael Lima", state: "live", reach: "1 account · 1 outside address", version: 9 },
  {
    id: "ja",
    name: "クリニック受付と予約変更の受信トレイ",
    color: "violet",
    owner: "Helena Duarte",
    state: "paused",
    why: `Paused by agentes.chat. It called ${LONG_HOST} more than 5,000 times in a minute.`,
    reach: "1 account · 1 outside address · 1 webhook",
    version: 31,
  },
  { id: "nospace", name: "Supercalifragilisticexpialidocious_inbox_v2_final_FINAL_really", color: "graphite", owner: "Marina Costa", state: "archived", reach: "1 outside address", version: 4 },
];

export const appsOf = (set: AppSet): AppRow[] => (set === "forty" ? fortyApps : set === "worst" ? worstApps : fewApps);

// ---------------------------------------------------------------------------------------------------------------
// One app, managed
// ---------------------------------------------------------------------------------------------------------------

/** What Clinic inbox may reach today. One piece is left over from an older version. */
export const REACH: (Piece & { unused?: boolean })[] = [
  account,
  graph,
  { id: "status", kind: "address", title: "Fetch status.example.com, with no credentials", unused: true },
  webhook,
  { ...post, title: "Post in #support as the app", choice: undefined },
  { id: "read", kind: "read", title: "Read #support, from now on", words: "Everyone who can use the app may see what it shows from this private channel." },
  ada,
  { ...browser, title: "Use a browser on the computer Office server, on portal.example.gov", choice: undefined },
  notify,
];

export const APP_TOOLS: (Tool & { offered: boolean; ask: "ask" | "never" })[] = [
  { name: "find_conversation", kind: "reads", offered: true, ask: "never" },
  { name: "send_reply", kind: "acts", offered: true, ask: "ask" },
  { name: "close_conversation", kind: "changes", offered: false, ask: "ask" },
];

export const VERSIONS = [
  { n: 8, by: "Ada for Marina Costa", when: "Today, 9:12", note: "Adds quick replies and a closing note.", live: false },
  { n: 7, by: "Ada for Marina Costa", when: "2 December", note: "Sends after-hours messages to the on-call list.", live: true },
  { n: 6, by: "Ada for Marina Costa", when: "28 November", note: "Shows who is typing.", live: false },
  { n: 5, by: "Marina Costa", when: "21 November", note: "Renames the tabs.", live: false },
];

export const RUNS = [
  { key: "running", label: "Running", n: 3 },
  { key: "sleeping", label: "Sleeping", n: 12 },
  { key: "waiting", label: "Waiting", n: 2 },
  { key: "halted", label: "Halted", n: 2 },
  { key: "done", label: "Done", n: 1284 },
] as const;

export const HALTED = [
  { id: "h1", what: "Send a reminder to a patient", when: "2 hours ago", why: "Meta refused the message template." },
  { id: "h2", what: "Copy new conversations", when: "Yesterday", why: "The WhatsApp account asked to sign in again." },
];

export const SCHEDULES = [
  { id: "s1", what: "Send appointment reminders", when: "Every day at 8:00", next: "Next tomorrow at 8:00", on: true, stopped: false },
  { id: "s2", what: "Copy new conversations", when: "Every 5 minutes", next: "Paused by agentes.chat after 5 failed firings", on: false, stopped: true },
];
export const HOOK = { what: "Messages from Meta", address: "https://apps.example.com/hooks/clinic-inbox/meta" };

export const TABLES = [
  { name: "messages", rows: "38,204", size: "41 MB" },
  { name: "conversations", rows: "2,418", size: "3.1 MB" },
  { name: "contacts", rows: "1,902", size: "0.8 MB" },
  { name: "templates", rows: "14", size: "12 KB" },
];

export type ManageState = "live" | "paused" | "archived" | "nobrowser" | "full";
export const MANAGE_STATES: { value: ManageState; label: string }[] = [
  { value: "live", label: "Live" },
  { value: "paused", label: "Paused" },
  { value: "archived", label: "Archived" },
  { value: "nobrowser", label: "No browser" },
  { value: "full", label: "Over its limit" },
];

/** People and roles for "Who can use it". */
export const PEOPLE = [
  { id: "marina", name: "Marina Costa", detail: "marina@example.com", group: "People" },
  { id: "rafael", name: "Rafael Lima", detail: "rafael@example.com", group: "People" },
  { id: "tiago", name: "Tiago Nunes", detail: "tiago@example.com", group: "People" },
  { id: "helena", name: "Helena Duarte", detail: "helena@example.com", group: "People" },
  { id: "front", name: "Front desk", detail: "Role · 4 people", group: "Roles" },
];
