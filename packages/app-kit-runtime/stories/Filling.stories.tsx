import type { Option } from "@agenteschat/app-kit";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent, within } from "storybook/test";
import {
  Button,
  Checkbox,
  ChipsInput,
  Field,
  Form,
  LongText,
  NumberInput,
  RadioGroup,
  SearchInput,
  SearchSelect,
  Segmented,
  Select,
  Stack,
  Switch,
  TextInput,
  TimeInput,
} from "../src";
import { DateInput } from "../src/pieces/date";
import { accented, inApp, rightToLeft } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = {
  title: "App kit/Filling in",
  component: Form,
  subcomponents: {
    Field,
    TextInput,
    LongText,
    SearchInput,
    NumberInput,
    Select,
    SearchSelect,
    Checkbox,
    RadioGroup,
    Switch,
    Segmented,
    TimeInput,
    ChipsInput,
    DateInput,
  },
  ...inApp,
  decorators: [(Story) => <div style={{ maxWidth: 560 }}>{Story()}</div>, ...inApp.decorators],
} satisfies Meta;
export default meta;
type Story = StoryObj;

const set = fn();
const states = (w: Words): Option[] =>
  w.states.map(({ id, title, meta }, i) => ({ value: id, title, meta: meta || undefined, disabled: i === 3 }));
const people = (w: Words): Option[] =>
  w.people.map(({ id, name, meta }, i) => ({
    value: id,
    title: name,
    meta: meta || undefined,
    icon: "members",
    group: i < 2 ? w.section : w.title,
  }));

/** Every part a person fills in, holding something. */
const scene = (w: Words, disabled = false) => (
  <Form submit={w.save} onSubmit={set} disabled={disabled} actions={<Button>{w.more}</Button>}>
    <SearchInput label={w.search} placeholder={w.search} value="" onChange={set} disabled={disabled} />
    <Field label={w.name} hint={w.hint} example={w.example}>
      <TextInput value={w.people[0]?.name ?? ""} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.title} error={w.error}>
      <NumberInput value={1284.5} digits={1} unit={w.unit} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.notes}>
      <LongText value={w.body} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.name}>
      <Select value="p1" options={people(w)} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.search}>
      <SearchSelect value="p0" options={people(w)} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.section}>
      <Segmented
        value="baking"
        options={w.states.map((s, i) => ({ value: s.id, title: s.title, count: i * 1204 }))}
        onChange={set}
        disabled={disabled}
      />
    </Field>
    <Field label={w.title}>
      <RadioGroup value="new" options={states(w)} onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.title}>
      <DateInput value="2026-11-10" onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.section}>
      <TimeInput value="09:30" onChange={set} disabled={disabled} />
    </Field>
    <Field label={w.name}>
      <ChipsInput value={["p0", "p1", "p3"]} options={people(w)} onChange={set} disabled={disabled} />
    </Field>
    <Checkbox value={true} onChange={set} disabled={disabled}>
      {w.body}
    </Checkbox>
    <Checkbox value="some" onChange={set} disabled={disabled}>
      {w.section}
    </Checkbox>
    <Switch value={true} onChange={set} disabled={disabled}>
      {w.hint}
    </Switch>
    <Switch value={false} onChange={set} disabled={disabled}>
      {w.section}
    </Switch>
  </Form>
);

export const Filled: Story = { render: () => scene(ENGLISH) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: accented,
};
export const RightToLeft: Story = { name: "Right to left", render: () => scene(ARABIC), parameters: rightToLeft };
export const Worst: Story = { name: "Longest words", render: () => scene(WORST), tags: ["long-text", "narrow"] };
export const Off: Story = { name: "Off", render: () => scene(ENGLISH, true) };

export const Untouched: Story = {
  name: "Nothing filled in",
  render: () => (
    <Form submit="Save order" onSubmit={set} disabled>
      <Field label="Client">
        <TextInput value="" placeholder="Ana Souza" onChange={set} />
      </Field>
      <Field label="Slices">
        <NumberInput value={null} placeholder="20" onChange={set} />
      </Field>
      <Field label="Notes">
        <LongText value="" placeholder="Anything the kitchen has to know" onChange={set} />
      </Field>
      <Field label="Cake">
        <Select value={null} options={states(ENGLISH)} onChange={set} />
      </Field>
      <Field label="Baker">
        <SearchSelect value={null} options={people(ENGLISH)} onChange={set} />
      </Field>
      <Field label="Pickup">
        <DateInput value={null} onChange={set} />
      </Field>
      <Field label="At">
        <TimeInput value={null} onChange={set} />
      </Field>
      <Field label="Allergies">
        <ChipsInput value={[]} placeholder="Nuts, milk" onChange={set} />
      </Field>
      <Field label="State">
        <RadioGroup value={null} options={states(ENGLISH)} onChange={set} />
      </Field>
      <Checkbox value={false} onChange={set}>
        Tell the client when it is ready
      </Checkbox>
    </Form>
  ),
};

const refusal = Object.assign(new Error("This client already has an order for that day."), {
  code: "app_error" as const,
  retryable: false,
});
const short = (
  <Field label="Client">
    <TextInput value="Ana Souza" onChange={set} />
  </Field>
);
const call = { pending: false, error: null, refused: null };
export const Sending: Story = {
  render: () => (
    <Form submit="Save order" onSubmit={set} call={{ ...call, pending: true }} actions={<Button>Cancel</Button>}>
      {short}
    </Form>
  ),
};
export const Failed: Story = {
  name: "Refused by the app",
  render: () => (
    <Form submit="Save order" onSubmit={set} call={{ ...call, error: refusal }}>
      {short}
    </Form>
  ),
};
export const Paused: Story = {
  name: "While the app is paused",
  render: () => (
    <Form submit="Save order" onSubmit={set} call={{ ...call, refused: "This app is paused." }}>
      {short}
    </Form>
  ),
};
export const Small: Story = {
  name: "In a bar over a list",
  render: () => (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      <SearchInput size="sm" label="Search orders" placeholder="Search orders" value="cake" onChange={set} />
      <Select size="sm" label="State" value="new" options={states(ENGLISH)} onChange={set} />
      <SearchSelect size="sm" label="Baker" value="p1" options={people(ENGLISH)} onChange={set} />
      <DateInput size="sm" label="Pickup" value="2026-11-10" onChange={set} />
      <Segmented
        size="sm"
        label="Show"
        value="all"
        options={[
          { value: "all", title: "All" },
          { value: "late", title: "Late", count: 3 },
        ]}
        onChange={set}
      />
    </div>
  ),
};

/** Opens the field of that name, so that what it offers is in the picture. */
const opened = (w: Words, label: string, find: string) => ({
  render: () => (
    <div style={{ paddingBottom: 380 }}>
      <Stack>
        <Select label="select" value="p1" options={people(w)} onChange={set} />
        <SearchSelect label="search" value="p0" options={people(w)} onChange={set} />
        <DateInput
          label="date"
          value="2026-11-10"
          min="2026-11-03"
          max="2026-11-27"
          clears
          placeholder={w.name}
          onChange={set}
        />
        <ChipsInput label="chips" value={["p0"]} options={people(w)} onChange={set} />
      </Stack>
    </div>
  ),
  play: async () => {
    const page = within(document.body);
    const field = (await page.findAllByLabelText(new RegExp(`^${label}`)))[0] as HTMLElement;
    await userEvent.click(field);
    await page.findAllByRole(find);
  },
});
export const SelectOpen: Story = { name: "An open choice", ...opened(ENGLISH, "select", "option") };
export const SelectOpenWorst: Story = {
  name: "An open choice, longest words",
  ...opened(WORST, "select", "option"),
};
export const SearchOpen: Story = { name: "An open choice with a search", ...opened(ENGLISH, "search", "option") };
export const DateOpen: Story = { name: "An open month", ...opened(ENGLISH, "date", "table") };
export const DateOpenRtl: Story = {
  name: "An open month, right to left",
  ...opened(ARABIC, "date", "table"),
  parameters: rightToLeft,
};
export const ChipsOpen: Story = { name: "Picking chips", ...opened(ENGLISH, "chips", "option") };
export const ChipsOpenRtl: Story = {
  name: "Picking chips, right to left",
  ...opened(ARABIC, "chips", "option"),
  parameters: rightToLeft,
};
