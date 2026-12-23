import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import { Button, Link, List, ListRow, Menu, MenuItem, MoreMenu, Row, SplitButton, Stack, Tip, useCall } from "../src";
import { accented, inApp, rightToLeft } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Acting",
  component: Button,
  subcomponents: { SplitButton, Menu, MoreMenu, MenuItem, Link, Tip },
  ...inApp,
} satisfies Meta;
export default meta;
type Story = StoryObj;

const items = (w: Words) => (
  <>
    <MenuItem icon="edit" onPress={fn()}>
      {w.save}
    </MenuItem>
    <MenuItem icon="copy" meta={w.states[0]?.meta} onPress={fn()}>
      {w.make}
    </MenuItem>
    <MenuItem icon="send" disabled>
      {w.more}
    </MenuItem>
    <MenuItem icon="trash" tone="danger" onPress={fn()}>
      {w.remove}
    </MenuItem>
  </>
);

/** Every part that acts, in each of its looks. */
const scene = (w: Words) => (
  <Stack>
    {(["md", "sm"] as const).map((size) => (
      <Row key={size}>
        <Button variant="main" size={size} icon="plus" onPress={fn()}>
          {w.make}
        </Button>
        <Button size={size} onPress={fn()}>
          {w.more}
        </Button>
        <Button variant="danger" size={size} icon="trash" onPress={fn()}>
          {w.remove}
        </Button>
        <Button size={size} icon="edit" label={w.save} onPress={fn()} />
        <SplitButton variant="main" size={size} label={w.more} menu={items(w)} onPress={fn()}>
          {w.save}
        </SplitButton>
        <SplitButton size={size} label={w.more} menu={items(w)} onPress={fn()}>
          {w.save}
        </SplitButton>
        <Menu title={w.more} size={size} icon="filter">
          {items(w)}
        </Menu>
        <MoreMenu label={w.more}>{items(w)}</MoreMenu>
      </Row>
    ))}
    <p>
      {w.body} <Link to="/orders/12">{w.title}</Link>
    </p>
    <List label={w.title}>
      <ListRow
        title={w.people[0]?.name ?? ""}
        meta={w.people[0]?.meta}
        actions={
          <>
            <Button size="sm">{w.save}</Button>
            <MoreMenu label={w.more}>{items(w)}</MoreMenu>
          </>
        }
      />
    </List>
  </Stack>
);

export const Together: Story = { render: () => scene(ENGLISH) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: accented,
};
export const RightToLeft: Story = { name: "Right to left", render: () => scene(ARABIC), parameters: rightToLeft };
export const Worst: Story = { name: "Longest words", render: () => scene(WORST), tags: ["long-text", "narrow"] };

export const Off: Story = {
  name: "Busy and off",
  render: () => (
    <Stack>
      <Row>
        <Button variant="main" loading>
          Save order
        </Button>
        <Button loading>Export</Button>
        <Button variant="danger" loading>
          Delete order
        </Button>
        <MoreMenu label="Order 12" loading>
          {items(ENGLISH)}
        </MoreMenu>
      </Row>
      <Row>
        <Button variant="main" disabled>
          Save order
        </Button>
        <Button disabled>Export</Button>
        <Button variant="danger" disabled>
          Delete order
        </Button>
        <SplitButton label="Other ways" menu={items(ENGLISH)} disabled>
          Save order
        </SplitButton>
        <Menu title="Other ways" disabled>
          {items(ENGLISH)}
        </Menu>
        <MoreMenu label="Order 12" disabled>
          {items(ENGLISH)}
        </MoreMenu>
      </Row>
    </Stack>
  ),
};

function Cancelling() {
  const cancel = useCall("cancel_order");
  return (
    <Row>
      <Button variant="main" call={cancel}>
        Hand over
      </Button>
      <Button variant="danger" call={cancel}>
        Cancel order
      </Button>
      <SplitButton call={cancel} label="Other ways" menu={items(ENGLISH)}>
        Save order
      </SplitButton>
      <MoreMenu label="Order 12">
        <MenuItem icon="trash" call={cancel}>
          Cancel order
        </MenuItem>
      </MoreMenu>
    </Row>
  );
}
const paused = { app: { standing: { state: "paused", reason: "by_editor" } } };
export const Paused: Story = {
  name: "Locked while the app is paused, and why",
  render: () => <Cancelling />,
  parameters: paused,
  play: async () => {
    const page = within(document.body);
    await page.findByRole("button", { name: "Cancel order" });
    await userEvent.tab();
    await page.findByText("This app is paused. Nothing can be changed until it is resumed.", { ignore: "[hidden]" });
  },
};
export const PausedMenu: Story = {
  name: "Locked in a menu",
  render: () => <Cancelling />,
  parameters: paused,
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("button", { name: "Order 12" }));
    await page.findByRole("menuitem", { name: /Cancel order/ });
  },
};
export const Hovered: Story = {
  name: "Under the pointer",
  render: () => scene(ENGLISH),
  parameters: { pseudo: { hover: true } },
};
export const Focused: Story = {
  name: "With the focus, from the keyboard",
  render: () => scene(ENGLISH),
  // On the split button's arrow, whose ring its other half could cover.
  play: async () => {
    const arrow = (await within(document.body).findAllByRole("button", { name: ENGLISH.more }))[1];
    for (let i = 0; i < 9 && document.activeElement !== arrow; i++) await userEvent.tab();
  },
};

const openMenu = (w: Words) => async () => {
  const page = within(document.body);
  await userEvent.click((await page.findAllByRole("button", { name: w.more })).at(-1) as HTMLElement);
  await page.findByRole("menu");
};
export const MenuOpen: Story = { name: "An open menu", render: () => scene(ENGLISH), play: openMenu(ENGLISH) };
export const MenuOpenRtl: Story = {
  name: "An open menu, right to left",
  render: () => scene(ARABIC),
  parameters: rightToLeft,
  play: openMenu(ARABIC),
};
export const MenuOpenWorst: Story = {
  name: "An open menu, longest words",
  render: () => scene(WORST),
  play: openMenu(WORST),
};
export const Tipped: Story = {
  name: "Tips over a button and over words",
  render: () => (
    <div style={{ paddingTop: 48 }}>
      <Row>
        <Tip title="Tells the kitchen at once">
          <Button>Hand over</Button>
        </Tip>
        <Tip title="Since Monday, 9:12 AM">Late</Tip>
      </Row>
    </div>
  ),
  play: async () => {
    const page = within(document.body);
    await page.findByText("Late");
    await userEvent.tab();
    await userEvent.tab();
    await page.findByText("Since Monday, 9:12 AM");
  },
};
