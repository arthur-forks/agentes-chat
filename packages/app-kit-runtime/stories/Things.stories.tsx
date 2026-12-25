import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { userEvent, within } from "storybook/test";
import { Field, List, ListRow, Page, Row, Section } from "../src";
import { Table } from "../src/pieces/table";
import { Person, PersonPicker, Thing } from "../src/pieces/things";
import type { FakeStart } from "../testing";
import { ACCENT, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

/** A photo as the product makes one: small, WebP, in base64. */
function photo(): string {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: 96, height: 96 });
  const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
  pen.fillStyle = "#c9875b";
  pen.fillRect(0, 0, 96, 96);
  pen.fillStyle = "#2f1c12";
  pen.beginPath();
  pen.arc(48, 40, 18, 0, Math.PI * 2);
  pen.arc(48, 98, 34, 0, Math.PI * 2);
  pen.fill();
  return canvas.toDataURL("image/webp").split(",")[1] as string;
}

/** What the four things of the workspace are called: a channel, a file, a wiki page, a task. */
type Called = readonly [string, string, string, string];
const named = (w: Words, [channel, file, wiki, task]: Called): FakeStart["names"] => ({
  ...Object.fromEntries(w.people.map(({ id, name }, i) => [`person ${id}`, { name, handle: `${id}.${String(i)}` }])),
  "person p1": {
    name: w.people[1]?.name ?? "",
    get picture() {
      return photo();
    },
  },
  "channel c": { name: channel },
  "file f": { name: file },
  "wiki w": { name: wiki },
  "task t": { name: task },
});
const ENGLISH_NAMES = named(ENGLISH, ["orders", "wedding-menu.pdf", "How we pack a cake", "Buy flour for Friday"]);
const WORST_NAMES = named(WORST, [
  "northwind-industries-holdings-eastern-division-weddings-and-conferences-2026",
  "WhatsApp-Image-2026-12-24-at-09.41.27_final_version_approved_by_the_client_.png",
  WORST.section,
  WORST.body,
]);

const meta = {
  title: "App kit/Things",
  component: Thing,
  subcomponents: { Person, PersonPicker },
  ...inApp,
  parameters: { ...wholePage, app: { names: ENGLISH_NAMES } },
} satisfies Meta;
export default meta;
type Story = StoryObj;

function Baker({ label, first = null }: { label: string; first?: string | null }) {
  const [who, setWho] = useState(first);
  return (
    <Field label={label}>
      <PersonPicker value={who} onChange={setWho} />
    </Field>
  );
}

const scene = (w: Words, more?: ReactNode) => (
  <Page title={w.title} meta={w.meta}>
    <Section title={w.section}>
      <Row>
        <Person id="p0" size="md" />
        <Person id="p1" size="md" />
      </Row>
      <p>
        {w.example} <Thing kind="channel" id="c" /> {w.body} <Thing kind="file" id="f" /> <Thing kind="wiki" id="w" />{" "}
        <Thing kind="task" id="t" /> {w.notes} <Person id="p2" /> {w.meta}
      </p>
      <Baker label={w.name} />
    </Section>
    <Section title={w.notes}>
      <Table
        label={w.title}
        rows={w.people}
        rowId={({ id }) => id}
        columns={[
          { id: "name", title: w.name, cell: ({ id }) => <Person id={id} opens={false} /> },
          { id: "what", title: w.section, cell: ({ meta }) => meta },
          { id: "task", title: w.notes, cell: () => <Thing kind="task" id="t" /> },
        ]}
        onOpen={() => {}}
      />
      <List>
        {w.people.map(({ id, meta, when }, i) => (
          <ListRow
            key={id}
            title={meta}
            meta={<Person id={id} />}
            trailing={when}
            onPress={i % 2 ? () => {} : undefined}
          />
        ))}
        <ListRow
          title={w.make}
          meta={<Thing kind="channel" id="c" />}
          trailing={<Person id="p1" />}
          onPress={() => {}}
        />
      </List>
    </Section>
    {more}
  </Page>
);

export const Together: Story = { render: () => scene(ENGLISH) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: { app: { accent: ACCENT, names: ENGLISH_NAMES } },
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: {
    app: {
      ...rightToLeft.app,
      names: named(ARABIC, ["الطلبات", "قائمة-الأعراس.pdf", "كيف نغلف الكعك", "شراء الدقيق ليوم الجمعة"]),
    },
  },
};
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST),
  parameters: { app: { names: WORST_NAMES } },
  tags: ["long-text", "narrow"],
};
/** Nothing of these is the app's to read, and nobody here is one it is open to. */
export const NotTheirs: Story = {
  name: "What the app may not read",
  render: () => scene(ENGLISH, <Baker label="Baker" first="p9" />),
  parameters: { app: { names: {} } },
};
export const OnItsWay: Story = {
  name: "Names on their way",
  render: () => scene(ENGLISH),
  parameters: { app: { lookup: () => new Promise(() => {}) } },
};

const opened = (w: Words, app: object): Story => ({
  render: () => (
    <Page title={w.title}>
      <Baker label={w.name} />
    </Page>
  ),
  parameters: { app },
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("combobox"));
    await page.findAllByRole("listbox");
  },
});
export const Picking: Story = { name: "Picking a person", ...opened(ENGLISH, { names: ENGLISH_NAMES }) };
export const PickingWorst: Story = {
  name: "Picking a person, longest words",
  ...opened(WORST, {
    // Two of the same name are told apart by their handles.
    names: { ...WORST_NAMES, "person p7": { name: WORST.people[0]?.name ?? "", handle: "aleksandra.wisniewska.2" } },
  }),
};
export const PickingWaits: Story = {
  name: "People on their way",
  ...opened(ENGLISH, { lookup: () => new Promise(() => {}) }),
};
