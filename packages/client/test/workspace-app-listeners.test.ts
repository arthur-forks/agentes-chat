import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppListener, WorkspaceAppListenerEndings } from "../src/index";
import {
  endingErrorsLeftOut,
  endingRow,
  listenerActs,
  listenerLog,
  listenerNotes,
  listenerReachRows,
  listenerRow,
  listenerStands,
} from "../src/lib/workspace-app-listeners";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

/* An app's Listeners, in words (ADR 0407 §10). */

const NOW = new Date("2026-12-23T12:00:00.000Z");
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE).toISOString();
/** With every space as a plain one: a time keeps its own whole. */
const plain = (text: string | null | undefined) => text?.replace(/[\u00a0\u202f]/g, " ");

const one = (over: Partial<WorkspaceAppListener> = {}): WorkspaceAppListener => ({
  ...{ id: "k1", listener: "whatsapp", key: "+1 555 0100", state: "running", since: ago(90), nextAt: null },
  ...{ stoppedBy: null, stopReason: null, haltedFor: null, restarts: 0, last: null, status: null, together: 0 },
  ...{ app: { id: "a1", handle: "lines", name: "Lines" }, readsAll: true, standing: { state: "live" } as never },
  ...over,
});
const row = (over: Partial<WorkspaceAppListener>) => listenerRow(t, "en", one(over), NOW);
const stands = (over: Partial<WorkspaceAppListener>) => listenerStands(t, "en", one(over), NOW);

describe("one in a list", () => {
  test("is called what the app calls it, and says which of its Listeners it is one of", () => {
    const { title, stateText, facts } = row({ status: "Connected as Ana" });
    expect([title, stateText]).toEqual(["+1 555 0100", "Running"]);
    expect(plain(facts)).toBe("whatsapp · Since today 10:30 AM");
    expect(row({ key: null })).toMatchObject({ title: "whatsapp", facts: expect.not.stringContaining("whatsapp") });
  });

  test("says what it is doing, or why it doesn't run and what became of it", () => {
    expect(row({ status: "Connected as Ana" }).why).toBe("Connected as Ana");
    const waits = row({
      ...{ state: "waiting", nextAt: new Date(NOW.getTime() + 8000).toISOString(), restarts: 3 },
      last: { at: ago(2), reason: "threw" },
    });
    expect([waits.stateText, waits.why]).toEqual(["Waiting to start again", null]);
    expect(plain(waits.facts)).toContain("Starts again today 12:00 PM · Ended 3 times in 24 hours");
    expect(plain(waits.facts)).toEndWith("Last ended today 11:58 AM: its code failed");
    expect(row({ state: "halted", haltedFor: "endings" }).why).toBe("Ended 5 times in a row");
    expect(row({ state: "stopped", stoppedBy: "app", stopReason: "Signed out" }).why).toBe("The app says: Signed out");
    // Its words are hidden from me, or it gave none.
    expect(row({ state: "stopped", stoppedBy: "app" }).why).toBe("The app stopped it");
  });
});

describe("why it doesn't run", () => {
  test("one that runs, or starts by itself, has nothing over it", () => {
    for (const state of ["running", "starting", "waiting"] as const) expect(stands({ state })).toBeNull();
  });

  test("a person's stop is theirs to lift, and an app's own either's", () => {
    expect(plain(stands({ state: "stopped", stoppedBy: "person" })?.text)).toBe(
      "A person stopped it today 10:30 AM. The app can't start it, only a person can.",
    );
    expect(stands({ state: "stopped", stoppedBy: "app", stopReason: "Signed out" })?.text).toEndWith(
      "It runs again once the app or a person starts it. The app says: Signed out",
    );
  });

  test("one that halted with others says how many start with it", () => {
    const together = stands({ state: "halted", haltedFor: "memory", together: 4 });
    expect(together?.title).toBe("The app's code was ended 5 times in a row, for using too much memory.");
    expect(together?.text).toEndWith("Starting it starts 3 more that halted with it.");
    expect(stands({ state: "halted", haltedFor: "endings" })?.text).toEndWith("once someone starts it.");
  });
});

test("a person may start what doesn't run, and stop or restart what does. What only waits for an approval has no button", () => {
  const acts = (over: Partial<WorkspaceAppListener>) => listenerActs(one(over));
  expect(acts({ state: "running" })).toEqual(["restart", "stop"]);
  expect(acts({ state: "waiting" })).toEqual(["restart", "stop"]);
  expect(acts({ state: "stopped", stoppedBy: "person" })).toEqual(["start"]);
  expect(acts({ state: "halted", haltedFor: "endings" })).toEqual(["start"]);
  expect(acts({ state: "paused" })).toEqual(["stop"]);
  expect(acts({ state: "stopped", stoppedBy: "approval" })).toEqual([]);
  expect(acts({ state: "halted", standing: { state: "archived" } as never })).toEqual([]);
});

describe("how it ended", () => {
  type Ending = WorkspaceAppListenerEndings["endings"][number];
  const ending = (over: Partial<Ending>): Ending => ({
    ...{ id: "e1", startedAt: ago(3), endedAt: ago(1), reason: "threw", said: null, failure: null },
    ...over,
  });
  const said = (over: Partial<Ending>) => endingRow(t, "en", ending(over), NOW);

  test("says why, how long it ran, and what its code failed with or said", () => {
    const failure = { cause: "refused" as const, error: { code: "app_error", message: "The line is closed" } as never };
    expect(said({ failure })).toMatchObject({
      ...{ state: "Its code failed", tone: "danger", facts: "Ran 2 min", why: "The line is closed" },
    });
    expect(said({ reason: "app", said: "Signed out" })).toMatchObject({
      ...{ state: "The app stopped it", tone: "neutral", why: "The app says: Signed out" },
    });
  });

  test("a reason of a newer server's says only that it ended", () => {
    expect(said({ reason: "moved_house" })).toMatchObject({ state: "It ended", tone: "neutral" });
  });

  test("errors are said to be left out only to whoever isn't told them, once there is one", () => {
    const failure = { cause: "threw" as const, error: null };
    expect(endingErrorsLeftOut({ readsAll: false }, [ending({ failure })])).toBe(true);
    expect(endingErrorsLeftOut({ readsAll: false }, [ending({})])).toBe(false);
    expect(endingErrorsLeftOut({ readsAll: true }, [ending({ failure })])).toBe(false);
  });
});

test("its log is read from the newest line back, a text for each day, over as many pages as were asked for", () => {
  const line = (text: string, minutes: number, level = "info") => ({ level, text, at: ago(minutes) });
  const day = 24 * 60;
  const log = listenerLog(
    t,
    "en",
    [
      { lines: [line("two", 2), line("one", 1, "error")], next: "b" },
      { lines: [line("four", day), line("three", 3)], next: null },
    ],
    NOW,
  );
  expect(log.map(({ day }) => day)).toEqual(["Today", "Yesterday"]);
  expect(log[0]?.text.split("\n").map((text) => text.split("  ").slice(1))).toEqual([
    ["error", "one"],
    ["two"],
    ["three"],
  ]);
  // Hidden from me: there is nothing to show.
  expect(listenerLog(t, "en", [{ lines: null, next: null }], NOW)).toEqual([]);
});

describe("among what an app may reach", () => {
  test("a person is told that it always runs, and where it may hold a connection open", () => {
    expect(listenerNotes(t, { hosts: ["wss.example.com", "*"] })).toEqual([
      "It runs even when nobody uses the app.",
      "It can hold a connection open to wss.example.com and any public site.",
    ]);
    expect(listenerNotes(t, { hosts: [] })).toHaveLength(1);
  });

  test("what the live Version has and nobody lets it any more comes first, to be asked for again", () => {
    const rows = listenerReachRows(t, {
      listeners: [{ listener: "mail", approvedAt: ago(1), used: true, keys: 2 }],
      listenersMissing: [{ listener: "whatsapp", asked: false }],
    });
    expect(rows).toMatchObject([
      { listener: "whatsapp", missing: true, asked: false },
      { listener: "mail", missing: false, line: "The app started 2" },
    ]);
  });
});
