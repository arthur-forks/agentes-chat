import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import { Button, Chip, Confirm, Dialog, Field, HoverCard, List, ListRow, Popover, Row, Stack, TextInput } from "../src";
import { accented, inApp, rightToLeft } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Over the page",
  component: Dialog,
  subcomponents: { Confirm, Popover, HoverCard },
  ...inApp,
} satisfies Meta;
export default meta;
type Story = StoryObj;

const close = fn();
const shown = async () => void (await within(document.body).findByRole("dialog"));

const dialog = (w: Words, size?: "sm" | "md" | "lg") => (
  <Dialog
    open
    onClose={close}
    title={w.make}
    meta={w.hint}
    size={size}
    actions={
      <>
        <Button>{w.more}</Button>
        <Button variant="main">{w.save}</Button>
      </>
    }
  >
    <Stack>
      <Field label={w.name} example={w.example}>
        <TextInput value={w.people[0]?.name ?? ""} onChange={fn()} />
      </Field>
      <List>
        {w.people.map((p) => (
          <ListRow key={p.id} title={p.name} meta={p.meta} trailing={p.when} />
        ))}
      </List>
    </Stack>
  </Dialog>
);
export const Open: Story = { render: () => dialog(ENGLISH), play: shown };
export const Small: Story = { render: () => dialog(ENGLISH, "sm"), play: shown };
export const Large: Story = { render: () => dialog(ENGLISH, "lg"), play: shown };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => dialog(ENGLISH),
  parameters: accented,
  play: shown,
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => dialog(ARABIC),
  parameters: rightToLeft,
  play: shown,
};
export const Worst: Story = {
  name: "Longest words",
  render: () => dialog(WORST),
  tags: ["long-text", "narrow"],
  play: shown,
};
export const OverThePhonesBar: Story = {
  name: "Over the phone's bar",
  render: () => dialog(ENGLISH),
  parameters: { app: { inset: 64 } },
  play: shown,
};

const call = { pending: false, error: null, refused: null };
const confirm = (w: Words, over: object = {}) => (
  <Confirm open onClose={close} title={`${w.remove}?`} action={w.remove} variant="danger" onPress={fn()} {...over}>
    {w.body}
  </Confirm>
);
export const Asking: Story = { name: "A question", render: () => confirm(ENGLISH), play: shown };
export const AskingPending: Story = {
  name: "A question, on its way",
  render: () => confirm(ENGLISH, { call: { ...call, pending: true } }),
  play: shown,
};
export const AskingFailed: Story = {
  name: "A question the app refused",
  render: () =>
    confirm(ENGLISH, {
      call: {
        ...call,
        error: Object.assign(new Error("This order was already handed over."), { code: "app_error", retryable: false }),
      },
    }),
  play: shown,
};
export const AskingRtl: Story = {
  name: "A question, right to left",
  render: () => confirm(ARABIC, { variant: "main" }),
  parameters: rightToLeft,
  play: shown,
};
export const AskingWorst: Story = {
  name: "A question, longest words",
  render: () => confirm(WORST),
  tags: ["long-text"],
  play: shown,
};

const cards = (w: Words) => (
  <div style={{ paddingBlock: 160 }}>
    <Row justify="between">
      <Popover title={w.more} icon="filter">
        <Stack gap={2}>
          <p>{w.body}</p>
          <Button size="sm">{w.save}</Button>
        </Stack>
      </Popover>
      <HoverCard
        label={w.name}
        card={
          <Stack gap={2}>
            <strong>{w.people[0]?.name}</strong>
            <span>{w.people[0]?.meta}</span>
          </Stack>
        }
      >
        {w.people[0]?.name}
      </HoverCard>
      <HoverCard label={w.section} card={w.hint}>
        <Chip>{w.section}</Chip>
      </HoverCard>
    </Row>
  </div>
);
const openCard = (name: string) => async () => {
  await userEvent.click((await within(document.body).findAllByRole("button", { name }))[0] as HTMLElement);
  await shown();
};
export const Card: Story = {
  name: "A card a button opens",
  render: () => cards(ENGLISH),
  play: openCard(ENGLISH.more),
};
export const CardRtl: Story = {
  name: "A card a button opens, right to left",
  render: () => cards(ARABIC),
  parameters: rightToLeft,
  play: openCard(ARABIC.more),
};
export const CardWorst: Story = {
  name: "A card a button opens, longest words",
  render: () => cards(WORST),
  play: openCard(WORST.more),
};
export const Hovering: Story = {
  name: "A card over a name",
  render: () => cards(ENGLISH),
  play: openCard(ENGLISH.people[0]?.name ?? ""),
};
export const HoveringRtl: Story = {
  name: "A card over a name, right to left",
  render: () => cards(ARABIC),
  parameters: rightToLeft,
  play: openCard(ARABIC.people[0]?.name ?? ""),
};
