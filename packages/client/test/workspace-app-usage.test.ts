import { describe, expect, test } from "bun:test";
import { en } from "@agenteschat/i18n";
import i18next from "i18next";
import type { AppNotification, WorkspaceAppsUsage, WorkspaceAppUsage } from "../src/api/types";
import { appOfNotice, appToldTitle } from "../src/lib/app-notices";
import { appStateTarget, isAppStateNotice } from "../src/lib/notifications";
import { appsUsageView, usageRows } from "../src/lib/workspace-app-usage";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
const { t } = i18n;

const days = (...seconds: number[]) => seconds.map((one, i) => ({ day: `2026-12-${20 + i}`, seconds: one }));
const usage = (its: Partial<WorkspaceAppUsage>): WorkspaceAppUsage => ({
  computing: days(0, 0, 0),
  counts: [],
  bytes: { database: 0, files: 0, source: 0 },
  ...its,
});
const count = (measure: string, word: string, total = 5) => ({ measure, word, today: 1, total });

describe("what an app used", () => {
  test("each count has its words, and the limits it met say which", () => {
    const { did, stopped, kept } = usageRows(t, "en", {
      ...usage({
        counts: [
          count("refusals", "limit_reached.calls_in_flight", 1200),
          count("refusals", "rate_limited.posts_a_day"),
          count("refusals", "sql_refused"),
          count("refusals", "sql_refused.size"),
          count("refusals", "limit_reached.something_new"),
          count("kills", "memory"),
          count("calls", "schedule"),
          count("calls", "agent"),
          count("outside", ""),
        ],
      }),
      bytes: { database: 0, files: 0, source: 2048 },
    });
    expect(did.map(({ title }) => title)).toEqual(["Calls from agents", "Calls from its schedules", "Outside calls"]);
    expect(stopped.map(({ title }) => title)).toEqual([
      "Too many calls at the same time",
      "How often it can post in a day",
      "A statement its data doesn't allow",
      "How large a statement on its data may be",
      "What one app may use",
      "The app used too much memory",
    ]);
    expect(stopped[0]?.line).toBe("Today: 1. Last 3 days: 1,200.");
    expect(kept.at(-1)).toMatchObject({ title: "Source code", line: "2 kB" });
  });

  test("a measure or a reason of a newer server's is left out, not shown as a code", () => {
    const { did, stopped } = usageRows(t, "en", {
      ...usage({ counts: [count("dances", ""), count("calls", "telepathy"), count("refusals", "too_blue")] }),
    });
    expect([did, stopped]).toEqual([[], []]);
  });

  test("the days are compared with the one that computed most, and none has no columns", () => {
    const { computing } = usageRows(t, "en", usage({ computing: days(120, 0, 1.5) }));
    expect(computing).toMatchObject({ today: "1.5 s", total: "2 min" });
    expect(computing.bars?.map(({ value }) => value)).toEqual([100, 0, 8]);
    expect(usageRows(t, "en", usage({})).computing).toMatchObject({ today: "0 s", bars: null });
  });
});

describe("a workspace's limits for its apps", () => {
  const all = (its: { count?: number; apps?: number | null; today?: number; limit?: number | null; paused?: true }) =>
    appsUsageView(t, "en", {
      apps: { count: its.count ?? 3, limit: its.apps ?? null },
      computing: {
        today: its.today ?? 0,
        limit: its.limit ?? null,
        pausedUntil: its.paused ? "2026-12-25T00:00:00.000Z" : null,
        days: days(0, its.today ?? 0),
      },
      most: its.today
        ? ["Orders", "Stock", "Visits", "Shifts"].map((name) => ({ id: name, handle: name, name, seconds: 9 }))
        : [],
    } satisfies WorkspaceAppsUsage);

  test("with none set the numbers stand by themselves, with nothing to compare them to", () => {
    const { apps, today, room } = all({ today: 90_000 });
    expect(apps).toMatchObject({ value: "3 · No limit", level: null, line: null });
    expect(today).toMatchObject({ value: "25 h · No limit", level: null });
    expect(room).toBeNull();
  });

  test("under it, at 80% and once it is used up", () => {
    expect(all({ today: 60, limit: 3600 }).today).toMatchObject({ value: "1 min of 1 h", level: "ok" });
    const near = all({ today: 2880, limit: 3600 });
    expect(near.today).toMatchObject({ level: "near", lines: ["Most of it: Orders, Stock, and Visits."] });
    expect(near.room).toBe("today");
    expect(all({ today: 3600, limit: 3600, paused: true }).today).toMatchObject({
      level: "full",
      lines: [
        "The workspace's apps reached today's computing limit and are paused until tomorrow.",
        "Most of it: Orders, Stock, and Visits.",
      ],
    });
  });

  test("a full number of apps says the way to make another", () => {
    expect(all({ count: 10, apps: 10 }).apps).toMatchObject({
      value: "10 of 10",
      level: "full",
      line: "This workspace has 10 of 10 apps. Archive or delete one to make another.",
    });
    expect(all({ count: 10, apps: 10 }).room).toBe("apps");
  });
});

describe("the notices", () => {
  const notice = (kind: AppNotification["kind"], latest: object, source: object = {}) =>
    ({ kind, latest, source, count: 1 }) as unknown as AppNotification;

  test("an owner's names the app and the limit, wears its mark and opens its Usage", () => {
    const n = notice("workspace_app_limit", { reason: "store_full.app" }, { workspaceAppId: "a1", label: "Orders" });
    expect(appToldTitle(t, n, "me", "en")).toBe("Orders reached a limit: how much data it may keep");
    expect(appOfNotice(n)).toEqual({ id: "a1", name: "Orders" });
    expect(isAppStateNotice(n.kind)).toBe(true);
    expect(appStateTarget("a1", n.latest, n.kind)).toMatchObject({ params: { app: "a1" }, search: { tab: "usage" } });
  });

  test("the workspace's names the apps that used most, or none where they are gone, and opens their list", () => {
    const said = (names: string[]) =>
      appToldTitle(t, notice("workspace_app_computing", { percent: 80, names }), "me", "en");
    expect(said(["Orders", "Stock"])).toBe(
      "The workspace's apps used 80% of today's computing limit. Most of it: Orders and Stock.",
    );
    expect(said([])).toBe("The workspace's apps used 80% of today's computing limit");
    expect(appStateTarget(undefined, {}, "workspace_app_computing")).toMatchObject({
      params: { section: "connectors" },
    });
  });
});
