// PROTOTYPE, throwaway: never merged. Made-up workspace apps and what one person, Ana Prado, lent each of them.
import type { IconName } from "@agenteschat/ui";

export const ANA = { name: "Ana Prado", email: "ana@example.com", user: "ana" };

/** How far a lent view or an account goes: only while the person is behind the call, or also without them. */
export type Level = "use" | "away";
export const LEVELS: { value: Level; label: string }[] = [
  { value: "use", label: "While I use it" },
  { value: "away", label: "Also when I'm away" },
];
export const LEVEL_WORDS: Record<Level, string> = {
  use: "It reads as you only during something you asked it for.",
  away: "Also from its schedules and background work, and it hears new messages in your channels.",
};
export const LEVEL_WORDS_ACCOUNT: Record<Level, string> = {
  use: "It is used only during something you asked the app for.",
  away: "It is also used from the app's schedules and background work.",
};
/** What a level is called on a row that only says it. */
export const LEVEL_SAID: Record<Level, string> = { use: "While you use it", away: "Also when you're away" };

export type Since = "now" | "history";
export const SINCES: { value: Since; label: string }[] = [
  { value: "now", label: "From now on" },
  { value: "history", label: "With its history" },
];
export const SINCE_SAID: Record<Since, string> = { now: "From now on", history: "With its history" };

export const NOTIFY: { value: "on" | "muted"; label: string }[] = [
  { value: "on", label: "On" },
  { value: "muted", label: "Muted" },
];

export const READS = "The channels you are in, and the files, wiki pages and tasks you may see.";
export const NEVER = "Never direct conversations, never confidential threads.";
export const KEEPS = "It may keep what it reads where its other users can see it.";
export const COPIES = "Copies may remain after you take it back.";
export const ENDS = "It ends when you take it back, leave this app's audience or leave the workspace.";
export const MUTE_WORDS =
  "Stops its pushes and banners and hides its unread count. Your inbox keeps everything, and what waits on you still counts in red.";

export type AppFace = { id: string; name: string; color: string };
export const WHATSAPP: AppFace = { id: "whatsapp", name: "WhatsApp inbox", color: "green" };

// ---------------------------------------------------------------------------------------------------------------
// The ask: what an app wants of a person, one piece a row
// ---------------------------------------------------------------------------------------------------------------

export type PieceKind = "view" | "account" | "notify";
export const PIECE_GROUPS: Record<PieceKind, string> = {
  view: "Your view",
  account: "Your accounts",
  notify: "Notifications",
};

export type Piece = {
  id: string;
  kind: PieceKind;
  title: string;
  /** What it is, in the sentence a sheet leads with (variant B). */
  need: string;
  words: string[];
  /** What to know before saying yes. */
  warn?: string[];
  /** The addresses an account goes to. */
  hosts?: string[];
  /** The official mark of whose account it is. */
  mark?: string;
  /** The app may send it to any address: the piece starts unticked. */
  anywhere?: boolean;
};

const viewPiece: Piece = {
  id: "view",
  kind: "view",
  title: "Read the workspace as you",
  need: "To show your channels here, WhatsApp inbox needs to read them as you",
  words: [READS, NEVER],
  warn: [KEEPS, COPIES],
};
const googlePiece: Piece = {
  id: "google",
  kind: "account",
  title: "Use your Google Calendar",
  need: "To show your day here, WhatsApp inbox needs your Google Calendar",
  words: ["Your own account, not the workspace's. agentes.chat keeps the sign-in and the app never sees it."],
  hosts: ["calendar.googleapis.com", "oauth2.googleapis.com"],
  mark: "googlecalendar",
};
const notifyPiece: Piece = {
  id: "notify",
  kind: "notify",
  title: "It can notify you",
  need: "WhatsApp inbox can notify you",
  words: ["Pushes, banners and an unread count. Muted, your inbox still keeps everything."],
};

export const LONG_NAME =
  "Atendimento integrado de pacientes por WhatsApp, e-mail, telefone e portal do convênio (matriz)";
export const LONG_HOST = "calendar-sync.internal-gateway.southamerica-east1.production.clinic-network.example.com";

const worstPieces: Piece[] = [
  {
    ...viewPiece,
    need: `To show your channels here, ${LONG_NAME} needs to read them as you`,
    words: [`${READS} You are in 180 channels.`, NEVER],
  },
  { ...googlePiece, hosts: ["calendar.googleapis.com", "oauth2.googleapis.com", LONG_HOST] },
  {
    id: "drive",
    kind: "account",
    title: "Use your Google Drive",
    need: "",
    words: ["Your own account. The app never sees the sign-in."],
    hosts: ["www.googleapis.com"],
    mark: "googledrive",
  },
  {
    id: "gmail",
    kind: "account",
    title: "Use your Gmail",
    need: "",
    words: ["Your own account. The app never sees the sign-in."],
    hosts: ["gmail.googleapis.com"],
    mark: "gmail",
  },
  {
    id: "notion",
    kind: "account",
    title: "Use your Notion",
    need: "",
    words: ["Your own account. The app never sees the sign-in."],
    warn: ["This app may send it to any address. An administrator approved that."],
    mark: "notion",
    anywhere: true,
  },
  {
    id: "sheets",
    kind: "account",
    title: "Use your Google Sheets",
    need: "",
    words: ["Your own account. The app never sees the sign-in."],
    hosts: ["sheets.googleapis.com"],
    mark: "googlesheets",
  },
  {
    id: "docs",
    kind: "account",
    title: "Use your Google Docs",
    need: "",
    words: ["Your own account. The app never sees the sign-in."],
    hosts: ["docs.googleapis.com"],
    mark: "googledocs",
  },
  notifyPiece,
];

export type DataSet = "none" | "few" | "forty" | "worst";
export const DATA_SETS: { value: DataSet; label: string }[] = [
  { value: "none", label: "Nothing" },
  { value: "few", label: "A few" },
  { value: "forty", label: "Forty apps" },
  { value: "worst", label: "Worst case" },
];

export type Ask = { app: AppFace; version: number; by: string; owner: string; pieces: Piece[] };
export const askOf = (set: DataSet): Ask =>
  set === "worst"
    ? {
        app: { ...WHATSAPP, name: LONG_NAME, color: "rose" },
        version: 1284,
        by: "Ada",
        owner: "Maria Eduarda Albuquerque Vasconcelos de Sá",
        pieces: worstPieces,
      }
    : set === "none"
      ? { app: WHATSAPP, version: 8, by: "Ada", owner: "Marina Costa", pieces: [viewPiece] }
      : { app: WHATSAPP, version: 8, by: "Ada", owner: "Marina Costa", pieces: [viewPiece, googlePiece, notifyPiece] };

/** The pieces a person says yes or no to: notifications are on unless muted, never asked. */
export const asked = (ask: Ask) => ask.pieces.filter((x) => x.kind !== "notify");

// ---------------------------------------------------------------------------------------------------------------
// What an app holds of the person
// ---------------------------------------------------------------------------------------------------------------

export type AccountState = "ok" | "reconnect" | "newhost";
export type Account = {
  id: string;
  /** Whose account, as its maker calls it. */
  name: string;
  mark: string;
  address: string;
  level: Level;
  hosts: string[];
  /** Hosts a new version adds: the account does not go there until the person agrees. */
  adds?: string[];
  addedBy?: number;
  state: AccountState;
  since: string;
};
export type View = { level: Level; since: Since; when: string; channels: number };
export type Held = {
  app: AppFace;
  owner: string;
  /** The app is paused by who manages it, or the person no longer has access to it. */
  state: "live" | "paused" | "left";
  view?: View;
  /** A view the person took back, or that ended with their access. */
  ended?: { how: "taken" | "left"; when: string };
  accounts: Account[];
  muted: boolean;
  /** The last time it opened a browser on the person's computer. */
  browser?: string;
  reads: number;
  lastRead?: string;
};

export type PersonState = "asked" | "lent" | "away" | "taken" | "reconnect" | "newhost" | "muted" | "paused" | "left";
export const PERSON_STATES: { value: PersonState; label: string }[] = [
  { value: "asked", label: "Nothing granted yet" },
  { value: "lent", label: "Lent while I use it" },
  { value: "away", label: "Lent also when away, with history" },
  { value: "taken", label: "View taken back" },
  { value: "reconnect", label: "Account needs reconnect" },
  { value: "newhost", label: "New address to agree to" },
  { value: "muted", label: "Muted" },
  { value: "paused", label: "App paused" },
  { value: "left", label: "No access any more" },
];

const google = (level: Level, state: AccountState = "ok"): Account => ({
  id: "google",
  name: "Google Calendar",
  mark: "googlecalendar",
  address: ANA.email,
  level,
  hosts: ["calendar.googleapis.com", "oauth2.googleapis.com"],
  adds: state === "newhost" ? ["people.googleapis.com"] : undefined,
  addedBy: state === "newhost" ? 9 : undefined,
  state,
  since: "2 December",
});

/** WhatsApp inbox as Ana holds it in each state. */
export const whatsappOf = (state: PersonState, app: AppFace = WHATSAPP): Held => {
  const base: Held = {
    app,
    owner: "Marina Costa",
    state: "live",
    view: { level: "use", since: "now", when: "2 December", channels: 12 },
    accounts: [google("use")],
    muted: false,
    browser: "Yesterday, 4:40 PM",
    reads: 214,
    lastRead: "12 min ago",
  };
  if (state === "asked")
    return { ...base, view: undefined, accounts: [], browser: undefined, reads: 0, lastRead: undefined };
  if (state === "away")
    return {
      ...base,
      view: { level: "away", since: "history", when: "2 December", channels: 12 },
      accounts: [google("away")],
      reads: 1318,
      lastRead: "2 min ago",
    };
  if (state === "taken")
    return { ...base, view: undefined, ended: { how: "taken", when: "today at 9:20 AM" }, lastRead: "Today, 9:12 AM" };
  if (state === "reconnect") return { ...base, accounts: [google("use", "reconnect")] };
  if (state === "newhost") return { ...base, accounts: [google("use", "newhost")] };
  if (state === "muted") return { ...base, muted: true };
  if (state === "paused") return { ...base, state: "paused" };
  if (state === "left")
    return {
      ...base,
      state: "left",
      view: undefined,
      ended: { how: "left", when: "3 December" },
      accounts: [],
      browser: undefined,
      lastRead: "3 December",
    };
  return base;
};

const few = (state: PersonState): Held[] => [
  whatsappOf(state),
  {
    app: { id: "stock", name: "Stock count", color: "teal" },
    owner: "Tiago Nunes",
    state: "live",
    view: { level: "away", since: "now", when: "18 November", channels: 12 },
    accounts: [],
    muted: false,
    browser: "Today, 9:14 AM",
    reads: 96,
    lastRead: "1 h ago",
  },
  {
    app: { id: "shifts", name: "Shift swaps", color: "amber" },
    owner: "Tiago Nunes",
    state: "live",
    accounts: [
      {
        id: "notion",
        name: "Notion",
        mark: "notion",
        address: ANA.email,
        level: "use",
        hosts: ["api.notion.com"],
        state: "ok",
        since: "30 October",
      },
    ],
    muted: true,
    reads: 0,
  },
  {
    app: { id: "clinic", name: "Clinic inbox", color: "indigo" },
    owner: "Marina Costa",
    state: "live",
    accounts: [],
    muted: false,
    reads: 0,
  },
  {
    app: { id: "brain", name: "Second brain", color: "violet" },
    owner: "Marina Costa",
    state: "live",
    accounts: [],
    muted: true,
    reads: 0,
  },
];

const NAMES = [
  "Appointment reminders",
  "Lab results",
  "Supplier orders",
  "Room booking",
  "Payroll check",
  "Patient survey",
  "Insurance claims",
  "Daily digest",
  "Recall list",
  "Price table",
  "Referral letters",
  "Stock alerts",
  "Cleaning roster",
  "Waiting list",
  "Vaccine fridge log",
  "Holiday planner",
  "Invoice follow-up",
  "Call-back queue",
  "Equipment service",
  "New patient intake",
  "Prescription renewals",
  "Front desk script",
  "Training tracker",
  "Complaints log",
  "Birthday notes",
  "Audit trail export",
  "Dental chart sync",
  "Consent forms",
  "Courier pickups",
  "X-ray requests",
  "Staff directory",
  "Meeting notes",
  "Marketing calendar",
  "Reviews monitor",
  "Petty cash",
];
const COLORS = ["green", "teal", "amber", "indigo", "violet", "rose", "graphite", "sky"];
const OWNERS = ["Marina Costa", "Tiago Nunes", "Rafael Lima", "Beatriz Souza"];

const filler = (n: number): Held[] =>
  NAMES.slice(0, n).map((name, i) => ({
    app: { id: `g${i}`, name, color: COLORS[i % COLORS.length] as string },
    owner: OWNERS[i % OWNERS.length] as string,
    state: "live",
    view:
      i % 3 === 0
        ? {
            level: i % 2 ? "away" : "use",
            since: i % 4 ? "now" : "history",
            when: `${(i % 27) + 1} November`,
            channels: 12,
          }
        : undefined,
    accounts:
      i % 5 === 1
        ? [
            {
              id: `a${i}`,
              name: "Google Drive",
              mark: "googledrive",
              address: ANA.email,
              level: "use",
              hosts: ["www.googleapis.com"],
              state: "ok",
              since: `${(i % 27) + 1} November`,
            },
          ]
        : [],
    muted: i % 4 === 2,
    reads: i % 3 === 0 ? 40 + i * 7 : 0,
    lastRead: i % 3 === 0 ? `${i + 1} h ago` : undefined,
  }));

const worst = (state: PersonState): Held[] => [
  {
    ...whatsappOf(state === "asked" ? "away" : state, { id: "whatsapp", name: LONG_NAME, color: "rose" }),
    owner: "Maria Eduarda Albuquerque Vasconcelos de Sá",
    view: { level: "away", since: "history", when: "2 December", channels: 180 },
    accounts: [
      { ...google("away", "reconnect"), hosts: ["calendar.googleapis.com", "oauth2.googleapis.com", LONG_HOST] },
      {
        id: "drive",
        name: "Google Drive",
        mark: "googledrive",
        address: "ana.prado.de.albuquerque.vasconcelos+clinic-network@example.com",
        level: "use",
        hosts: ["www.googleapis.com"],
        adds: [LONG_HOST],
        addedBy: 1284,
        state: "newhost",
        since: "2 December",
      },
    ],
    reads: 2000,
  },
  {
    app: { id: "x", name: "X", color: "indigo" },
    owner: "Li",
    state: "live",
    view: { level: "use", since: "now", when: "1 December", channels: 180 },
    accounts: [],
    muted: false,
    reads: 3,
    lastRead: "Yesterday",
  },
  {
    app: { id: "ar", name: "صندوق الوارد للعيادة والمواعيد", color: "teal" },
    owner: "Rafael Lima",
    state: "paused",
    view: { level: "away", since: "history", when: "9 November", channels: 180 },
    accounts: [],
    muted: true,
    reads: 512,
    lastRead: "5 December",
  },
  {
    app: { id: "ja", name: "受付ダッシュボードと予約リマインダー", color: "violet" },
    owner: "Tiago Nunes",
    state: "left",
    ended: { how: "left", when: "3 December" },
    accounts: [],
    muted: false,
    reads: 77,
    lastRead: "3 December",
  },
  {
    app: { id: "emoji", name: "🦷🦷🦷", color: "amber" },
    owner: "Tiago Nunes",
    state: "live",
    accounts: [
      {
        id: "n",
        name: "Notion",
        mark: "notion",
        address: ANA.email,
        level: "away",
        hosts: ["api.notion.com"],
        state: "reconnect",
        since: "30 October",
      },
    ],
    muted: false,
    browser: "Today, 9:14 AM",
    reads: 0,
  },
  {
    app: { id: "nospace", name: "Supercalifragilisticexpialidocious_inbox_v2_final_FINAL_really", color: "graphite" },
    owner: "Marina Costa",
    state: "live",
    accounts: [],
    muted: true,
    reads: 0,
  },
  ...filler(34),
];

export const heldOf = (set: DataSet, state: PersonState): Held[] =>
  set === "none" ? [] : set === "forty" ? [...few(state), ...filler(35)] : set === "worst" ? worst(state) : few(state);

/** Whether an app holds anything of the person, beyond being muted. */
export const holds = (h: Held) => Boolean(h.view) || h.accounts.length > 0 || Boolean(h.browser);
/** What on an app waits on the person. */
export const waitsOn = (h: Held) => h.accounts.filter((a) => a.state !== "ok").length;

// ---------------------------------------------------------------------------------------------------------------
// What an app read in the person's name
// ---------------------------------------------------------------------------------------------------------------

export type ReadKind = "channel" | "file" | "wiki" | "task";
export const READ_KINDS: Record<ReadKind, { icon: IconName; one: string; many: string }> = {
  channel: { icon: "channel", one: "Channel", many: "Channels" },
  file: { icon: "file", one: "File", many: "Files" },
  wiki: { icon: "book", one: "Wiki page", many: "Wiki" },
  task: { icon: "issue", one: "Task", many: "Tasks" },
};
export type ReadEntry = {
  id: string;
  app: AppFace;
  kind: ReadKind;
  place: string;
  /** What of the place: how many messages, the page, the file's part. */
  what: string;
  /** Whether the person was behind the call, or what ran without them. */
  how: string;
  away: boolean;
  day: string;
  time: string;
};

const PLACES: { kind: ReadKind; place: string; what: string }[] = [
  { kind: "channel", place: "#front-desk", what: "38 messages" },
  { kind: "file", place: "Price list 2026.xlsx", what: "The whole file" },
  { kind: "channel", place: "#support", what: "4 new messages" },
  { kind: "wiki", place: "How we answer patients", what: "The page" },
  { kind: "task", place: "Call back Mrs. Okafor about her invoice", what: "The task and its 6 comments" },
  { kind: "channel", place: "#general", what: "1 new message" },
  { kind: "file", place: "Opening hours.pdf", what: "Pages 1 to 3" },
  { kind: "wiki", place: "Insurance plans we take", what: "The page" },
  { kind: "task", place: "Order printer paper", what: "The task" },
  { kind: "channel", place: "#front-desk", what: "2 new messages" },
];
const WORST_PLACES: { kind: ReadKind; place: string; what: string }[] = [
  {
    kind: "channel",
    place: "#atendimento-convenios-reembolsos-e-autorizacoes-previas-urgentes-matriz-e-filiais",
    what: "1,284 messages, with its history",
  },
  {
    kind: "file",
    place: "Relatório_consolidado_de_atendimentos_por_convênio_e_unidade_2019-2026_FINAL_v12_revisado.xlsx",
    what: "The whole file",
  },
  { kind: "wiki", place: "قواعد الرد على المرضى", what: "The page" },
  { kind: "task", place: "予約のリマインダーを確認する", what: "The task and its 212 comments" },
  { kind: "channel", place: "#🦷", what: "1 new message" },
];
const DAYS = [
  "Today",
  "Yesterday",
  "Thursday, 10 December",
  "Wednesday, 9 December",
  "Tuesday, 8 December",
  "Monday, 7 December",
  "Friday, 4 December",
  "Thursday, 3 December",
];
const AWAY_HOW = [
  "While you were away · a new message there",
  "While you were away · schedule Morning digest",
  "While you were away · background work",
];

const two = (n: number) => String(n).padStart(2, "0");

/** A list of what an app read, newest first, the same for the same numbers. */
export const readsOf = (app: AppFace, n: number, away: boolean, rough = false): ReadEntry[] => {
  const places = rough ? [...WORST_PLACES, ...PLACES] : PLACES;
  const perDay = Math.max(3, Math.ceil(n / DAYS.length));
  return Array.from({ length: n }, (_, i) => {
    const p = places[(i * 7 + (i % 3)) % places.length] as (typeof PLACES)[number];
    const d = Math.min(DAYS.length - 1, Math.floor(i / perDay));
    const slot = i % perDay;
    // Today ends at 9:12 AM, the last read, the other days at 6:10 PM: each read a little earlier than the one above.
    const step = Math.max(1, Math.min(18, Math.floor((d === 0 ? 500 : 600) / perDay)));
    const mins = Math.max(1, (d === 0 ? 9 * 60 + 12 : 18 * 60 + 10) - slot * step);
    const h = Math.floor(mins / 60) % 24;
    const isAway = away && i % 3 !== 0;
    return {
      id: `${app.id}-${i}`,
      app,
      kind: p.kind,
      place: p.place,
      what: p.what,
      how: isAway ? (AWAY_HOW[i % AWAY_HOW.length] as string) : "While you used it",
      away: isAway,
      day: DAYS[d] as string,
      time: `${h % 12 === 0 ? 12 : h % 12}:${two(mins % 60)} ${h < 12 ? "AM" : "PM"}`,
    };
  });
};

/** Every app's reads in one list, as a timeline across apps shows them. */
export const timelineOf = (held: Held[], rough: boolean): ReadEntry[] => {
  const lists = held
    .filter((h) => h.reads > 0)
    .map((h) => readsOf(h.app, Math.min(h.reads, rough ? 400 : 24), h.view?.level === "away", rough));
  const out: ReadEntry[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (const day of DAYS)
    for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]?.day === day) out.push(l[i] as ReadEntry);
  return out;
};

// ---------------------------------------------------------------------------------------------------------------
// Drawn once: a channel's apps, a file's access, a computer's apps
// ---------------------------------------------------------------------------------------------------------------

export type ChannelApp = { app: AppFace; lines: string[] };
export const channelApps = (set: DataSet, state: PersonState): ChannelApp[] => {
  if (set === "none") return [];
  const whats: ChannelApp = {
    app: set === "worst" ? { ...WHATSAPP, name: LONG_NAME, color: "rose" } : WHATSAPP,
    // A view lent "While I use it" shows nothing here: only the posting is said.
    lines:
      state === "away" || set === "worst" ? ["Posts here", `Reads as ${ANA.name}, also while away`] : ["Posts here"],
  };
  const rest: ChannelApp[] = [
    { app: { id: "clinic", name: "Clinic inbox", color: "indigo" }, lines: ["Reads this channel", "Posts here"] },
    { app: { id: "stock", name: "Stock count", color: "teal" }, lines: ["Reads as Tiago Nunes, also while away"] },
  ];
  if (set === "few") return [whats, ...rest];
  const more: ChannelApp[] = [
    {
      app: { id: "x", name: "X", color: "indigo" },
      lines: ["Reads as Maria Eduarda Albuquerque Vasconcelos de Sá, also while away", "Reads as Li, also while away"],
    },
    { app: { id: "ar", name: "صندوق الوارد للعيادة والمواعيد", color: "teal" }, lines: ["Reads this channel"] },
    { app: { id: "ja", name: "受付ダッシュボードと予約リマインダー", color: "violet" }, lines: ["Posts here"] },
    { app: { id: "emoji", name: "🦷🦷🦷", color: "amber" }, lines: ["Reads as Rafael Lima, also while away"] },
  ];
  const many = filler(set === "worst" ? 8 : 37).map(
    (h, i): ChannelApp => ({ app: h.app, lines: [i % 2 ? "Posts here" : "Reads this channel"] }),
  );
  return set === "worst" ? [whats, ...more, ...rest, ...many] : [whats, ...rest, ...many];
};

export const FILE = {
  name: "Price list 2026.xlsx",
  worst: "Relatório_consolidado_de_atendimentos_por_convênio_e_unidade_2019-2026_FINAL_v12_revisado.xlsx",
};

export type ComputerApp = { app: AppFace; last: string };
export const computerApps = (set: DataSet): ComputerApp[] =>
  set === "none"
    ? []
    : heldOf(set, "lent")
        .filter((h) => h.browser)
        .map((h) => ({ app: h.app, last: h.browser as string }))
        .concat(
          set === "forty" || set === "worst"
            ? filler(9).map((h, i) => ({ app: h.app, last: `${i + 2} December` }))
            : [],
        );
