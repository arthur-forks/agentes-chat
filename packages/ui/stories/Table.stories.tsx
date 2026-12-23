import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { fn, userEvent, within } from "storybook/test";
import { Avatar } from "../src/components/Avatar";
import { Button } from "../src/components/Button";
import { Chip } from "../src/components/Chip";
import { KitWords } from "../src/components/KitWords";
import { EmptyState } from "../src/components/Surfaces";
import { Table, type TableColumn, type TableProps } from "../src/components/Table";

/** A made-up studio's clients, as an app would list them. */
interface Client {
  id: string;
  name: string;
  email: string;
  plan: string;
  owed: string;
  visits: string;
  next: string;
  notes: string;
}
type By = "name" | "owed" | "visits" | "next";

const client = (id: string, name: string, over: Partial<Client> = {}): Client => ({
  id,
  name,
  email: `${id}@example.com`,
  plan: "Monthly",
  owed: "$0.00",
  visits: "8",
  next: "Mon, 9:00 AM",
  notes: "",
  ...over,
});
const CLIENTS = [
  client("ana", "Ana Souza", { owed: "$120.00", visits: "42", notes: "Prefers mornings" }),
  client("bruno", "Bruno Lima", { plan: "Weekly", next: "Tue, 6:30 PM" }),
  client("carla", "Carla Dias", { owed: "$60.00", visits: "3", next: "Not booked" }),
  client("davi", "Davi Rocha", { visits: "17", notes: "Knee surgery in March: no jumping" }),
];
/** Longest first: a 90-letter name, an address with no spaces, one letter, amounts in the millions, nothing at all. */
const WORST = [
  client("a", "Aleksandra Wiśniewska-Kowalczyk de Montgomery y Fernández-Villaverde, Northwind Industries", {
    email: "aleksandra.wisniewska-kowalczyk@northwind-industries-holdings.example.com",
    plan: "Three sessions a week",
    owed: "$12,345,678.90",
    visits: "1,284",
    next: "Wednesday, December 30, 2026, 11:30 PM",
    notes: "Asked to be called only after 6 PM, and never on the first Monday of the month when the clinic is full.",
  }),
  client("b", "bartholomew.fitzgerald@northwind-industries-holdings.example.com", {
    owed: "-$0.04",
    notes: "https://example.com/a/long/path/with/no/breaks/at/all/anywhere/in/the/address",
  }),
  client("j", "J", { email: "j@example.com", plan: "", visits: "0", next: "" }),
  client("m", "Nguyễn Thị Minh Khai", { owed: "$271.56", notes: "👩‍👩‍👧 Family plan" }),
  client("h", "山田 花子", { plan: "月払い", next: "月曜日 9:00" }),
];

const COLUMNS: TableColumn<Client, By>[] = [
  { id: "name", title: "Client", sorts: "asc", width: "wide", cell: (c) => c.name },
  { id: "plan", title: "Plan", cell: (c) => (c.plan ? <Chip>{c.plan}</Chip> : "None") },
  { id: "owed", title: "Owed", sorts: "desc", align: "end", cell: (c) => c.owed },
  { id: "next", title: "Next visit", sorts: "asc", cell: (c) => c.next || "Not booked" },
  { id: "visits", title: "Visits", sorts: "desc", width: "narrow", align: "end", cell: (c) => c.visits },
  { id: "notes", title: "Notes", width: "wide", cell: (c) => c.notes || "None" },
];

/** The bar floats at the foot of its work area: a relative box stands in for it. */
function Area({ children }: { children: (area: Element) => ReactNode }) {
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setArea} style={{ position: "relative" }}>
      {area && children(area)}
    </div>
  );
}

const meta = {
  title: "Kit/Data/Table",
  component: Table<Client, By>,
  parameters: { layout: "padded" },
  tags: ["mid-width"],
  args: {
    label: "Clients",
    columns: COLUMNS,
    rows: CLIENTS,
    rowId: (c) => c.id,
    sort: { by: "name", desc: false },
    onSort: fn(),
    onOpen: fn(),
  },
} satisfies Meta<typeof Table<Client, By>>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { name: "Sorted by name, rows that open" };
export const SortedByAnAmount: Story = {
  name: "Sorted by a column further on",
  args: { sort: { by: "visits", desc: true } },
};
export const WorstNames: Story = { name: "Worst-case names and amounts", args: { rows: WORST } };
/** Neither sorts nor opens: no arrow, no plate under the pointer, and a card with every column. */
export const JustRows: Story = {
  name: "Neither sorts nor opens",
  args: { sort: undefined, onSort: undefined, onOpen: undefined },
};
/** The last column's amounts end under their own heading, though its card leaves columns inside. */
export const EndsInAnAmount: Story = {
  name: "Last column an amount",
  args: { rows: WORST, columns: [0, 1, 3, 5, 2].flatMap((at) => COLUMNS[at] ?? []) },
};
/** Nobody has picked an order yet: the narrow screen's button says what it is for. */
export const NoOrderYet: Story = { name: "In no column's order yet", args: { sort: undefined } };
export const OneRow: Story = { name: "One row", args: { rows: CLIENTS.slice(0, 1) } };
/** What a heading looks like under the pointer, and the row that would open. */
export const Hovered: Story = {
  name: "Under the pointer",
  parameters: { pseudo: { hover: ["th[data-column='owed'] button", "tbody tr:nth-child(2)"] } },
};
export const Focused: Story = {
  name: "Reached by the keys",
  parameters: { pseudo: { focusVisible: ["th[data-column='owed'] button", "tbody tr:nth-child(2) .ac-table__open"] } },
};
/** The narrow screen's own menu, in place of the headings (a wide one hides its button, and shows the table). */
export const SortMenu: Story = {
  name: "Choosing the order on a phone",
  play: async () => {
    const button = document.querySelector<HTMLElement>(".ac-table__sortby");
    if (!button?.offsetParent) return;
    await userEvent.click(button);
    await within(document.body).findByRole("menu");
  },
};

const picking = (picked: string[], rows = CLIENTS): Pick<TableProps<Client, By>, "rows" | "selection"> => ({
  rows,
  selection: {
    picked: new Set(picked),
    onPick: fn(),
    nameOf: (c) => c.name,
    actions: () => (
      <>
        <Button size="sm" variant="ghost" icon="mail">
          Send a reminder
        </Button>
        <Button size="sm" variant="ghost" icon="archiveBox">
          Archive
        </Button>
      </>
    ),
  },
});
const onArea = (args: TableProps<Client, By>) => (
  <Area>{(container) => <Table {...args} selection={args.selection && { ...args.selection, container }} />}</Area>
);
export const Pickable: Story = { name: "Rows that can be picked", args: picking([]) };
export const SomePicked: Story = {
  name: "Some picked, the bar at the foot",
  args: picking(["bruno", "carla"]),
  render: onArea,
};
export const AllPicked: Story = {
  name: "All picked, worst-case names",
  args: picking(
    WORST.map((c) => c.id),
    WORST,
  ),
  render: onArea,
};

export const NothingYet: Story = {
  name: "Nothing yet",
  args: {
    rows: [],
    empty: (
      <EmptyState size="panel" agent title="No clients yet" actions={<Button variant="primary">Add a client</Button>}>
        Add the people you see, and their visits and payments show up here.
      </EmptyState>
    ),
  },
};
export const NoneMatch: Story = {
  name: "None in the filter",
  args: {
    rows: [],
    empty: (
      <EmptyState size="inline" actions={<Button size="sm">Clear filters</Button>}>
        No client matches these filters.
      </EmptyState>
    ),
  },
};

const hundred = Array.from({ length: 100 }, (_, i) => client(`c${i}`, `Client ${i + 1}`));
const atTheFoot: Story["play"] = async () => {
  document.querySelector(".ac-table__more")?.scrollIntoView({ block: "end" });
};
export const ManyRows: Story = {
  name: "A hundred rows, and more",
  args: { rows: hundred, more: true, onMore: fn() },
  play: atTheFoot,
};
export const LoadingMore: Story = {
  name: "The next rows on their way",
  args: { rows: CLIENTS, more: true, onMore: fn(), moreLoading: true },
};

/** Past its room, each column is at its least and the table scrolls sideways inside its card. */
export const ManyColumns: Story = {
  name: "More columns than fit",
  args: {
    columns: [
      ...COLUMNS,
      ...["Height", "Weight", "Blood type", "Emergency contact", "Health insurance", "Referred by"].map((title) => ({
        id: title,
        title,
        cell: () => "Not filled in",
      })),
    ],
  },
};
/** A face beside the name, a control of its own in a cell, and what a column means behind its ⓘ. */
export const RichCells: Story = {
  name: "Faces, a control and an explained column",
  args: {
    rows: WORST.slice(0, 4),
    columns: [
      {
        id: "name",
        title: "Client",
        sorts: "asc",
        width: "wide",
        cell: (c) => (
          <span style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-2)" }}>
            <Avatar name={c.name} size="xs" />
            <span style={{ minWidth: 0 }}>{c.name}</span>
          </span>
        ),
      },
      {
        id: "owed",
        title: "Owed",
        sorts: "desc",
        align: "end",
        hint: { name: "About Owed", text: "What is past its due date today." },
        cell: (c) => c.owed,
      },
      {
        id: "email",
        title: "Email",
        width: "wide",
        cell: (c) => (
          <a className="ac-link" href={`mailto:${c.email}`}>
            {c.email}
          </a>
        ),
      },
    ],
  },
};
/** The longest words a language gives its headings and buttons, and a heading of one long word. */
export const LongWords: Story = {
  name: "Long German words",
  args: {
    ...picking(["ana"]),
    more: true,
    columns: [
      { id: "name", title: "Kundin oder Kunde", sorts: "asc", width: "wide", cell: (c) => c.name },
      { id: "plan", title: "Mitgliedschaftsvereinbarung", cell: (c) => c.plan },
      { id: "owed", title: "Außenstände", sorts: "desc", align: "end", cell: (c) => c.owed },
      { id: "visits", title: "Besuche insgesamt", sorts: "desc", width: "narrow", align: "end", cell: (c) => c.visits },
      { id: "next", title: "Nächster Termin", cell: (c) => c.next },
    ],
  },
  render: (args) => (
    <KitWords
      value={{
        close: "Schließen",
        more: "Weitere Optionen",
        discardChanges: "Änderungen verwerfen?",
        discard: "Verwerfen",
        keepEditing: "Weiter bearbeiten",
        table: {
          sortBy: "Sortieren nach",
          order: "Reihenfolge",
          ascending: "Aufsteigend",
          descending: "Absteigend",
          inside: (n) => `${n} weitere im Eintrag`,
          more: "Mehr anzeigen",
          pick: (name) => `${name} auswählen`,
          pickAll: "Alle auswählen",
          picked: (n) => `${n} ausgewählt`,
          clear: "Auswahl aufheben",
        },
      }}
    >
      {onArea(args)}
    </KitWords>
  ),
};
export const RightToLeft: Story = {
  name: "Right to left",
  args: {
    ...picking(
      ["ana"],
      [
        client("ana", "ليلى عبد الرحمن الهاشمي", { plan: "شهري", next: "الاثنين 9:00", notes: "تفضل الصباح" }),
        client("omar", "عمر", { plan: "أسبوعي", next: "الثلاثاء 18:30", notes: "لا يوجد" }),
      ],
    ),
    columns: [
      { id: "name", title: "العميل", sorts: "asc", width: "wide", cell: (c) => c.name },
      { id: "plan", title: "الخطة", cell: (c) => c.plan },
      { id: "owed", title: "المستحق", sorts: "desc", align: "end", cell: (c) => c.owed },
      { id: "next", title: "الزيارة القادمة", sorts: "asc", cell: (c) => c.next },
      { id: "visits", title: "الزيارات", sorts: "desc", width: "narrow", align: "end", cell: (c) => c.visits },
      { id: "notes", title: "ملاحظات", width: "wide", cell: (c) => c.notes },
    ],
  },
  render: (args) => <div dir="rtl">{onArea(args)}</div>,
};
