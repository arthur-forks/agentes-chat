// PROTOTYPE, throwaway: never merged. Made-up activity of one made-up app, and the data that breaks layouts.
export type RunState = "running" | "sleeping" | "waiting" | "halted" | "done" | "failed" | "cancelled";
export type StepState = "done" | "running" | "failed" | "waiting" | "sleeping" | "todo" | "notrun";

export type Call = { host: string; method: string; status: number; ms: number };
export type Change = { table: string; rows: number; verb: "added" | "changed" | "removed" };
export type Attempt = { at: string; ms: number; error?: string };
export type Command = { verb: string; target: string; ms: number; bad?: string };
export type Step = {
  id: string;
  name: string;
  state: StepState;
  at: string;
  ms: number;
  attempts: Attempt[];
  calls: Call[];
  changes: Change[];
  logs: string[];
  result?: string;
  error?: string;
  /** The platform's own word for the failure: all a manager outside the audience reads of it. */
  errorClass?: string;
  note?: string;
  visit?: { site: string; commands: Command[]; live?: boolean };
};
export type Exec = {
  id: string;
  app: string;
  title: string;
  fn: string;
  state: RunState;
  started: string;
  by: string;
  version: number;
  input?: string;
  why?: string;
  steps: Step[];
};

export const STATE_WORD: Record<RunState, string> = {
  running: "Running",
  sleeping: "Sleeping",
  waiting: "Waiting",
  halted: "Halted",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};
export const STEP_WORD: Record<StepState, string> = {
  done: "Done",
  running: "Running",
  failed: "Failed",
  waiting: "Waiting for an event",
  sleeping: "Sleeping",
  todo: "Not reached",
  notrun: "Stopped midway, counts as not run",
};

const ok = (id: string, name: string, at: string, ms: number, more: Partial<Step> = {}): Step => ({
  id,
  name,
  state: "done",
  at,
  ms,
  attempts: [{ at, ms }],
  calls: [],
  changes: [],
  logs: [],
  ...more,
});

const TRACE = [
  "MetaError: (#132001) Template name does not exist in the translation",
  "    at send (clinic-inbox/index.ts:412:17)",
  "    at sendTemplate (clinic-inbox/index.ts:377:11)",
  "    at step send the reminder (clinic-inbox/index.ts:208:24)",
];
const LONG_TRACE = [
  "PortalError: the portal answered with a page the script does not know",
  "    at expectPage (regulatory/portal.ts:88:13)",
  ...Array.from({ length: 58 }, (_, i) => `    at ${["openClient", "readTable", "nextPage", "downloadReceipt", "withRetry"][i % 5]} (regulatory/portal.ts:${120 + i * 7}:${9 + (i % 11)})`),
  "  cause: <html><head><title>Manutenção programada</title></head><body><h1>Sistema indisponível</h1><p>Voltamos às 06:00.</p></body></html>",
  "  selector: table#lancamentos > tbody > tr:nth-child(1) > td.valor.documento-fiscal-eletronico-de-servicos",
  "  url: https://portal.example.gov/contribuinte/lancamentos/consulta?exercicio=2026&competencia=11&inscricao=00.000.000/0001-00",
];

export const HALTED_EXEC: Exec = {
  id: "e-1042",
  app: "Clinic inbox",
  title: "Reminder for Ana Souza, tomorrow 9:00",
  fn: "sendReminder",
  state: "halted",
  started: "Today 8:00",
  by: "Schedule Send appointment reminders",
  version: 7,
  input: '{ "appointment": "apt_8841", "patient": "Ana Souza", "at": "2026-12-16T09:00" }',
  why: "The step Send the reminder failed 4 times.",
  steps: [
    ok("s1", "Read the appointment", "8:00:00", 12, {
      changes: [],
      logs: ["appointment apt_8841 is tomorrow at 9:00 with Dr. Lima"],
      result: '{ "patient": "Ana Souza", "phone": "+55 11 5550 0142", "language": "pt_BR" }',
    }),
    ok("s2", "Pick the template", "8:00:00", 41, {
      calls: [{ host: "graph.facebook.com", method: "GET", status: 200, ms: 38 }],
      logs: ["3 templates approved, using lembrete_consulta"],
      result: '{ "template": "lembrete_consulta" }',
    }),
    {
      id: "s3",
      name: "Send the reminder",
      state: "failed",
      at: "8:00:01",
      ms: 96,
      attempts: [
        { at: "8:00:01", ms: 96, error: "MetaError (#132001)" },
        { at: "8:00:31", ms: 88, error: "MetaError (#132001)" },
        { at: "8:02:31", ms: 91, error: "MetaError (#132001)" },
        { at: "8:10:31", ms: 102, error: "MetaError (#132001)" },
      ],
      calls: [{ host: "graph.facebook.com", method: "POST", status: 404, ms: 84 }],
      changes: [{ table: "messages", rows: 1, verb: "added" }],
      logs: ["sending lembrete_consulta in pt_BR", "Meta answered 404, code 132001"],
      error: TRACE.join("\n"),
      errorClass: "An outside call failed",
    },
    { id: "s4", name: "Mark the appointment as reminded", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
    { id: "s5", name: "Wait for the patient's answer", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
  ],
};

export const WAITING_EXEC: Exec = {
  id: "e-1038",
  app: "Clinic inbox",
  title: "Reminder for Bruno Teixeira, Thursday 14:30",
  fn: "sendReminder",
  state: "waiting",
  started: "Today 8:00",
  by: "Schedule Send appointment reminders",
  version: 7,
  input: '{ "appointment": "apt_8839", "patient": "Bruno Teixeira" }',
  steps: [
    ok("s1", "Read the appointment", "8:00:00", 9),
    ok("s2", "Pick the template", "8:00:00", 37, { calls: [{ host: "graph.facebook.com", method: "GET", status: 200, ms: 31 }] }),
    ok("s3", "Send the reminder", "8:00:01", 212, {
      calls: [{ host: "graph.facebook.com", method: "POST", status: 200, ms: 198 }],
      changes: [{ table: "messages", rows: 1, verb: "added" }],
    }),
    ok("s4", "Mark the appointment as reminded", "8:00:01", 6, { changes: [{ table: "appointments", rows: 1, verb: "changed" }] }),
    {
      id: "s5",
      name: "Wait for the patient's answer",
      state: "waiting",
      at: "8:00:01",
      ms: 0,
      attempts: [],
      calls: [],
      changes: [],
      logs: [],
      note: 'Waiting for the event "answer:apt_8839", until Thursday 12:00.',
    },
  ],
};

/** Three hundred steps: a history import, one step a page of conversations. */
export const BIG_EXEC: Exec = {
  id: "e-0977",
  app: "Clinic inbox",
  title: "Import the history of +55 11 5550 0142",
  fn: "importHistory",
  state: "running",
  started: "Today 7:12",
  by: "Marina Costa, from the app's page",
  version: 7,
  input: '{ "number": "+55 11 5550 0142", "since": "2026-01-01" }',
  steps: Array.from({ length: 300 }, (_, i): Step => {
    const n = i + 1;
    const at = `7:${String(12 + Math.floor(i / 12)).padStart(2, "0")}:${String((i * 5) % 60).padStart(2, "0")}`;
    if (n < 288)
      return ok(`b${n}`, `Copy page ${n} of 300`, at, 310 + ((i * 37) % 240), {
        calls: [{ host: "graph.facebook.com", method: "GET", status: 200, ms: 180 + ((i * 13) % 90) }],
        changes: [{ table: "messages", rows: 100, verb: "added" }],
        attempts: n === 141 ? [{ at, ms: 30000, error: "Timed out" }, { at, ms: 402 }] : [{ at, ms: 402 }],
      });
    if (n === 288)
      return { id: `b${n}`, name: `Copy page ${n} of 300`, state: "running", at: "7:36:04", ms: 0, attempts: [{ at: "7:36:04", ms: 0 }], calls: [], changes: [], logs: ["asking Meta for page 288"] };
    return { id: `b${n}`, name: `Copy page ${n} of 300`, state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] };
  }),
};

/** A step whose error is a page long, inside an execution that drives a browser. */
export const VISIT_EXEC: Exec = {
  id: "e-0865",
  app: "Tax filings",
  title: "November filing for Padaria Estrela do Norte Ltda.",
  fn: "fileMonth",
  state: "halted",
  started: "Yesterday 22:10",
  by: "Schedule Nightly filings",
  version: 12,
  input: '{ "client": "cli_204", "month": "2026-11" }',
  why: "The step Read the entries on the portal failed 3 times.",
  steps: [
    ok("v1", "Load the client's entries", "22:10:00", 44, { result: "{ entries: 212, total: 184302.11 }" }),
    {
      id: "v2",
      name: "Read the entries on the portal",
      state: "failed",
      at: "22:10:01",
      ms: 48210,
      attempts: [
        { at: "22:10:01", ms: 48210, error: "PortalError" },
        { at: "22:12:01", ms: 47102, error: "PortalError" },
        { at: "22:20:01", ms: 49555, error: "PortalError" },
      ],
      calls: [],
      changes: [],
      logs: ["opened a Visit on profile cli_204", "signed in with the certificate", "the entries table did not show"],
      error: LONG_TRACE.join("\n"),
      errorClass: "The app's code threw",
      visit: {
        site: "portal.example.gov",
        commands: [
          { verb: "open", target: "https://portal.example.gov/contribuinte", ms: 1840 },
          { verb: "click", target: 'role=button[name="Entrar com certificado"]', ms: 610 },
          { verb: "wait", target: "text=Bem-vindo", ms: 2210 },
          { verb: "click", target: "a#menu-lancamentos", ms: 580 },
          { verb: "fill", target: "input#competencia", ms: 2040 },
          { verb: "click", target: 'role=button[name="Consultar"]', ms: 590 },
          { verb: "wait", target: "table#lancamentos", ms: 40000, bad: "Not there after 40 s" },
        ],
      },
    },
    { id: "v3", name: "Compare with the client's books", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
    { id: "v4", name: "Give the differences to Ada", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
    { id: "v5", name: "File and download the receipt", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
  ],
};

/** The same filing with its Visit live and held for a person. */
export const LIVE_EXEC: Exec = {
  ...VISIT_EXEC,
  id: "e-0871",
  title: "November filing for Mercearia Dois Irmãos",
  state: "running",
  started: "Today 9:40",
  why: undefined,
  steps: [
    ok("l1", "Load the client's entries", "9:40:00", 39),
    {
      id: "l2",
      name: "Read the entries on the portal",
      state: "running",
      at: "9:40:01",
      ms: 0,
      attempts: [{ at: "9:40:01", ms: 0 }],
      calls: [],
      changes: [],
      logs: ["opened a Visit on profile cli_117", "the portal asks for a code sent to a phone", "handed to a person"],
      visit: {
        site: "portal.example.gov",
        live: true,
        commands: [
          { verb: "open", target: "https://portal.example.gov/contribuinte", ms: 1790 },
          { verb: "click", target: 'role=button[name="Entrar com certificado"]', ms: 605 },
          { verb: "wait", target: "text=Bem-vindo", ms: 15000, bad: "Not there after 15 s" },
          { verb: "hand over", target: "to a person: the portal asks for a code", ms: 0 },
        ],
      },
    },
    { id: "l3", name: "Compare with the client's books", state: "todo", at: "", ms: 0, attempts: [], calls: [], changes: [], logs: [] },
  ],
};

export type OpenKey = "halted" | "waiting" | "big" | "long" | "live";
export const EXECS: Record<OpenKey, Exec> = { halted: HALTED_EXEC, waiting: WAITING_EXEC, big: BIG_EXEC, long: VISIT_EXEC, live: LIVE_EXEC };

export type ExecRow = { key?: OpenKey; id: string; app: string; color: string; title: string; fn: string; state: RunState; started: string; version: number; steps: string };
const row = (key: OpenKey, color: string): ExecRow => {
  const e = EXECS[key];
  const done = e.steps.filter((s) => s.state === "done").length;
  return { key, id: e.id, app: e.app, color, title: e.title, fn: e.fn, state: e.state, started: e.started, version: e.version, steps: `${done} of ${e.steps.length} steps` };
};
export const CLINIC_ROWS: ExecRow[] = [
  row("halted", "green"),
  { id: "e-1041", app: "Clinic inbox", color: "green", title: "Copy new conversations", fn: "copyConversations", state: "halted", started: "Yesterday 16:05", version: 7, steps: "1 of 3 steps" },
  row("big", "green"),
  row("waiting", "green"),
  { id: "e-1037", app: "Clinic inbox", color: "green", title: "Reminder for Carla Dias, Thursday 10:00", fn: "sendReminder", state: "waiting", started: "Today 8:00", version: 7, steps: "4 of 5 steps" },
  { id: "e-1036", app: "Clinic inbox", color: "green", title: "Follow up with Diego Prado in 3 days", fn: "followUp", state: "sleeping", started: "Monday 11:20", version: 6, steps: "2 of 4 steps" },
  { id: "e-1030", app: "Clinic inbox", color: "green", title: "Reminder for Elisa Moura, today 15:00", fn: "sendReminder", state: "done", started: "Yesterday 8:00", version: 7, steps: "5 of 5 steps" },
  { id: "e-1029", app: "Clinic inbox", color: "green", title: "Reminder for Fábio Nunes, today 11:30", fn: "sendReminder", state: "done", started: "Yesterday 8:00", version: 7, steps: "5 of 5 steps" },
  { id: "e-1012", app: "Clinic inbox", color: "green", title: "Reminder for Gabriela Reis", fn: "sendReminder", state: "cancelled", started: "Sunday 8:00", version: 6, steps: "3 of 5 steps" },
];
/** The second app of the prototype, the one whose executions visit a website. */
export const TAX_ROWS: ExecRow[] = [
  row("live", "blue"),
  row("long", "blue"),
  { id: "e-0864", app: "Tax filings", color: "blue", title: "November filing for Oficina Irmãos Prado", fn: "fileMonth", state: "done", started: "Yesterday 22:05", version: 12, steps: "5 of 5 steps" },
  { id: "e-0863", app: "Tax filings", color: "blue", title: "November filing for Livraria Ponto e Vírgula", fn: "fileMonth", state: "done", started: "Yesterday 22:00", version: 12, steps: "5 of 5 steps" },
];
export const TAX_COUNTS: { key: RunState; n: number }[] = [
  { key: "running", n: 1 },
  { key: "sleeping", n: 0 },
  { key: "waiting", n: 0 },
  { key: "halted", n: 1 },
  { key: "done", n: 418 },
];
export const ALL_ROWS: ExecRow[] = [
  row("halted", "green"),
  row("long", "blue"),
  row("live", "blue"),
  { id: "e-1041", app: "Clinic inbox", color: "green", title: "Copy new conversations", fn: "copyConversations", state: "halted", started: "Yesterday 16:05", version: 7, steps: "1 of 3 steps" },
  row("big", "green"),
  { id: "e-0440", app: "Onboarding checklist for new hires at the São Paulo and Belo Horizonte offices", color: "amber", title: "Welcome Helena Barros", fn: "welcome", state: "waiting", started: "Monday 9:00", version: 3, steps: "3 of 7 steps" },
  row("waiting", "green"),
  { id: "e-0439", app: "Q", color: "violet", title: "تذكير بالموعد غدًا الساعة التاسعة صباحًا", fn: "remind", state: "sleeping", started: "Monday 8:30", version: 1, steps: "1 of 2 steps" },
  { id: "e-0431", app: "Tax filings", color: "blue", title: "November filing for 顧客管理システム株式会社", fn: "fileMonth", state: "done", started: "Sunday 22:10", version: 12, steps: "5 of 5 steps" },
  { id: "e-0430", app: "Tax filings", color: "blue", title: "November-filing-for-Comércio-de-Materiais-de-Construção-e-Acabamentos-Irmãos-Vasconcelos-&-Filhos-Ltda.", fn: "fileMonth", state: "failed", started: "Sunday 22:10", version: 12, steps: "2 of 5 steps" },
];

export const COUNTS: { key: RunState; n: number }[] = [
  { key: "running", n: 3 },
  { key: "sleeping", n: 12 },
  { key: "waiting", n: 2 },
  { key: "halted", n: 2 },
  { key: "done", n: 1284 },
];

// ---- An App webhook --------------------------------------------------------------------------------------------
export type HookCall = { id: string; at: string; outcome: "Handled" | "Halted" | "Refused" | "Kept" | "Discarded"; status: number; bytes: string; ms?: number; why?: string };
export const HOOK = { name: "Messages from Meta", address: "https://apps.example.com/hooks/clinic-inbox/meta/9f2c41d07ab3", methods: "POST, and GET for Meta's check", signed: "Signed by Meta" };
export const HOOK_CALLS: HookCall[] = [
  { id: "c12", at: "9:41:07", outcome: "Handled", status: 200, bytes: "1.2 KB", ms: 48 },
  { id: "c11", at: "9:40:52", outcome: "Handled", status: 200, bytes: "0.9 KB", ms: 51 },
  { id: "c10", at: "9:38:30", outcome: "Halted", status: 200, bytes: "214 KB", why: "The app's code threw" },
  { id: "c9", at: "9:38:11", outcome: "Refused", status: 401, bytes: "1.1 KB", why: "The signature did not match" },
  { id: "c8", at: "9:36:02", outcome: "Handled", status: 200, bytes: "1.4 KB", ms: 44 },
  { id: "c7", at: "9:30:19", outcome: "Halted", status: 200, bytes: "1.0 KB", why: "The app's code threw" },
  { id: "c6", at: "9:22:48", outcome: "Refused", status: 413, bytes: "3.4 MB", why: "Larger than the 3 MB this address takes" },
  { id: "c5", at: "9:20:01", outcome: "Discarded", status: 200, bytes: "0.8 KB", why: "Discarded by Marina Costa" },
  { id: "c4", at: "9:14:40", outcome: "Handled", status: 200, bytes: "1.2 KB", ms: 39 },
];
export type HaltGroup = { id: string; why: string; line: string; n: number; since: string; version: number };
export const HALT_GROUPS: HaltGroup[] = [
  { id: "g1", why: "The app's code threw", line: "TypeError: Cannot read properties of undefined (reading 'from')", n: 2, since: "9:30", version: 7 },
];
export const HALT_GROUPS_THOUSAND: HaltGroup[] = [
  { id: "g1", why: "The app's code threw", line: "TypeError: Cannot read properties of undefined (reading 'from')", n: 812, since: "Yesterday 23:02", version: 7 },
  { id: "g2", why: "A step ran out of time", line: "Timed out after 30 s in the handler of Messages from Meta", n: 181, since: "Today 2:40", version: 7 },
  { id: "g3", why: "The app's code threw", line: "RangeError: Invalid time value", n: 7, since: "Today 8:55", version: 6 },
];

// ---- Schedules -------------------------------------------------------------------------------------------------
export type Firing = { id: string; at: string; outcome: "Done" | "Failed" | "Skipped" | "Running"; ms?: number; note?: string };
export const SCHEDULES = [
  { id: "s1", name: "Send appointment reminders", when: "Every day at 8:00", next: "Next tomorrow at 8:00", stopped: false },
  { id: "s2", name: "Copy new conversations", when: "Every 5 minutes", next: "Paused by agentes.chat after 5 failed firings", stopped: true },
];
export const FIRINGS: Firing[] = [
  { id: "f9", at: "Yesterday 16:25", outcome: "Failed", ms: 30000, note: "Ran out of time. The fifth in a row, so the schedule was paused." },
  { id: "f8", at: "Yesterday 16:20", outcome: "Failed", ms: 30000, note: "Ran out of time." },
  { id: "f7", at: "Yesterday 16:15", outcome: "Failed", ms: 30000, note: "Ran out of time." },
  { id: "f6", at: "Yesterday 16:10", outcome: "Failed", ms: 30000, note: "Ran out of time." },
  { id: "f5", at: "Yesterday 16:05", outcome: "Failed", ms: 212, note: "Its execution halted: the WhatsApp account asked to sign in again." },
  { id: "f4", at: "Yesterday 16:00", outcome: "Done", ms: 840 },
  { id: "f3", at: "Yesterday 15:55", outcome: "Skipped", note: "The one before it was still running." },
  { id: "f2", at: "Yesterday 15:50", outcome: "Done", ms: 301204, note: "Stood for 14 slots missed while the app was paused." },
];

// ---- Listeners -------------------------------------------------------------------------------------------------
export type ListenerState = "Running" | "Starting" | "Waiting to start again" | "Stopped" | "Halted" | "Paused with the app";
export type ListenerKey = { key: string; state: ListenerState; since: string; restarts: number; last: string; line: string };
export const LISTENER = "WhatsApp connection";
export const KEYS: ListenerKey[] = [
  { key: "+55 11 5550 0142", state: "Running", since: "Monday 9:12", restarts: 0, last: "New Version 7", line: "Connected, 2 chats open" },
  { key: "+55 11 5550 0178", state: "Halted", since: "Today 3:40", restarts: 5, last: "Ended by itself 5 times in a row", line: "Logged out by the phone" },
  { key: "+55 21 5550 0109", state: "Waiting to start again", since: "9:40", restarts: 3, last: "The connection closed", line: "Next try in 40 s" },
  { key: "+55 31 5550 0166", state: "Stopped", since: "Friday", restarts: 0, last: "Stopped by Rafael Lima", line: "" },
];
export const KEY_ENDINGS = [
  { at: "Today 3:40", why: "Ended by itself", ran: "11 s" },
  { at: "Today 3:39", why: "Ended by itself", ran: "9 s" },
  { at: "Today 3:37", why: "Ended by itself", ran: "12 s" },
  { at: "Today 3:33", why: "Ended by itself", ran: "10 s" },
  { at: "Today 3:25", why: "Ended by itself", ran: "8 s" },
  { at: "Sunday 14:02", why: "New Version 7", ran: "6 days" },
];
export const KEY_SOCKETS = [
  { host: "web.whatsapp.com", since: "Monday 9:12", bytes: "48 MB in, 3.1 MB out" },
  { host: "mmg.whatsapp.net", since: "9:38", bytes: "2.2 MB in, 14 KB out" },
];
export const KEY_LOGS = ["connecting as +55 11 5550 0178", "stream error 401: logged out", "clearing the device's keys", "ending: nothing to reconnect with"];

// ---- The app's own history (its audit entries) -----------------------------------------------------------------
export const HISTORY = [
  { at: "Today 9:02", who: "Marina Costa", what: "Retried 1 execution" },
  { at: "Today 3:40", who: "agentes.chat", what: "A key of WhatsApp connection halted" },
  { at: "Yesterday 16:25", who: "agentes.chat", what: "Paused the schedule Copy new conversations after 5 failed firings" },
  { at: "Sunday 14:02", who: "Marina Costa", what: "Version 7 went live. 1 tool's description changed" },
  { at: "Sunday 13:50", who: "Rafael Lima", what: "Approved 2 pieces of Reach: a channel to post in, 1 tool for agents" },
  { at: "Friday 17:31", who: "Rafael Lima", what: "Stopped a key of WhatsApp connection" },
  { at: "Friday 11:08", who: "Rafael Lima", what: "Downloaded all tables" },
  { at: "2 December", who: "Marina Costa", what: "Connected the account WhatsApp Business" },
];

/** What a person who does not manage the app reads of an execution that read in their name. */
export const MINE = {
  app: "Clinic inbox",
  started: "Schedule Morning digest",
  when: "Today 8:00",
  ended: "Done in 4 s",
  reads: [
    { place: "#support", n: "14 messages" },
    { place: "Drive › Clients", n: "2 files" },
  ],
};
