import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import {
  BackRow,
  Button,
  Card,
  Chip,
  Divider,
  Grid,
  List,
  ListRow,
  MenuItem,
  MoreMenu,
  Page,
  Row,
  ScrollArea,
  Section,
  Stack,
} from "../src";
import { accented, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Layout",
  component: Page,
  subcomponents: { Section, Card, Stack, Row, Grid, Divider, ScrollArea },
  ...inApp,
  parameters: wholePage,
} satisfies Meta;
export default meta;
type Story = StoryObj;

/** Every part that lays out, each around real content. */
const scene = (w: Words, width?: "wide") => (
  <Page
    title={w.title}
    meta={w.meta}
    width={width}
    lead={<BackRow to="/" title={w.section} />}
    actions={
      <>
        <MoreMenu label={w.more}>
          <MenuItem>{w.remove}</MenuItem>
        </MoreMenu>
        <Button variant="main" icon="plus" onPress={fn()}>
          {w.make}
        </Button>
      </>
    }
  >
    <Section title={w.section} hint={w.hint} actions={<Button size="sm">{w.more}</Button>}>
      <Grid>
        {w.people.map((p) => (
          <Card key={p.id} title={p.name} meta={p.meta} icon="calendar">
            <Row justify="between">
              <Chip>{w.states[0]?.title}</Chip>
              <span>{p.when}</span>
            </Row>
          </Card>
        ))}
      </Grid>
    </Section>
    <Divider />
    <Section title={w.notes}>
      <Card
        title={w.section}
        actions={
          <MoreMenu label={w.more}>
            <MenuItem>{w.remove}</MenuItem>
          </MoreMenu>
        }
      >
        <Stack gap={2}>
          <p>{w.body}</p>
          <Row>
            {w.states.map((s) => (
              <Chip key={s.id}>{s.title}</Chip>
            ))}
          </Row>
        </Stack>
      </Card>
      <Card>
        <ScrollArea label={w.title} size="sm">
          <List>
            {[...w.people, ...w.people].map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same four rows twice
              <ListRow key={i} title={p.name} meta={p.meta} trailing={p.when} />
            ))}
          </List>
        </ScrollArea>
      </Card>
    </Section>
  </Page>
);

export const Together: Story = { render: () => scene(ENGLISH), tags: ["mid-width"] };
export const Wide: Story = { name: "A wide page", render: () => scene(ENGLISH, "wide") };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: accented,
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: rightToLeft,
};
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST),
  tags: ["long-text", "narrow"],
};
export const Bare: Story = {
  name: "A title alone, and what the phone's bar covers",
  render: () => (
    <Page title="Orders">
      <p>{ENGLISH.body}</p>
    </Page>
  ),
  parameters: { app: { inset: 64 } },
};
const box = (n: number, tall = 0) => (
  <Card key={n}>
    <span style={{ display: "block", paddingBlock: tall }}>{n}</span>
  </Card>
);
export const Spacing: Story = {
  name: "Stacks, rows and grids in each spacing",
  render: () => (
    <Page title="Spacing" width="wide">
      {([1, 2, 3, 4, 6, 8] as const).map((gap) => (
        <Row key={gap} gap={gap} align="center">
          {[1, 2, 3].map((n) => box(n))}
          <Stack gap={gap}>{[4, 5].map((n) => box(n))}</Stack>
        </Row>
      ))}
      {(["start", "center", "end", "baseline"] as const).map((align) => (
        <Row key={align} align={align} justify="between">
          {box(1, 12)}
          {box(2)}
          {align}
        </Row>
      ))}
      {(["narrow", "regular", "wide"] as const).map((cells) => (
        <Grid key={cells} cells={cells} gap={2}>
          {[1, 2, 3, 4, 5].map((n) => box(n))}
        </Grid>
      ))}
    </Page>
  ),
};
