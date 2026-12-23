import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import {
  Button,
  Card,
  Chip,
  Count,
  Disclosure,
  ExecutionChip,
  Hint,
  Icon,
  Key,
  List,
  ListRow,
  Markdown,
  MenuItem,
  Meter,
  MoreMenu,
  Row,
  Stack,
  StepTrack,
  Tabs,
} from "../src";
import { accented, inApp, rightToLeft } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Showing",
  component: List,
  subcomponents: {
    ListRow,
    Chip,
    Count,
    Tabs,
    Disclosure,
    Hint,
    Key,
    Icon,
    Meter,
    StepTrack,
    Markdown,
    ExecutionChip,
  },
  ...inApp,
} satisfies Meta;
export default meta;
type Story = StoryObj;

const TONES = ["neutral", "info", "done", "waiting"] as const;
const STEPS = ["done", "done", "now", "after"] as const;

/** Every part that shows something. */
const scene = (w: Words) => (
  <Stack>
    <Tabs
      label={w.title}
      value="baking"
      onChange={fn()}
      items={w.states.map((s, i) => ({ value: s.id, title: s.title, count: i ? i * 12845 : undefined }))}
    >
      <List label={w.title}>
        {w.people.map((p, i) => (
          <ListRow
            key={p.id}
            title={p.name}
            meta={p.meta}
            lead={<Icon name="calendar" tone="muted" />}
            trailing={p.when}
            to={i < 2 ? `/orders/${p.id}` : undefined}
            actions={
              i !== 1 && (
                <>
                  {i === 0 && <Button size="sm">{w.save}</Button>}
                  <MoreMenu label={w.more}>
                    <MenuItem>{w.remove}</MenuItem>
                  </MoreMenu>
                </>
              )
            }
          />
        ))}
      </List>
    </Tabs>
    <Row>
      {w.states.map((s, i) => (
        <Chip key={s.id} tone={TONES[i]} icon={i === 2 ? "check" : undefined}>
          {s.title}
        </Chip>
      ))}
      <Chip size="sm">{w.section}</Chip>
      <Count value={3} label={w.meta} />
      <Count value={1284507} />
      <Key>Enter</Key>
    </Row>
    <span>
      {w.section} <Hint label={w.section}>{w.hint}</Hint>
    </span>
    <Meter label={w.title} value={12} max={20} />
    <StepTrack label={w.title} steps={w.steps.map((s, i) => ({ ...s, state: STEPS[i] ?? "after" }))} />
    <Disclosure title={w.more} open>
      <p>{w.body}</p>
    </Disclosure>
    <Disclosure title={w.notes}>
      <p>{w.body}</p>
    </Disclosure>
  </Stack>
);
const at = (parameters: { app: object }) => ({ app: { ...parameters.app, route: "/orders/p1" } });

export const Together: Story = { render: () => scene(ENGLISH), parameters: at({ app: {} }) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: at(accented),
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: at(rightToLeft),
};
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST),
  parameters: at({ app: {} }),
  tags: ["long-text", "narrow"],
};
export const HintOpen: Story = {
  name: "An open hint",
  render: () => (
    <span>
      {ENGLISH.section} <Hint label={ENGLISH.section}>{ENGLISH.hint}</Hint>
    </span>
  ),
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("button"));
    await page.findAllByText(ENGLISH.hint);
  },
};
export const IconsAndMeters: Story = {
  name: "Icons and meters",
  render: () => (
    <Stack>
      {([undefined, "muted", "ok", "warn", "danger"] as const).map((tone) => (
        <Row key={tone ?? "ink"}>
          {(["sm", "md", "lg"] as const).map((size) => (
            <Icon key={size} name="calendar" size={size} tone={tone} />
          ))}
        </Row>
      ))}
      {[0, 7, 19, 20, 27].map((value) => (
        <Meter key={value} label={`${value} of 20`} value={value} max={20} size={value === 7 ? "sm" : undefined} />
      ))}
    </Stack>
  ),
};
export const Executions: Story = {
  name: "Where an execution stands",
  render: () => (
    <Stack>
      {(["md", "sm"] as const).map((size) => (
        <Row key={size}>
          {(["running", "sleeping", "waiting", "halted", "done", "cancelled"] as const).map((state) => (
            <ExecutionChip key={state} state={state} size={size} />
          ))}
        </Row>
      ))}
      <Card title="Birthday cake for Davi Rocha" actions={<Button size="sm">Run again</Button>}>
        <StepTrack
          label="Steps"
          steps={[
            { id: "a", title: "Ordered", meta: "Mon 9:12", state: "done" },
            { id: "b", title: "Paid", meta: "Mon 9:14", state: "done", icon: "wallet" },
            { id: "c", title: "Send receipt", meta: "Failed 5 times", state: "halted" },
            { id: "d", title: "Pickup", state: "after" },
          ]}
        />
      </Card>
      <StepTrack
        label="Many steps"
        steps={Array.from({ length: 14 }, (_, i) => ({
          id: `${i}`,
          title: `Step ${i + 1}`,
          state: i < 9 ? "done" : i === 9 ? "now" : "after",
        }))}
      />
    </Stack>
  ),
};

const PAGE = `## Before you bake

Cakes need **two days**, and _nothing_ goes out without a [name on its box](/orders/12). The price list is at [the supplier's](https://example.com/prices).

1. Weigh the flour
2. Mix, then rest it
   - 20 minutes in summer
   - 40 in winter

- [x] Oven at 180 °C
- [ ] Trays lined

> A cold oven makes a flat loaf.

| Cake | Slices | Price |
| :--- | ---: | ---: |
| Carrot | 20 | $48.00 |
| A chocolate cake with three layers and raspberry filling | 40 | $1,284.00 |

\`\`\`
const slices = guests * 1.5; // a line of code longer than a phone is wide, which scrolls in its own box
\`\`\`

---

<b>HTML shows as text.</b> \`inline code\` and ${WORST.people[1]?.name}.`;
export const Written: Story = { name: "Markdown", render: () => <Markdown text={PAGE} /> };
export const WrittenRtl: Story = {
  name: "Markdown, right to left",
  render: () => (
    <Markdown
      text={`## قبل الخبز

يحتاج الكعك إلى **يومين**، ولا يخرج شيء من دون [اسم على علبته](/orders/12).

1. زن الدقيق
2. اخلطه ثم اتركه
   - 20 دقيقة في الصيف

- [x] الفرن على 180
- [ ] الصواني جاهزة

> الفرن البارد يفسد الخبز.

| الكعكة | القطع |
| :--- | ---: |
| الجزر | 20 |

\`\`\`
const slices = guests * 1.5;
\`\`\``}
    />
  ),
  parameters: rightToLeft,
};
