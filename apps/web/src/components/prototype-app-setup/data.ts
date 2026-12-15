// PROTOTYPE, throwaway: never merged. Made-up data for the prototype of connecting an App account, reading a Version
// and moving a Package. Every name, number and address is invented.
import type { IconName } from "@agenteschat/ui";

// ---------------------------------------------------------------------------------------------------------------
// App accounts
// ---------------------------------------------------------------------------------------------------------------
/** `plain` and `readable` reach the app's code as they are; a `secret` never does; a `file` is a certificate. */
export type FieldKind = "plain" | "secret" | "readable" | "file" | "filepass";
export type AcctField = { key: string; label: string; kind: FieldKind; example?: string; group: string; typed?: string; vault?: string };
export type AcctKey = "meta" | "billing" | "portal" | "google";
export type Acct = {
  key: AcctKey;
  name: string;
  whose: string;
  hosts: string[];
  fields: AcctField[];
  many?: { word: string; example: string };
  oauth?: { service: string; scopes: string[] };
  as: string;
  check: string;
};

export const META: Acct = {
  key: "meta",
  name: "WhatsApp Business",
  whose: "The workspace's",
  hosts: ["graph.facebook.com"],
  fields: [{ key: "token", label: "Access token", kind: "secret", group: "Sign-in", typed: "••••••••••••••••••••" }],
  as: "Clínica Vida, number ending 0142",
  check: "GET graph.facebook.com/v21.0/me",
};

/** The account that tries to break the dialog: twelve fields of every kind. */
export const BILLING: Acct = {
  key: "billing",
  name: "Billing system",
  whose: "The workspace's",
  hosts: ["api.billing.example.com", "auth.billing.example.com"],
  fields: [
    { key: "tenant", label: "Tenant", kind: "plain", example: "e.g. clinica-vida", group: "Who you are", typed: "clinica-vida" },
    { key: "region", label: "Region", kind: "plain", example: "e.g. sa-east-1", group: "Who you are", typed: "sa-east-1" },
    { key: "unit", label: "Business unit for the outpatient and emergency departments", kind: "plain", group: "Who you are" },
    { key: "user", label: "User name", kind: "plain", group: "Sign-in", vault: "user name" },
    { key: "password", label: "Password", kind: "secret", group: "Sign-in", vault: "password" },
    { key: "otp", label: "One-time code seed", kind: "secret", group: "Sign-in", vault: "one-time code" },
    { key: "client", label: "Client id", kind: "plain", group: "Keys", typed: "cv-9f31c2" },
    { key: "secret", label: "Client secret", kind: "secret", group: "Keys", typed: "••••••••••••••••" },
    { key: "apikey", label: "API key", kind: "secret", group: "Keys" },
    { key: "hmac", label: "Signing key", kind: "readable", group: "Keys" },
    { key: "cert", label: "Certificate", kind: "file", group: "Certificate" },
    { key: "certpass", label: "Certificate password", kind: "filepass", group: "Certificate" },
  ],
  as: "Clínica Vida Ltda., tenant clinica-vida",
  check: "GET api.billing.example.com/v2/whoami",
};

export const PORTAL: Acct = {
  key: "portal",
  name: "Insurer portals",
  whose: "The workspace's, one per insurer",
  hosts: ["portal.insurers.example.com"],
  many: { word: "Insurer", example: "e.g. unimed-leste" },
  fields: [
    { key: "user", label: "User name", kind: "plain", group: "Sign-in", typed: "clinica.vida" },
    { key: "password", label: "Password", kind: "secret", group: "Sign-in", vault: "password" },
    { key: "cert", label: "Certificate", kind: "file", group: "Certificate" },
    { key: "certpass", label: "Certificate password", kind: "filepass", group: "Certificate" },
  ],
  as: "Clínica Vida Ltda., provider 448120",
  check: "GET portal.insurers.example.com/session",
};

export const GOOGLE: Acct = {
  key: "google",
  name: "Google Calendar",
  whose: "Your own",
  hosts: ["www.googleapis.com", "oauth2.googleapis.com"],
  oauth: { service: "Google", scopes: ["See and change the events on your calendars", "See your email address"] },
  fields: [
    { key: "client", label: "Client id", kind: "plain", group: "This server's Google client" },
    { key: "secret", label: "Client secret", kind: "secret", group: "This server's Google client" },
  ],
  as: "walter@example.com",
  check: "GET www.googleapis.com/oauth2/v3/userinfo",
};

export const ACCTS: Record<AcctKey, Acct> = { meta: META, billing: BILLING, portal: PORTAL, google: GOOGLE };

export const VAULT_ITEMS = [
  { id: "v1", name: "Billing system, service login", fills: ["user name", "password", "one-time code"], whose: "The team's" },
  { id: "v2", name: "Unimed Leste portal", fills: ["user name", "password"], whose: "The team's" },
  { id: "v3", name: "Old billing login (do not use) for the system we left in 2024 and keep for the auditors", fills: ["user name", "password"], whose: "Yours" },
];

export type Entry = { key: string; as: string; state: "ok" | "reconnect" | "none"; by: string; since: string; why?: string };
const INSURERS = ["Unimed Leste", "Amil", "Bradesco Saúde", "SulAmérica", "Hapvida", "NotreDame Intermédica", "Porto Seguro", "Cassi", "Geap", "Prevent Senior", "São Francisco", "Golden Cross"];
export const ENTRIES: Entry[] = [
  { key: "unimed-leste", as: "Clínica Vida Ltda., provider 448120", state: "reconnect", by: "Marina Costa", since: "3 Nov", why: "The certificate ran out on 12 Dec." },
  ...INSURERS.slice(1).map((n, i): Entry => ({ key: n.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, "-"), as: `Clínica Vida Ltda., provider ${448121 + i * 37}`, state: "ok", by: i % 3 ? "Marina Costa" : "Rafael Lima", since: `${3 + i} Nov` })),
  { key: "cooperativa-de-trabalho-medico-do-vale-do-rio-doce-e-regiao-metropolitana", as: "Clínica Vida Ltda., provider 9", state: "ok", by: "Bia Nunes", since: "1 Dec" },
];
export const ENTRY_TOTAL = 38;

// ---------------------------------------------------------------------------------------------------------------
// Places and counts
// ---------------------------------------------------------------------------------------------------------------
export type Place = { id: string; icon: IconName; name: string; private?: boolean; words: string; today: number; week: number; days: number[]; state?: "stopped" };
const wave = (base: number, seed: number) => Array.from({ length: 14 }, (_, i) => Math.max(0, Math.round(base * (0.55 + 0.45 * Math.sin(i * 0.9 + seed)) * (i % 7 > 4 ? 0.2 : 1))));
export const PLACES: Place[] = [
  { id: "support", icon: "channel", name: "#support", private: true, words: "Reads from now on, and posts", today: 214, week: 1902, days: wave(300, 1) },
  { id: "clients", icon: "drive", name: "Drive › Clients", private: true, words: "Reads the files in this folder", today: 38, week: 411, days: wave(70, 2) },
  { id: "tasks", icon: "check", name: "Tasks", words: "Reads the tasks you can see, changes only its own", today: 9, week: 61, days: wave(12, 3) },
  { id: "directory", icon: "person", name: "The directory", words: "Reads names and roles, never email addresses", today: 1204, week: 98211, days: wave(15000, 4) },
  { id: "finance", icon: "channel", name: "#finance", private: true, words: "Read it until it turned private on 12 Dec", today: 0, week: 87, days: [...wave(20, 5).slice(0, 11), 0, 0, 0], state: "stopped" },
];

// ---------------------------------------------------------------------------------------------------------------
// A Version
// ---------------------------------------------------------------------------------------------------------------
export type FileRow = { path: string; lines: number; change?: "added" | "changed" | "removed"; plus?: number; minus?: number };
const CHANGED: FileRow[] = [
  { path: "index.ts", lines: 412, change: "changed", plus: 38, minus: 9 },
  { path: "page.tsx", lines: 288, change: "changed", plus: 12, minus: 12 },
  { path: "package.json", lines: 21, change: "changed", plus: 1, minus: 0 },
  { path: "bun.lock", lines: 310, change: "changed", plus: 14, minus: 3 },
  { path: "lib/reminders/template.ts", lines: 96, change: "added", plus: 96, minus: 0 },
  { path: "lib/reminders/retry.ts", lines: 41, change: "added", plus: 41, minus: 0 },
  { path: "lib/reminders/send.ts", lines: 133, change: "changed", plus: 27, minus: 44 },
  { path: "lib/meta/client.ts", lines: 204, change: "changed", plus: 6, minus: 2 },
  { path: "lib/meta/status.ts", lines: 58, change: "added", plus: 58, minus: 0 },
  { path: "lib/insurers/a-very-long-folder-name-for-one-insurer/authorization-request-with-attachments.ts", lines: 177, change: "changed", plus: 3, minus: 3 },
  { path: "skills/answer-a-patient/SKILL.md", lines: 64, change: "changed", plus: 9, minus: 1 },
  { path: "lib/reminders/legacy-text.ts", lines: 0, change: "removed", plus: 0, minus: 88 },
];
const SAME: FileRow[] = [
  { path: "lib/meta/webhook.ts", lines: 149 },
  { path: "lib/meta/media.ts", lines: 87 },
  { path: "lib/inbox/assign.ts", lines: 120 },
  { path: "lib/inbox/close.ts", lines: 66 },
  { path: "lib/inbox/search.ts", lines: 211 },
  { path: "lib/whatsapp/listener.ts", lines: 318 },
  { path: "lib/whatsapp/pair.ts", lines: 142 },
  { path: "skills/answer-a-patient/tone.md", lines: 40 },
  { path: "skills/book-an-appointment/SKILL.md", lines: 71 },
  { path: "migrations/0001_conversations.sql", lines: 34 },
  { path: "migrations/0002_reminders.sql", lines: 18 },
  ...Array.from({ length: 378 }, (_, i): FileRow => ({ path: `lib/insurers/rules/rule-${String(i + 1).padStart(3, "0")}.ts`, lines: 20 + ((i * 37) % 180) })),
];
/** 400 files: 11 that differ from the live Version and still exist, 1 removed, 389 the same. */
export const FILES: FileRow[] = [...CHANGED, ...SAME];
export const FILE_TOTAL = FILES.filter((f) => f.change !== "removed").length;

export const BEFORE = `export async function sendReminder(ctx: Ctx, input: { appointment: string }) {
  const apt = await ctx.step("Read the appointment", () => readAppointment(ctx, input.appointment));
  const text = legacyText(apt);
  await ctx.step("Send the reminder", () =>
    meta(ctx).post("/messages", { to: apt.phone, type: "text", text: { body: text } }),
  );
  await ctx.step("Mark the appointment as reminded", () => markReminded(ctx, apt.id));
}`.split("\n");
export const AFTER = `export async function sendReminder(ctx: Ctx, input: { appointment: string }) {
  const apt = await ctx.step("Read the appointment", () => readAppointment(ctx, input.appointment));
  const template = await ctx.step("Pick the template", () => pickTemplate(ctx, apt));
  await ctx.step("Send the reminder", { retries: 4, backoff: "30s" }, () =>
    meta(ctx).post("/messages", { to: apt.phone, type: "template", template }),
  );
  await ctx.step("Mark the appointment as reminded", () => markReminded(ctx, apt.id));
  await ctx.waitFor("patient.answered", { key: apt.id, timeout: "2d" });
}`.split("\n");
export const NEW_FILE = `import type { Ctx } from "../../index";

/** Asks Meta whether it is slow before a batch of reminders goes out. */
export async function metaIsSlow(ctx: Ctx): Promise<boolean> {
  const res = await ctx.fetch("https://status.example.com/v1/whatsapp");
  if (!res.ok) return false;
  const body = (await res.json()) as { latencyMs: number };
  return body.latencyMs > 2000;
}`.split("\n");

export const WORDED = [
  { icon: "globe" as IconName, text: "Asks for one new thing: to call status.example.com, with no account.", loud: true },
  { icon: "layers" as IconName, text: "3 executions are running on version 7. They stay on it unless you move them." },
  { icon: "database" as IconName, text: "Adds the column template to the table reminders. Going back does not remove it." },
  { icon: "plug" as IconName, text: "The Listener WhatsApp device restarts: its 4 numbers close their connection and open it again." },
  { icon: "clock" as IconName, text: "Schedules and the webhook's address stay as they are." },
];

export type Need = { name: string; kind: string; icon: IconName; bound?: string; note?: string };
export const NEEDS: Need[] = [
  { name: "reminders", kind: "A channel to post in", icon: "channel", bound: "#lembretes" },
  { name: "support", kind: "A channel to read", icon: "channel", bound: "#support" },
  { name: "triage", kind: "An agent to give work to", icon: "agent", bound: "Ada" },
  { name: "clients", kind: "A folder to read", icon: "drive", bound: "Drive › Clients" },
  { name: "browser", kind: "A computer with a browser", icon: "computer", bound: "Office server" },
  { name: "handoff", kind: "Who is asked to take a browser over", icon: "person", bound: "#recepção" },
  { name: "escalation", kind: "An agent to give work to", icon: "agent", note: "New in this version" },
];

export const TOLD = {
  description:
    "The clinic's WhatsApp inbox. Find a conversation by patient or phone, send a reply in the patient's language, close a conversation when it is done. Reminders for appointments go out by themselves every morning.",
  tools: [
    { name: "find_conversation", kind: "Only reads", words: "Finds conversations by patient name, phone number or text. Returns the last 20 messages of each." },
    { name: "send_reply", kind: "Acts outside the workspace", words: "Sends one WhatsApp message to the patient of a conversation. Outside the 24 hours after their last message only a template is accepted.", changed: true },
    { name: "close_conversation", kind: "Changes the app's own data", words: "Marks a conversation as done, with a reason." },
  ],
  skills: [
    { name: "answer-a-patient", words: "How to answer a patient: tone, what never to promise, when to hand over to a person.", files: 2, changed: true },
    { name: "book-an-appointment", words: "The steps to book, move or cancel an appointment, and what to ask first.", files: 1 },
  ],
};

const PKG_NAMES = ["zod", "date-fns", "libphonenumber-js", "p-retry", "nanoid", "mime", "undici-types", "ky", "@whatsapp-example/baileys-like-library-with-a-very-long-scoped-name", "protobufjs", "long", "pino", "ws", "qrcode-terminal-data"];
export const PACKAGES = Array.from({ length: 89 }, (_, i) => {
  const base = PKG_NAMES[i % PKG_NAMES.length] ?? "pkg";
  const name = i < PKG_NAMES.length ? base : `${base.split("/").pop()}-dep-${i}`;
  return { name, version: `${1 + (i % 9)}.${(i * 7) % 20}.${(i * 3) % 10}`, direct: i < 6, added: i === 3 };
});

export const VERSIONS = [
  { n: 8, by: "Ada, for Marina Costa", message: "Send the reminder through a template, and keep trying when Meta is slow", when: "Today 10:12", state: "ready" as const },
  { n: 7, by: "Ada, for Marina Costa", message: "Copy new conversations every 5 minutes", when: "Sunday 14:02", state: "live" as const },
  { n: 6, by: "Marina Costa", message: "Follow up three days after a missed appointment", when: "2 Dec", state: "was" as const },
  { n: 5, by: "Ada, for Marina Costa", message: "Fix: the patient's name with an apostrophe broke the search, and while there the whole of the search was rewritten to use the database's own text search instead of the loop over every conversation", when: "28 Nov", state: "was" as const },
  { n: 4, by: "Atlas, for Rafael Lima", message: "", when: "21 Nov", state: "never" as const },
];

// ---------------------------------------------------------------------------------------------------------------
// A Package
// ---------------------------------------------------------------------------------------------------------------
export type Declared = { group: string; icon: IconName; title: string; words?: string; loud?: boolean };
/** Twenty pieces of Reach, as the built Version declares them. */
export const DECLARED: Declared[] = [
  { group: "Accounts", icon: "plug", title: "Use a WhatsApp Business account", words: "The workspace's. agentes.chat keeps the token and the app never sees it." },
  { group: "Accounts", icon: "plug", title: "Hold its own sign-in to WhatsApp, one per number", words: "This app holds its own sign-in to these hosts, and its code can read it.", loud: true },
  { group: "Accounts", icon: "plug", title: "Use each person's own Google Calendar", words: "Each person connects theirs. The app never sees the sign-in." },
  { group: "Accounts", icon: "plug", title: "Use a set of portal credentials per insurer", words: "The workspace's, with a certificate. Approving the collection once covers every insurer added later." },
  { group: "Accounts", icon: "plug", title: "Use a billing system account of twelve fields", words: "The workspace's. The app can read the signing key itself." },
  { group: "Outside addresses", icon: "globe", title: "Call graph.facebook.com with the WhatsApp account" },
  { group: "Outside addresses", icon: "globe", title: "Call lookaside.fbsbx.com with the WhatsApp account", words: "Where Meta keeps voice notes and pictures." },
  { group: "Outside addresses", icon: "globe", title: "Call portal.insurers.example.com with the portal credentials" },
  { group: "Outside addresses", icon: "globe", title: "Call api.billing.example.com and auth.billing.example.com with the billing account" },
  { group: "Outside addresses", icon: "globe", title: "Call status.example.com with no account", loud: true },
  { group: "Keeps running", icon: "bolt", title: "Keep a Listener running for each WhatsApp number", words: "Keeps running all the time and holds a connection open to web.whatsapp.com and mmg.whatsapp.net.", loud: true },
  { group: "Keeps running", icon: "clock", title: "Run 2 schedules", words: "Every day at 8:00, and every 5 minutes." },
  { group: "Keeps running", icon: "bolt", title: "Answer a webhook from Meta", words: "A public address, checked by Meta's signature." },
  { group: "In the workspace", icon: "channel", title: "Read a channel, from now on", words: "Everyone who can use the app may see what it shows from it." },
  { group: "In the workspace", icon: "channel", title: "Post in a channel and read the replies to its posts" },
  { group: "In the workspace", icon: "drive", title: "Read the files of a folder" },
  { group: "In the workspace", icon: "agent", title: "Give work to 2 agents, who may act", words: "Each up to a share of that agent's monthly budget." },
  { group: "In the workspace", icon: "computer", title: "Drive a browser on a computer of the workspace", words: "On portal.insurers.example.com only." },
  { group: "In the workspace", icon: "bell", title: "Notify the people who use it" },
  { group: "For agents", icon: "code", title: "Offer 3 tools to agents", words: "1 only reads, 1 changes the app's own data, 1 acts outside the workspace. 2 App skills come with them." },
];

export const BUILD = [
  { what: "Opened the Package", took: "0.1 s", note: "398 files, 212 kB" },
  { what: "Fetched 89 packages", took: "1.4 s", note: "Each matched the hash in its lockfile. No install script ran." },
  { what: "Checked the types", took: "0.9 s" },
  { what: "Bundled the code and the page", took: "0.3 s" },
  { what: "Recorded what it declares", took: "0.0 s", note: "20 pieces. The Package's own list said 19, and is not the one shown." },
];

// ---------------------------------------------------------------------------------------------------------------
// On an agent, on the connectors screen, in the Vault
// ---------------------------------------------------------------------------------------------------------------
export type Giver = { app: string; color: "green" | "blue" | "amber" | "violet"; level: "act" | "look"; cap: "act" | "look"; share: number; used: number; n: number; on: boolean; by: string; fresh?: boolean };
export const GIVERS: Giver[] = [
  { app: "Clinic inbox", color: "green", level: "act", cap: "act", share: 10, used: 3.2, n: 14, on: true, by: "Rafael Lima" },
  { app: "Tax filings", color: "blue", level: "look", cap: "act", share: 25, used: 24.1, n: 212, on: true, by: "Rafael Lima" },
  { app: "Onboarding checklist for new hires at the São Paulo and Belo Horizonte offices", color: "amber", level: "look", cap: "look", share: 5, used: 0, n: 0, on: false, by: "Bia Nunes", fresh: true },
];

export const CONNECTORS = [
  { name: "GitHub", words: "Repositories, pull requests and issues", n: "12 tools · 3 agents" },
  { name: "Google Drive", words: "Files and folders", n: "8 tools · 5 agents" },
  { name: "Postgres, read only", words: "The reporting database", n: "4 tools · 1 agent" },
];
export const TOOL_APPS = [
  { name: "CNPJ lookup", color: "violet" as const, words: "Looks a company up by its CNPJ in the public registry and returns its name, address, partners and status.", n: "2 tools · 4 agents", owner: "Rafael Lima" },
  {
    name: "Exchange rates of the day from the central bank and from the three banks the finance team uses",
    color: "amber" as const,
    words:
      "Returns the day's rate for a pair of currencies, the average of the last 30 days and whether today is a banking day. It keeps a table of every rate it ever fetched so the same question asked twice calls nothing, and it answers in the currency of the person who asked unless told otherwise. Made for the finance team.",
    n: "5 tools · no agent yet",
    owner: "Bia Nunes",
  },
  { name: "Q", color: "blue" as const, words: "", n: "1 tool · 1 agent", owner: "Marina Costa" },
];

export const VAULT_ACCESS = [
  { kind: "person" as const, name: "Marina Costa", detail: "Owner of the item" },
  { kind: "role" as const, name: "Front desk", detail: "Role · 6 people" },
  { kind: "agent" as const, name: "Ada", detail: "Agent · may type it into a browser" },
  { kind: "app" as const, name: "Clinic inbox", detail: "The password of Insurer portals › unimed-leste · pointed here by Marina Costa on 3 Nov · last used today 9:12" },
  { kind: "app" as const, name: "Tax filings", detail: "The user name and the password of Portal › cli_204 · pointed here by Rafael Lima on 20 Nov · never used" },
];
