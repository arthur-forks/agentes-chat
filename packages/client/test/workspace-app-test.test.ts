import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import { ApiError } from "../src/api/http";
import type {
  AppPageAnswer,
  AppPageAsk,
  WorkspaceAppNotReached,
  WorkspaceAppPageTest,
  WorkspaceAppTestRunLine,
} from "../src/api/types";
import {
  appTestPath,
  NOTHING_PLAYED,
  pairingStrip,
  type TestPlay,
  testOver,
  testPlaying,
  testStatesOf,
} from "../src/lib/workspace-app-test";
import { notReachedRows, realCallRows, testRunRow } from "../src/lib/workspace-app-test-runs";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

/* A Version's page opened as a test, and what its runs did (ADR 0412 §9 and §10). */

const TEST: WorkspaceAppPageTest = { of: "a1", version: 2, run: "r1", pairing: null, lends: { account: "calendar" } };

/** What a page's read and its change are answered with this played, and what of it the server was asked. */
async function played(over: Partial<TestPlay>, test: WorkspaceAppPageTest = TEST) {
  const asked: AppPageAsk[] = [];
  const waited: number[] = [];
  const server = async (ask: AppPageAsk): Promise<AppPageAnswer> => {
    asked.push(ask);
    return { ok: true, value: ask.tool };
  };
  const playing = testPlaying({ ...NOTHING_PLAYED, ...over }, { test, page: { reads: ["list"] } }, async (ms) => {
    waited.push(ms);
  });
  const outcome = async (tool: string) => {
    const answer = await playing.call({ tool, input: {}, watch: false }, server);
    return answer.ok
      ? "answered"
      : [answer.error.code, answer.error.reason ?? answer.error.what].filter(Boolean).join(" ");
  };
  return { read: await outcome("list"), change: await outcome("add"), asked, waited };
}

describe("the states a page can't reach alone", () => {
  test("each is played in the server's place, which hears nothing of what is refused", async () => {
    const real = await played({});
    expect(real).toMatchObject({ read: "answered", change: "answered", waited: [] });
    expect(real.asked.map(({ played }) => played)).toEqual([
      { run: "r1", level: "edit" },
      { run: "r1", level: "edit" },
    ]);

    const paused = await played({ state: "paused" });
    expect(paused).toMatchObject({ read: "answered", change: "paused person" });
    expect(paused.asked.map(({ tool }) => tool)).toEqual(["list"]);

    const reads = await played({ state: "failing_reads" });
    expect(reads).toMatchObject({ read: "failed", change: "answered" });
    expect(reads.asked.map(({ tool }) => tool)).toEqual(["add"]);

    const writes = await played({ state: "failing_writes" });
    expect(writes).toMatchObject({ read: "answered", change: "failed" });
    expect(writes.asked.map(({ tool }) => tool)).toEqual(["list"]);

    const slow = await played({ state: "slow_reads" });
    expect(slow).toMatchObject({ read: "answered", change: "answered" });
    expect(slow.waited).toHaveLength(1);
  });

  test("not lent is refused by the account that is asked, or by what the person sees, and only where one is asked", async () => {
    expect(await played({ state: "not_lent" })).toMatchObject({ read: "not_lent calendar", asked: [] });
    const view = { ...TEST, lends: { account: null } };
    expect(await played({ state: "not_lent" }, view)).toMatchObject({ change: "not_lent view", asked: [] });
    expect(testStatesOf(TEST)).toContain("not_lent");
    expect(testStatesOf({ lends: null })).not.toContain("not_lent");
  });

  test("whoever looks can only use it: the app's code is told so with each call", async () => {
    const { asked } = await played({ level: "use" });
    expect(asked[0]?.played).toEqual({ run: "r1", level: "use" });
  });
});

describe("the strip where a number is paired", () => {
  const NOW = Date.parse("2026-12-25T12:00:00Z");
  const strip = (pairing: Partial<NonNullable<WorkspaceAppPageTest["pairing"]>>, route = "/phones") =>
    pairingStrip(t, { at: ["/phones"], until: null, startable: false, ...pairing }, route, NOW);

  test("stands on that page alone, with the minutes that are left and the way to end it", () => {
    expect(strip({ until: "2026-12-25T12:11:20Z" })).toMatchObject({
      line: "A number paired here is for this test only. It stays connected for 12 more minutes.",
      act: "stop",
    });
    expect(strip({ until: "2026-12-25T12:11:20Z" }, "/phones/?new=1")?.act).toBe("stop");
    expect(strip({ until: "2026-12-25T12:11:20Z" }, "/orders")).toBeNull();
    expect(pairingStrip(t, null, "/phones", NOW)).toBeNull();
  });

  test("once it ended it can be started, and before anything was paired there is nothing to start", () => {
    expect(strip({ until: "2026-12-25T11:59:59Z" })).toMatchObject({ act: "start", label: "Start it for 15 minutes" });
    expect(strip({ startable: true })?.act).toBe("start");
    expect(strip({})).toEqual({ line: "A number paired here is for this test only.", act: null, label: "" });
  });
});

test("another test is offered once one is over, and not to who may no longer open any", () => {
  expect(testOver(t, new ApiError(410, "workspace_app.test_over", "Over"))).toMatchObject({ again: true });
  expect(testOver(t, new ApiError(403, "workspace_app.not_editor", "No"))).toMatchObject({ again: false });
  expect(testOver(t, undefined)).toBeNull();
});

test("a route of the app follows the test's own address", () => {
  expect(appTestPath("o1", "shop", 2)).toBe("/org/o1/app-tests/shop/2");
  expect(appTestPath("o1", "shop", 2, "/orders/7?x=1")).toBe("/org/o1/app-tests/shop/2/orders/7?x=1");
});

describe("the runs of a test", () => {
  const NOW = new Date("2026-12-25T12:00:00Z");
  const AT = "2026-12-25T11:00:00Z";
  const run: WorkspaceAppTestRunLine = {
    ...{ id: "r1", version: 2, does: "tool", name: "add", at: AT, ms: 1200, person: "Ana Prado", agent: "Leo" },
    ...{ failure: null, notDelivered: 2, realCalls: 0 },
  };

  test("a line says what was tried, for whom, and only the counts there are", () => {
    const row = testRunRow(t, "en", run, { withVersion: true, now: NOW });
    expect(row).toMatchObject({ title: "Called add", why: null, counts: ["2 not delivered"] });
    expect(row.facts).toStartWith("Version 2 · By Leo for Ana Prado · ");
    expect(
      testRunRow(t, "en", { ...run, does: "page", name: null, ms: null, agent: null }, { now: NOW }),
    ).toMatchObject({
      title: "Opened its page",
    });
  });

  const rows = (one: Partial<WorkspaceAppNotReached>) =>
    notReachedRows(
      t,
      "en",
      [{ what: "post", at: AT, kind: null, place: null, to: null, people: [], said: null, ...one }],
      { orgId: "o1", app: "shop", version: 2 },
    )[0];

  test("each thing nobody got says what it is, for whom, and where it would have led in this test", () => {
    expect(rows({ place: "Team channel", said: { text: "**Hello**", link: "/orders/7" } })).toMatchObject({
      ...{ title: "Message in Team channel", text: "**Hello**", opens: "/org/o1/app-tests/shop/2/orders/7" },
    });
    expect(
      rows({ what: "notice", people: ["Ana Prado", "Rui Lima"], said: { title: "Late", waits: true } }),
    ).toMatchObject({ title: "Notification", to: "To Ana Prado and Rui Lima", head: "Late", waits: true });
    expect(rows({ what: "notice", to: "audience", said: { title: "Late" } })).toMatchObject({
      to: "To everyone who can use the app",
    });
    expect(
      rows({
        ...{ what: "make", kind: "tasks", place: "Team channel" },
        said: { title: "Call back", labels: ["desk"], priority: "high", due: "2026-12-31" },
      }),
    ).toMatchObject({ title: "New task", facts: ["Team channel", "desk", "High", "Dec 31, 2026"] });
  });

  test("a link that would leave the app leads nowhere, and whoever reads the facts reads no words", () => {
    expect(rows({ said: { link: "https://example.com" } })).toMatchObject({ opens: null });
    expect(rows({ what: "notice", people: ["Ana Prado"] })).toMatchObject({
      head: null,
      text: null,
      to: "To Ana Prado",
    });
  });

  test("a real call says where it went and what came back", () => {
    const calls = [{ host: "api.example.com", method: "POST", status: 503, error: null, at: AT }];
    expect(realCallRows(t, "en", { calls })).toMatchObject([
      { host: "api.example.com", failed: true, line: "POST · 503" },
    ]);
  });
});
