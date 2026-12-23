import type { ReactNode } from "react";

/** How a number moved: "+12% on last week", and whether that is up. */
export interface ChartDelta {
  text: string;
  up: boolean;
}

/**
 * What a chart shows. The same shapes a dashboard's widgets have, and as much as fits one: 24 points on `bars`, a `line`
 * or a `spark`, with a label for each; 8 rows on a `rank`, 6 on a `status`; 182 `days`; 2 to 6 steps, 2 to 5 parts.
 * Past that nothing is drawn, and the app's log says why.
 */
export type ChartSpec =
  /** One number, how it moved, and its trend as a small line. */
  | {
      kind: "kpi";
      value: number;
      prefix?: string;
      suffix?: string;
      delta?: ChartDelta;
      note?: string;
      spark?: number[];
      sparkLabels?: string[];
    }
  /** How much of a goal is done, from 0 to 100. */
  | { kind: "goal"; pct: number; line: string; note?: string }
  | { kind: "bars"; labels: string[]; values: number[]; alertIndex?: number; unit?: string; note?: string }
  | { kind: "line"; labels: string[]; values: number[]; unit?: string; note?: string }
  /** Two to four numbers side by side. */
  | {
      kind: "stats";
      items: {
        label: string;
        value: number;
        prefix?: string;
        suffix?: string;
        delta?: ChartDelta;
        spark?: number[];
      }[];
      note?: string;
    }
  | { kind: "rank"; rows: { label: string; value: number; delta?: ChartDelta }[]; unit?: string; note?: string }
  /** One value a day, up to `end`. */
  | { kind: "days"; end: string; values: number[]; unit?: string; note?: string }
  /** Whether each thing works, with its last checks from 0 to 1. */
  | {
      kind: "status";
      rows: { label: string; state: "ok" | "warn" | "down"; value: string; checks: number[] }[];
      note?: string;
    }
  | { kind: "funnel"; steps: { label: string; value: number }[]; note?: string }
  /** The parts of a whole. */
  | { kind: "share"; parts: { label: string; value: number }[]; unit?: string; note?: string };

export interface ChartProps {
  className?: string;
  /** What it shows, read aloud. */
  label: string;
  spec: ChartSpec;
  /**
   * How tall it is.
   * @default "md"
   */
  size?: "sm" | "md" | "lg";
  /** In place of a chart with nothing to draw: an `Empty`. */
  empty?: ReactNode;
}

/** A chart, drawn as the dashboards draw theirs. */
export declare function Chart(props: ChartProps): ReactNode;
