import { expect, test } from "bun:test";
import { cronSpan } from "../src/cron";

const span = (cron: string, zone: string, from: string, to: string) => {
  const { count, last } = cronSpan(cron, zone, new Date(from), new Date(to));
  return [count, last?.toISOString() ?? null];
};

test("how often a cron came in a stretch, and its last time there", () => {
  // Every minute of a year, less the hour that New York's clocks went through twice.
  expect(span("* * * * *", "America/New_York", "2026-01-01T05:00:00Z", "2027-01-01T05:00:00Z")).toEqual([
    365 * 24 * 60 - 60,
    "2027-01-01T04:59:00.000Z",
  ]);
  // The end isn't in it, the beginning is.
  expect(span("0 3 * * *", "UTC", "2026-03-01T03:00:00Z", "2026-03-04T03:00:00Z")).toEqual([
    3,
    "2026-03-03T03:00:00.000Z",
  ]);
  expect(span("0 9 * * 1", "UTC", "2026-03-03T00:00:00Z", "2026-03-09T09:00:00Z")).toEqual([0, null]);
  // From the second 1:00 of New York's 25 hours to the next midnight is a day by the clock, and no whole one of the cron's.
  expect(span("0 * * * *", "America/New_York", "2026-11-01T05:00:00Z", "2026-11-02T05:00:00Z")).toEqual([
    23,
    "2026-11-02T04:00:00.000Z",
  ]);
  // 2:30 doesn't exist in Berlin on 29 March 2026: it comes at 3:00, and once.
  expect(span("30 2 * * *", "Europe/Berlin", "2026-03-28T12:00:00Z", "2026-03-30T12:00:00Z")).toEqual([
    2,
    "2026-03-30T00:30:00.000Z",
  ]);
});
