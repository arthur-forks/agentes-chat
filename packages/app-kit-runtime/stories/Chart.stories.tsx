import type { ChartSpec } from "@agenteschat/app-kit/chart";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Card, Empty, Grid } from "../src";
import { Chart } from "../src/pieces/chart";
import { accented, inApp, rightToLeft } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

const meta = { title: "App kit/Chart", component: Chart, ...inApp } satisfies Meta;
export default meta;
type Story = StoryObj;

const WEEK = [12, 19, 8, 24, 31, 44, 27];
/** Every kind of chart, over the same made-up week. */
const specs = (w: Words, days: string[], big = 1): ChartSpec[] => [
  {
    kind: "kpi",
    value: 1284 * big,
    prefix: "$",
    delta: { text: "+12%", up: true },
    note: w.section,
    spark: WEEK,
    sparkLabels: days,
  },
  { kind: "goal", pct: 64, line: w.meta, note: w.section },
  { kind: "bars", labels: days, values: WEEK.map((v) => v * big), alertIndex: 5, note: w.section },
  { kind: "line", labels: days, values: WEEK.map((v) => v * big), unit: w.unit, note: w.section },
  {
    kind: "stats",
    items: w.states.slice(0, 3).map((s, i) => ({ label: s.title, value: (i + 1) * 7 * big, spark: WEEK })),
  },
  {
    kind: "rank",
    rows: w.states.map((s, i) => ({
      label: s.title,
      value: (40 - i * 9) * big,
      delta: { text: "+3", up: i % 2 === 0 },
    })),
  },
  { kind: "days", end: "2026-11-10", values: Array.from({ length: 91 }, (_, i) => (i * 7) % 13), note: w.section },
  {
    kind: "status",
    rows: w.states.slice(0, 3).map((s, i) => ({
      label: s.title,
      state: (["ok", "warn", "down"] as const)[i] ?? "ok",
      value: `${99 - i * 20}%`,
      checks: WEEK.map((_, at) => (at < i * 2 ? 0.2 : 1)),
    })),
  },
  { kind: "funnel", steps: w.steps.map((s, i) => ({ label: s.title, value: (100 - i * 22) * big })) },
  { kind: "share", parts: w.states.map((s, i) => ({ label: s.title, value: (i + 1) * 10 * big })), unit: w.unit },
];
/** A few kinds in a picture: one much taller than a phone's window isn't pictured the same way twice. */
const SCENES = {
  "over time": ["kpi", "bars", "line", "days"],
  figures: ["goal", "stats", "rank"],
  "of parts": ["status", "funnel", "share"],
} satisfies Record<string, ChartSpec["kind"][]>;
const scene = (kinds: keyof typeof SCENES, w: Words, days: string[], big?: number) => (
  <Grid cells="wide">
    {specs(w, days, big)
      .filter((spec) => (SCENES[kinds] as string[]).includes(spec.kind))
      .map((spec) => (
        <Card key={spec.kind} title={w.title}>
          <Chart label={w.title} spec={spec} />
        </Card>
      ))}
  </Grid>
);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_AR = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
const LONG_DAYS = DAYS.map((d) => `${d}, December 2026`);
const MILLIONS = 987654;

export const OverTime: Story = {
  name: "Over time",
  render: () => scene("over time", ENGLISH, DAYS),
  tags: ["mid-width"],
};
export const Figures: Story = { render: () => scene("figures", ENGLISH, DAYS) };
export const OfParts: Story = { name: "Of parts", render: () => scene("of parts", ENGLISH, DAYS) };
export const OverTimeWithAccent: Story = {
  name: "Over time, with a workspace's accent",
  render: () => scene("over time", ENGLISH, DAYS),
  parameters: accented,
};
export const FiguresWithAccent: Story = {
  name: "Figures, with a workspace's accent",
  render: () => scene("figures", ENGLISH, DAYS),
  parameters: accented,
};
export const OfPartsWithAccent: Story = {
  name: "Of parts, with a workspace's accent",
  render: () => scene("of parts", ENGLISH, DAYS),
  parameters: accented,
};
export const OverTimeRtl: Story = {
  name: "Over time, right to left",
  render: () => scene("over time", ARABIC, DAYS_AR),
  parameters: rightToLeft,
};
export const FiguresRtl: Story = {
  name: "Figures, right to left",
  render: () => scene("figures", ARABIC, DAYS_AR),
  parameters: rightToLeft,
};
export const OfPartsRtl: Story = {
  name: "Of parts, right to left",
  render: () => scene("of parts", ARABIC, DAYS_AR),
  parameters: rightToLeft,
};
export const OverTimeWorst: Story = {
  name: "Over time, longest words and millions",
  render: () => scene("over time", WORST, LONG_DAYS, MILLIONS),
  tags: ["narrow"],
};
export const FiguresWorst: Story = {
  name: "Figures, longest words and millions",
  render: () => scene("figures", WORST, LONG_DAYS, MILLIONS),
  tags: ["narrow"],
};
export const OfPartsWorst: Story = {
  name: "Of parts, longest words and millions",
  render: () => scene("of parts", WORST, LONG_DAYS, MILLIONS),
  tags: ["narrow"],
};
export const Sizes: Story = {
  render: () => (
    <Grid>
      {(["sm", "md", "lg"] as const).map((size) => (
        <Card key={size} title={size}>
          <Chart label="Orders by day" size={size} spec={{ kind: "bars", labels: DAYS, values: WEEK }} />
        </Card>
      ))}
    </Grid>
  ),
};
export const Bare: Story = {
  name: "Nothing to draw",
  render: () => (
    <Card title="Orders by day">
      <Chart
        label="Orders by day"
        spec={{ kind: "bars", labels: [], values: [] }}
        empty={<Empty title="No orders this week" icon="calendar" />}
      />
    </Card>
  ),
};
