import type { Meta, StoryObj } from "@storybook/react-vite";
import { BackRow, Button, Card, Empty, List, ListAndPage, ListRow, NavTabs, Page, Stack } from "../src";
import { accented, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Moving",
  component: ListAndPage,
  subcomponents: { NavTabs, BackRow },
  ...inApp,
  parameters: wholePage,
} satisfies Meta;
export default meta;
type Story = StoryObj;

/** An app of a few places, one of them a list beside its page. */
const scene = (w: Words) => (
  <ListAndPage
    to="/orders"
    title={w.title}
    list={
      <Page title={w.title} meta={w.meta}>
        <List label={w.title}>
          {w.people.map((p) => (
            <ListRow key={p.id} title={p.name} meta={p.meta} trailing={p.when} to={`/orders/${p.id}`} />
          ))}
        </List>
      </Page>
    }
    empty={<Empty title={w.states[0]?.meta ?? ""} icon="calendar" />}
  >
    <Page title={w.people[1]?.name ?? ""} meta={w.people[1]?.meta} actions={<Button variant="main">{w.save}</Button>}>
      <Card title={w.notes}>{w.body}</Card>
    </Page>
  </ListAndPage>
);
const at = (route: string, { app }: { app: object } = { app: {} }) => ({ ...wholePage, app: { ...app, route } });

export const PageOpen: Story = {
  name: "A list and its page",
  render: () => scene(ENGLISH),
  parameters: at("/orders/p1"),
  tags: ["mid-width"],
};
export const ListOpen: Story = {
  name: "A list with no page open",
  render: () => scene(ENGLISH),
  parameters: at("/orders"),
};
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: at("/orders/p1", accented),
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: at("/orders/p1", rightToLeft),
};
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST),
  parameters: at("/orders/p1"),
  tags: ["long-text", "narrow"],
};
export const WorstList: Story = {
  name: "Longest words, no page open",
  render: () => scene(WORST),
  parameters: at("/orders"),
  tags: ["narrow"],
};

const places = (w: Words) => (
  <Page title={w.title} lead={<BackRow to="/" title={w.section} />}>
    <NavTabs
      label={w.title}
      items={w.states.map((s, i) => ({ to: `/${s.id}`, title: s.title, count: i ? i * 12845 : undefined }))}
    />
    <Stack>
      <p>{w.body}</p>
    </Stack>
  </Page>
);
export const Places: Story = {
  name: "The app's places",
  render: () => places(ENGLISH),
  parameters: at("/ready/12", accented),
};
export const PlacesRtl: Story = {
  name: "The app's places, right to left",
  render: () => places(ARABIC),
  parameters: at("/ready/12", rightToLeft),
};
export const PlacesWorst: Story = {
  name: "The app's places, longest words",
  render: () => places(WORST),
  parameters: at("/late"),
};
