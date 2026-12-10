// PROTOTYPE, throwaway: never merged. Made-up workspace apps for the sidebar prototype.

export type ProtoPage = { id: string; name: string; count?: number };
export type ProtoApp = {
  id: string;
  name: string;
  /** One of the role colors, as an integration app's mark takes. */
  color: string;
  pages: ProtoPage[];
  /** Waiting on me: the red count. */
  mine: number;
  /** Only unread: the quiet count. */
  unread: number;
  state: "live" | "draft" | "paused";
  why?: string;
  owner: string;
  line: string;
};
export type DataSet = "none" | "one" | "few" | "forty" | "worst";
export const DATA_SETS: { value: DataSet; label: string }[] = [
  { value: "none", label: "No apps" },
  { value: "one", label: "One app" },
  { value: "few", label: "Five apps" },
  { value: "forty", label: "Forty apps" },
  { value: "worst", label: "Worst case" },
];

const COLORS = ["green", "indigo", "violet", "rose", "amber", "teal", "graphite"];

const whatsapp: ProtoApp = {
  id: "whatsapp-inbox",
  name: "WhatsApp inbox",
  color: "green",
  pages: [
    { id: "inbox", name: "Inbox", count: 4 },
    { id: "templates", name: "Templates" },
    { id: "numbers", name: "Numbers" },
  ],
  mine: 4,
  unread: 0,
  state: "live",
  owner: "Ana Prado",
  line: "Customer conversations from the shop's number",
};

const few: ProtoApp[] = [
  whatsapp,
  {
    id: "document-collection",
    name: "Document collection",
    color: "indigo",
    pages: [
      { id: "runs", name: "Runs", count: 1 },
      { id: "clients", name: "Clients" },
      { id: "portals", name: "Portals" },
      { id: "settings", name: "Settings" },
    ],
    mine: 1,
    unread: 2,
    state: "live",
    owner: "Bruno Lima",
    line: "Gathers each client's documents every month",
  },
  {
    id: "second-brain",
    name: "Second brain",
    color: "violet",
    pages: [
      { id: "notes", name: "Notes" },
      { id: "search", name: "Search" },
    ],
    mine: 0,
    unread: 0,
    state: "live",
    owner: "Walter",
    line: "What the team learned, kept and searchable",
  },
  {
    id: "lead-scoring",
    name: "Lead scoring",
    color: "amber",
    pages: [{ id: "leads", name: "Leads" }],
    mine: 0,
    unread: 0,
    state: "draft",
    owner: "Walter",
    line: "Ada is still building it with you",
  },
  {
    id: "invoice-chaser",
    name: "Invoice chaser",
    color: "rose",
    pages: [
      { id: "open", name: "Open invoices" },
      { id: "sent", name: "Reminders sent" },
    ],
    mine: 0,
    unread: 0,
    state: "paused",
    why: "Its Outlook account was disconnected",
    owner: "Ana Prado",
    line: "Reminds customers of invoices past their date",
  },
];

const NAMES = [
  "Stock count", "Supplier portal", "Shift planner", "Returns desk", "Price watcher", "Contract tracker",
  "Onboarding checklist", "Expense reports", "Delivery board", "Quality checks", "Fleet log", "Tax calendar",
  "Meeting notes", "Hiring pipeline", "Warranty claims", "Field visits", "Payroll review", "Vendor scorecard",
  "Energy readings", "Loyalty points", "Booking desk", "Maintenance rounds", "Legal deadlines", "Press clippings",
  "Feedback wall", "Training records", "Asset register", "Customs papers", "Recipe book", "Store audits",
  "Travel requests", "Partner portal", "Lab results", "Churn watch", "Campaign planner",
];

const forty: ProtoApp[] = [
  ...few,
  ...NAMES.map((name, i): ProtoApp => ({
    id: `app-${i}`,
    name,
    color: COLORS[i % COLORS.length] as string,
    pages: [
      { id: "main", name: "Overview" },
      { id: "settings", name: "Settings" },
    ],
    mine: i === 3 ? 12 : 0,
    unread: i % 9 === 0 ? 3 : 0,
    state: i === 20 ? "draft" : "live",
    owner: i % 2 ? "Ana Prado" : "Bruno Lima",
    line: "Built by an agent for the team",
  })),
];

const worst: ProtoApp[] = [
  {
    ...whatsapp,
    id: "w-long",
    name: "Atendimento ao cliente pelo WhatsApp da loja do centro e das três filiais do interior",
    mine: 1240,
    pages: Array.from({ length: 14 }, (_, i) => ({
      id: `p${i}`,
      name: i === 2 ? "Modelos de mensagem aprovados pela Meta para a campanha de fim de ano" : `Page ${i + 1}`,
      count: i === 0 ? 1240 : undefined,
    })),
  },
  { ...few[1], id: "w-one", name: "Ó", pages: [{ id: "p", name: "k" }] } as ProtoApp,
  { ...few[2], id: "w-unbreak", name: "Semespaçonenhumsemespaçonenhumsemespaçonenhumsemespaço", unread: 432 } as ProtoApp,
  { ...few[3], id: "w-emoji", name: "🎉🎉🎉 Festa da Lu 🎉🎉🎉" } as ProtoApp,
  { ...few[4], id: "w-rtl", name: "مكتبة النور للكتب والقرطاسية", why: "Paused by Ana Prado: the account it used to send email was disconnected on Tuesday and nobody connected another one since" } as ProtoApp,
  { ...few[2], id: "w-cjk", name: "株式会社サンプル商事 営業部 請求書管理", color: "teal" } as ProtoApp,
  { ...few[3], id: "w-url", name: "https://example.com/a/very/long/path/that/never/breaks", color: "graphite" } as ProtoApp,
];

export const appsOf = (set: DataSet): ProtoApp[] =>
  set === "none" ? [] : set === "one" ? [whatsapp] : set === "few" ? few : set === "forty" ? forty : worst;

/** How many of a set are in sight before anyone moved one. */
export const IN_SIGHT = 6;

/** What an app's page shows inside the frame: enough to tell a page from the product's own chrome. */
export function pageBody(app: ProtoApp, page: ProtoPage) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const rows = ["Marta Oliveira", "Dona Cida", "Oficina do Tito", "Padaria Estrela", "Lu Festas"]
    .map(
      (n, i) =>
        `<div class="r"><b>${esc(n)}</b><span>${["Preciso retirar um pedido.", "Obrigada, minha filha.", "Consegue me mandar a nota de fevereiro?", "Fechado, até amanhã.", "Vai ter bolo?"][i]}</span></div>`,
    )
    .join("");
  return `<style>
body{margin:0;padding:24px;font-size:14px}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 16px;color:var(--muted)}
.r{display:flex;flex-direction:column;gap:2px;padding:12px 0;border-top:1px solid var(--line)}.r span{color:var(--muted)}
</style><h1>${esc(page.name)}</h1><p>${esc(app.name)} drew this page. Everything above it is the product's.</p>${rows}`;
}
