import type { TableColumn } from "@agenteschat/app-kit/table";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Button, Chip, Empty, MenuItem, MoreMenu, Page } from "../src";
import { Table } from "../src/pieces/table";
import { accented, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Table",
  component: Table,
  ...inApp,
  parameters: wholePage,
} satisfies Meta;
export default meta;
type Story = StoryObj;

type Row = Words["people"][number];
const columns = (w: Words): TableColumn<Row>[] => [
  { id: "name", title: w.name, width: "wide", sorts: "asc", cell: (p) => p.name },
  { id: "state", title: w.section, hint: w.hint, cell: (p) => <Chip>{w.states[Number(p.id.slice(1))]?.title}</Chip> },
  { id: "when", title: w.title, sorts: "desc", align: "end", cell: (p) => p.when },
  { id: "notes", title: w.notes, width: "wide", cell: (p) => p.meta },
  {
    id: "acts",
    title: w.more,
    width: "narrow",
    align: "end",
    cell: () => (
      <MoreMenu label={w.more}>
        <MenuItem>{w.remove}</MenuItem>
      </MoreMenu>
    ),
  },
];
/** Ordered, one row picked, with more to come. */
const scene = (w: Words, over: Partial<Parameters<typeof Table<Row>>[0]> = {}) => (
  <Page title={w.title} meta={w.meta} width="wide" actions={<Button variant="main">{w.make}</Button>}>
    <Table<Row>
      label={w.title}
      columns={columns(w)}
      rows={w.people}
      rowId={(p) => p.id}
      sort={{ by: "name", order: "asc" }}
      onSort={fn()}
      onOpen={fn()}
      selection={{
        value: ["p1"],
        onChange: fn(),
        nameOf: (p) => p.name,
        actions: () => (
          <Button size="sm" variant="danger">
            {w.remove}
          </Button>
        ),
      }}
      more
      onMore={fn()}
      {...over}
    />
  </Page>
);

export const Together: Story = { render: () => scene(ENGLISH) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: { ...wholePage, ...accented },
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: { ...wholePage, ...rightToLeft },
};
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST),
  tags: ["long-text", "narrow"],
};
export const Loading: Story = {
  name: "The next rows on their way",
  render: () => scene(ENGLISH, { loading: true, selection: undefined }),
};
export const Bare: Story = {
  name: "No rows",
  render: () => scene(ENGLISH, { rows: [], more: false, empty: <Empty title="No orders this week" icon="calendar" /> }),
};
