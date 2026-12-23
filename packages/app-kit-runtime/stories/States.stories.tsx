import type { ErrorCode, WatchResult } from "@agenteschat/app-kit";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import {
  Alert,
  Button,
  Card,
  Empty,
  Grid,
  List,
  ListRow,
  NotLent,
  Page,
  Row,
  Skeleton,
  Spinner,
  Stack,
  useCall,
  useWatch,
  WatchView,
} from "../src";
import { never, refuse } from "../testing";
import { accented, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/States",
  component: WatchView,
  subcomponents: { Skeleton, Spinner, Empty, Alert, NotLent },
  ...inApp,
} satisfies Meta;
export default meta;
type Story = StoryObj;

type Rows = Words["people"];
const refusal = (code: ErrorCode, message: string, what?: string) =>
  Object.assign(new Error(message), { code, retryable: true, what });
const watching = (over: Partial<WatchResult<Rows>>) =>
  ({ status: "ok", data: null, error: null, retry: fn(), ...over }) as WatchResult<Rows>;

/** A read in each of its states, in a panel and on one line. */
const reads = (w: Words) => {
  const some = w.people.slice(0, 2);
  const failed = refusal("unreachable", w.error);
  const all: [string, WatchResult<Rows>][] = [
    ["first", watching({ status: "loading" })],
    ["slow", watching({ status: "slow" })],
    ["slow again", watching({ status: "slow", data: some })],
    ["failed", watching({ status: "error", error: failed })],
    ["failed again", watching({ status: "error", error: failed, data: some })],
    ["not lent", watching({ status: "error", error: refusal("not_lent", w.error, w.title) })],
    ["empty", watching({ data: [] })],
    ["answered", watching({ data: some })],
  ];
  const empty = <Empty size="line" title={w.states[0]?.meta ?? ""} />;
  return (
    <Stack>
      <Grid>
        {all.map(([name, watch]) => (
          <Card key={name} title={w.title}>
            <WatchView watch={watch} skeleton={<Skeleton kind="list" count={2} />} empty={empty}>
              {(rows) => (
                <List>
                  {rows.map((p) => (
                    <ListRow key={p.id} title={p.name} trailing={p.when} />
                  ))}
                </List>
              )}
            </WatchView>
          </Card>
        ))}
      </Grid>
      <Card title={w.section}>
        <List>
          {all.map(([name, watch]) => (
            <ListRow
              key={name}
              title={w.name}
              trailing={
                <WatchView watch={watch} size="line">
                  {(rows) => rows.length}
                </WatchView>
              }
            />
          ))}
        </List>
      </Card>
    </Stack>
  );
};

export const Reads: Story = { name: "A read, in each of its states", render: () => reads(ENGLISH) };
export const ReadsAccent: Story = {
  name: "A read, with a workspace's accent",
  render: () => reads(ENGLISH),
  parameters: accented,
};
export const ReadsRtl: Story = {
  name: "A read, right to left",
  render: () => reads(ARABIC),
  parameters: rightToLeft,
};
export const ReadsWorst: Story = {
  name: "A read, longest words",
  render: () => reads(WORST),
  tags: ["long-text", "narrow"],
};

const said = (w: Words) => (
  <Stack>
    {(["neutral", "warn", "danger"] as const).map((tone) => (
      <Alert key={tone} tone={tone} title={w.section} actions={<Button size="sm">{w.save}</Button>}>
        {w.body}
      </Alert>
    ))}
    <Alert>{w.hint}</Alert>
    <Empty title={w.states[0]?.meta ?? ""} icon="calendar" actions={<Button variant="main">{w.make}</Button>}>
      {w.body}
    </Empty>
    <Empty size="line" title={w.states[0]?.meta ?? ""} />
    <NotLent what={w.title} />
    <NotLent what={w.title} size="line" />
  </Stack>
);
export const Said: Story = { name: "Alerts and empty places", render: () => said(ENGLISH) };
export const SaidRtl: Story = {
  name: "Alerts and empty places, right to left",
  render: () => said(ARABIC),
  parameters: rightToLeft,
};
export const SaidWorst: Story = {
  name: "Alerts and empty places, longest words",
  render: () => said(WORST),
  tags: ["long-text"],
};
export const EmptyPage: Story = {
  name: "An empty page",
  render: () => (
    <Page title="Orders">
      <Empty size="page" icon="calendar" title="No orders yet" actions={<Button variant="main">New order</Button>}>
        Orders from the counter and the phone show here.
      </Empty>
    </Page>
  ),
  parameters: wholePage,
};
const onItsWay = () => (
  <Stack>
    <Skeleton />
    <Skeleton kind="list" count={4} />
    <Skeleton kind="cards" />
    <Row>
      <Spinner size="sm" />
      <Spinner />
      <Spinner size="lg" />
    </Row>
  </Stack>
);
export const OnItsWay: Story = { name: "On its way", render: onItsWay };
export const OnItsWayRtl: Story = { name: "On its way, right to left", render: onItsWay, parameters: rightToLeft };

function Orders() {
  const orders = useWatch("list_orders");
  const cancel = useCall("cancel_order");
  return (
    <Page title="Orders" actions={<Button onPress={() => cancel.run({ id: "o1" })}>Cancel order</Button>}>
      <WatchView watch={orders}>{(all) => <p>{all.length}</p>}</WatchView>
    </Page>
  );
}
const pressed = async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name: "Cancel order" }));
};
export const Refused: Story = {
  name: "A change the workspace didn't lend",
  render: () => <Orders />,
  parameters: {
    ...wholePage,
    app: { tools: { list_orders: never, cancel_order: refuse("not_lent", "The app can't post in this channel.") } },
  },
  play: async () => {
    await pressed();
    await within(document.body).findByText("The app can't post in this channel.");
  },
};
export const RefusedWorst: Story = {
  name: "Longest words, over the phone's bar",
  render: () => <Orders />,
  parameters: {
    ...wholePage,
    app: {
      inset: 64,
      tools: { list_orders: never, cancel_order: refuse("not_lent", `${WORST.error} ${WORST.body}`) },
    },
  },
  play: async () => {
    await pressed();
    await within(document.body).findByText(new RegExp(WORST.error.slice(0, 20)));
  },
};
function Broken(): never {
  throw new Error("orders is not a list");
}
export const Crashed: Story = {
  name: "The page's own code failed",
  render: () => <Broken />,
  parameters: wholePage,
};
