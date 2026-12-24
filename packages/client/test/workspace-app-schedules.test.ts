import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppFiring, WorkspaceAppSchedule } from "../src/index";
import {
  firingErrorsLeftOut,
  firingRow,
  scheduleFacts,
  scheduleRow,
  scheduleStands,
  scheduleSwitch,
  timingText,
} from "../src/lib/workspace-app-schedules";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

/* An app's schedules, in words (ADR 0406 §2, §10). */

const NOW = new Date("2026-12-23T12:00:00.000Z");
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR).toISOString();
/** With every space as a plain one: a time keeps its own whole. */
const plain = (text: string | undefined) => text?.replace(/[\u00a0\u202f]/g, " ");

describe("how often", () => {
  const cron = (cron: string, timezone = "America/Sao_Paulo") => plain(timingText(t, "en", { cron, timezone }));

  test("a cron is said in words, with the zone its times are in", () => {
    const said = {
      "0 9 * * *": "Every day, at 9:00 AM",
      "0 9 * * 1-5": "Monday to Friday, at 9:00 AM",
      "0 9 * * 1": "Every Monday at 9:00 AM",
      "0 9,18 * * 1,3": "Every week, Mon and Wed, at 9:00 AM and 6:00 PM",
      "0 9 1,15 * *": "Every month on day 1 and 15, at 9:00 AM",
      "0 9 25 12 *": "Every year on December 25, at 9:00 AM",
      "*/15 * * * *": "Every 15 minutes",
      "5-59/15 * * * *": "Every 15 minutes, from 12:05 AM",
      "*/15 9-17 * * 1-5": "Monday to Friday, every 15 minutes, 9:00 AM to 5:45 PM",
      "30 */2 * * *": "Every 2 hours, from 12:30 AM",
    };
    for (const [written, words] of Object.entries(said)) expect(cron(written)).toBe(`${words} (Brasília time)`);
  });

  test("one that words would tell wrong is shown as it is written", () => {
    // Either of two days, some months, minutes that come unevenly, one hour of every minute.
    for (const written of ["0 9 1 * 1", "0 9 1 1-6 *", "1,2,17 * * * *", "* 9 * * *", "not one"])
      expect(cron(written)).toBe(`By the cron ${written} (Brasília time)`);
    // Hours that don't go evenly into a day start again with it.
    expect(cron("0 */5 * * *")).toBe("Every day, every 5 hours, 12:00 AM to 8:00 PM (Brasília time)");
  });

  test("an interval has no zone, and is said in the largest unit that tells it whole", () => {
    const every = (every: number) => timingText(t, "en", { every });
    expect([60_000, 90 * 60_000, 6 * HOUR, 48 * HOUR].map(every)).toEqual([
      "Every minute",
      "Every 90 minutes",
      "Every 6 hours",
      "Every 2 days",
    ]);
  });
});

const SCHEDULE: WorkspaceAppSchedule = {
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  ...{ schedule: "morning", timing: { every: HOUR }, nextAt: ago(-1), missed: 0, offAt: null, pausedAt: null },
  ...{ last: { slot: ago(1), outcome: "done" }, readsAll: true },
  standing: { state: "live", pauses: [] },
};
const PAUSED = { ...SCHEDULE, pausedAt: ago(2), missed: 3 };
const OFF = { ...SCHEDULE, offAt: ago(2), nextAt: null };
const standing = (state: "paused" | "archived") => ({ state, pauses: [] }) as WorkspaceAppSchedule["standing"];

describe("a schedule", () => {
  const stands = (one: WorkspaceAppSchedule) => scheduleStands(t, "en", one, NOW);

  test("only one it was paused itself is resumed there, and it says what it makes up for", () => {
    expect(stands(SCHEDULE)).toBeNull();
    expect(stands(PAUSED)).toEqual({
      resumes: true,
      text: expect.stringMatching(/kept failing.*missed 3 times/),
    });
    expect(stands({ ...SCHEDULE, missed: 1, standing: standing("paused") })).toEqual({
      resumes: false,
      text: expect.stringMatching(/^Orders is paused.*missed 1 time\./),
    });
    // An Archived app's makes up for nothing: it says no number.
    expect(stands({ ...PAUSED, standing: standing("archived") })).toEqual({
      resumes: false,
      text: expect.not.stringContaining("3"),
    });
    expect(stands(OFF)?.resumes).toBe(false);
    expect(stands({ ...SCHEDULE, timing: null, nextAt: null })?.resumes).toBe(false);
  });

  test("its next time is said only while it will come", () => {
    const next = (one: WorkspaceAppSchedule) => scheduleFacts(t, "en", one, NOW).some(({ key }) => key === "next");
    expect(next(SCHEDULE)).toBe(true);
    for (const one of [PAUSED, OFF, { ...SCHEDULE, standing: standing("paused") }]) expect(next(one)).toBe(false);
    expect(scheduleRow(t, "en", SCHEDULE, NOW).line).toContain("Next");
    for (const one of [PAUSED, OFF]) expect(scheduleRow(t, "en", one, NOW).line).not.toContain("Next");
  });

  test("its row says it is stopped, that the last one failed, and that it never ran", () => {
    expect(scheduleRow(t, "en", PAUSED, NOW).state?.text).toBe("Paused");
    expect(scheduleRow(t, "en", OFF, NOW).state?.text).toBe("Off");
    expect(scheduleRow(t, "en", { ...OFF, last: { slot: ago(1), outcome: "halted" } }, NOW).line).toStartWith("Failed");
    expect(scheduleRow(t, "en", { ...OFF, last: null }, NOW).line).toBe("Not run yet");
  });

  test("the switch does the other of the two, and one no longer declared has none", () => {
    expect(scheduleSwitch(SCHEDULE)).toEqual({ on: true, act: "switch_off" });
    // Paused is not off: whoever switches it off means it to stay so.
    expect(scheduleSwitch(PAUSED)).toEqual({ on: true, act: "switch_off" });
    expect(scheduleSwitch(OFF)).toEqual({ on: false, act: "switch_on" });
    expect(scheduleSwitch({ ...SCHEDULE, timing: null })).toBeNull();
    expect(scheduleSwitch({ ...SCHEDULE, standing: standing("archived") })).toBeNull();
  });
});

describe("a time it ran", () => {
  const FIRING: WorkspaceAppFiring = {
    ...{ id: "f1", slot: ago(3), outcome: "done", missed: 0, skipped: 0, why: null, startedAt: ago(3) },
    ...{ endedAt: ago(3), ms: 1200, attempts: 0, dueAt: null, failure: null, executions: { count: 0, first: [] } },
  };
  const row = (over: Partial<WorkspaceAppFiring>) => firingRow(t, "en", { ...FIRING, ...over }, NOW);

  test("says the times it stood for, the ones passed over as it ran, and when it is tried again", () => {
    expect(row({ missed: 4, skipped: 1 }).facts).toMatch(/for 4 it missed · 1 time skipped/);
    const waits = { outcome: "retrying", attempts: 2, dueAt: ago(-1) } as const;
    expect(row(waits)).toMatchObject({ tone: "warning", state: "Failed, tries again" });
    expect(row(waits).facts).toContain("2 tries failed · Next try");
    // Its moment is past: it is about to be tried.
    expect(row({ ...waits, dueAt: ago(1) }).facts).not.toContain("Next");
  });

  test("one given up says why, and one a newer server ended in another way is left without a word for it", () => {
    expect(row({ outcome: "left", why: "off" }).why).toBe("Someone switched it off");
    expect(row({ outcome: "left", why: "something new" }).why).toBeNull();
    expect(row({ outcome: "something new" as never })).toMatchObject({ state: null, tone: "neutral" });
  });

  test("the executions it started are counted whole, with a way to the first of them", () => {
    const first = [{ id: "e1", function: "fulfil", title: "Order 7" }];
    expect(row({ outcome: "started", executions: { count: 12, first } }).started).toEqual({
      text: "Started 12 executions:",
      first: [{ id: "e1", title: "Order 7" }],
    });
    expect(row({}).started).toBeNull();
  });

  test("errors are said to be left out only to whoever isn't told them, once there is one", () => {
    const failed = { ...FIRING, failure: { kind: "app_error", message: null } as never };
    expect(firingErrorsLeftOut({ readsAll: false }, [FIRING, failed])).toBe(true);
    expect(firingErrorsLeftOut({ readsAll: false }, [FIRING])).toBe(false);
    expect(firingErrorsLeftOut({ readsAll: true }, [failed])).toBe(false);
  });
});
