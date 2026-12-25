import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppExecution, WorkspaceAppHaltedOn, WorkspaceAppStep, WorkspaceAppStepLine } from "../src/index";
import {
  countText,
  executionActs,
  executionFacts,
  failureSaid,
  groupActs,
  haltedNotice,
  haltedOnOf,
  jsonText,
  needRow,
  pickedStep,
  stepRow,
  textHead,
  tryRows,
} from "../src/lib/workspace-app-activity";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

/* What a Workspace app does and did, in words (ADR 0405 §11). */

const NOW = new Date("2026-12-23T12:00:00.000Z");
const AT = "2026-12-23T11:00:00.000Z";
const STEP: WorkspaceAppStepLine = {
  ...{ id: "s1", kind: "do", name: "charge", nth: 0, state: "done", aside: false, tries: 1 },
  ...{ dueAt: null, startedAt: AT, endedAt: "2026-12-23T11:00:02.000Z" },
};
const stepWith = (over: Partial<WorkspaceAppStep>): WorkspaceAppStep => ({
  ...STEP,
  ...{ readsAll: true, failure: null, result: null, options: null, waitsFor: null, calls: [] },
  outside: { calls: [], more: false },
  ...over,
});
const EXECUTION: WorkspaceAppExecution = {
  id: "e1",
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  ...{ function: "fulfil", title: "Order 7", state: "halted", version: 3, readsAll: true, link: null },
  halted: { why: "step_failed", step: "charge", stepId: "s1", at: AT, failure: null },
  startedBy: { via: "page", person: "Joana Prado", agent: null, webhook: null, execution: null },
  ...{ movesTo: null, startedAt: AT, startsAt: AT, beganAt: AT, endedAt: null, detailed: true },
  ...{ input: null, result: null, log: null, steps: { count: 1, notDone: 1 } },
  acts: { cancel: true, retry: { same: 3, current: null, before: null } },
};

describe("deciding", () => {
  const labels = (retry: WorkspaceAppExecution["acts"]["retry"]) =>
    executionActs(t, { ...EXECUTION, acts: { cancel: true, retry } }).map(({ label }) => label);

  test("the Version that repairs it leads, and each says which it goes on with once there is a choice", () => {
    expect(labels({ same: 3, current: null, before: null })).toEqual(["Try again", "Cancel execution"]);
    expect(labels({ same: 3, current: 5, before: 2 })).toEqual([
      "Try again on Version 5",
      "Try again on Version 3",
      "Try again on Version 2",
      "Cancel execution",
    ]);
  });

  test("those that would halt again at once are only cancelled, alone and together", () => {
    const on: WorkspaceAppHaltedOn = { function: "fulfil", why: "too_many_steps", step: null };
    const retry = { same: false, current: null };
    expect(groupActs(t, on, { count: 2, cancel: true, retry }).map(({ key }) => key)).toEqual(["cancel"]);
    const halted = { ...on, stepId: null, at: AT, failure: null };
    expect(haltedNotice(t, "en", { ...EXECUTION, halted }, NOW)?.line).toContain("it can only be cancelled");
  });

  test("an address that names no way of halting asks for no group", () => {
    expect(haltedOnOf({ function: "fulfil", why: "step_failed", step: "charge" })).toEqual({
      ...{ function: "fulfil", why: "step_failed", step: "charge" },
    });
    expect(haltedOnOf({ function: "fulfil", why: "made up" })).toBeNull();
    expect(haltedOnOf({ why: "step_failed" })).toBeNull();
  });
});

describe("in words", () => {
  test("a count the server stopped at says there are more", () => {
    expect([countText("en", 10_000), countText("en", 10_001)]).toEqual(["10,000", "10,000+"]);
  });

  test("a failure of a newer server's kind still reads as one", () => {
    const failure = { cause: "eclipse" as never, error: null };
    expect(failureSaid(t, failure)).toEqual({ cause: "agentes.chat couldn't run it", said: null });
  });

  test("one started by another leads to it, and one that waits to start says when", () => {
    const parent = { id: "e0", function: "import", title: "" };
    const startedBy = { ...EXECUTION.startedBy, via: "execution", execution: parent } as never;
    const facts = executionFacts(
      ...([t, "en", { ...EXECUTION, startedBy, beganAt: null, startsAt: "2026-12-24T12:00:00.000Z" }, NOW] as const),
    );
    expect(facts.find(({ key }) => key === "startedBy")).toMatchObject({ value: "import", execution: "e0" });
    expect(facts.map(({ key }) => key)).toContain("starts");
  });

  test("JSON is laid out, a text alone loses its quotes, and one cut in the middle stays as it came", () => {
    expect([jsonText('"Paid"'), jsonText('{"a":1}'), jsonText('{"a":')]).toEqual(["Paid", '{\n  "a": 1\n}', '{"a":']);
    expect(textHead("short")).toBeNull();
    expect(textHead("x".repeat(5000))?.length).toBeLessThan(1000);
  });
});

describe("Steps", () => {
  test("the page picks the one it halted on, else the first that isn't done, else the last", () => {
    const steps = [STEP, { ...STEP, id: "s2", state: "again" as const }, { ...STEP, id: "s3" }];
    expect(pickedStep(steps, "s3")).toBe("s3");
    // The halted one isn't among those that are read yet.
    expect(pickedStep(steps, "s9")).toBe("s2");
    expect(pickedStep([STEP, { ...STEP, id: "s4" }], null)).toBe("s4");
    expect(pickedStep([], null)).toBeUndefined();
  });

  test("one says when it is tried again, and which of its name it is", () => {
    const dueAt = "2026-12-23T12:05:00.000Z";
    const row = stepRow(t, "en", { ...STEP, nth: 2, state: "again", tries: 2, dueAt, endedAt: null }, NOW);
    expect(row.title).toBe("charge (3)");
    expect(row.state).toStartWith("Next try ");
    expect(row.facts).toBe("2 tries");
  });

  test("a try the server cut off isn't called a failure of the code, and the one that runs is going on", () => {
    const failure = { cause: "ended" as const, error: null };
    const base = { log: null, changes: {}, at: AT };
    const calls = [
      { ...base, ended: null, failure: null, counted: false },
      { ...base, ended: null, failure: null, counted: false },
      { ...base, ended: AT, failure, counted: false },
      { ...base, ended: AT, failure, counted: true },
    ];
    expect(
      tryRows(t, "en", stepWith({ state: "running", calls }), NOW).map(({ title, state }) => [title, state]),
    ).toEqual([
      ["Try 4", "Going on"],
      ["Try 3", "Cut off, and doesn't count"],
      ["Try 2", "Cut off, and doesn't count"],
      ["Try 1", "Failed"],
    ]);
  });
});

test("the messages an app is told of no more say why, how many it missed, and are resumed in their row", () => {
  const failure = { cause: "threw", error: null };
  const row = needRow(t, "en", { kind: "messages", since: AT, skipped: 5, failure }, NOW);
  expect(row).toMatchObject({ title: "Messages it hears", opens: { again: "Resume" } });
  expect(row.why).toHaveLength(2);
  expect(row.line).toStartWith("5 skipped · since ");
  const lost = needRow(t, "en", { kind: "taken_back", need: "orders", since: AT, failure }, NOW);
  expect(lost).toMatchObject({ title: "orders", opens: { again: "Try again" } });
  expect(lost.why).toEqual(["Taken back, but it may still keep copies", row.why[1] as string]);
});
