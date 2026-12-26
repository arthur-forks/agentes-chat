/**
 * What a Workspace app tells people itself (ADR 0409 §11), as the web and the phone say it. In the inbox one row stands
 * for all an app has open for me (`group`); the app's own list has each by itself. Its words are the app's, as it wrote
 * them: text, never markup.
 */
import { APP_KILLS_IN_A_ROW, APP_LISTENER_ENDINGS_IN_A_ROW } from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import type { AppNotification, WorkspaceAppCount, WorkspaceAppEntry } from "../api/types";
import { dateFormat } from "./format";
import { appLimitTitle } from "./workspace-app-usage";

export const isAppNotice = (n: Pick<AppNotification, "kind">): boolean => n.kind === "workspace_app_notice";

/** Work of an app is Halted, or was dropped as nobody decided on it: executions (ADR 0405 §6), or calls (ADR 0406 §5). */
export const isHaltedNotice = ({ kind }: Pick<AppNotification, "kind">): boolean =>
  kind === "workspace_app_halted" || kind === "workspace_app_halted_over";

/** The app that speaks in a notice, needs somebody in its browser, spoke too much, met a limit or has Halted work: its mark is the notice's face. Null for any other. */
export const appOfNotice = (n: Pick<AppNotification, "kind" | "source">): { id: string; name: string } | null =>
  (isAppNotice(n) ||
    n.kind === "workspace_app_hand_off" ||
    isHaltedNotice(n) ||
    n.kind === "workspace_app_noisy" ||
    n.kind === "workspace_app_limit" ||
    n.kind === "workspace_app_update") &&
  n.source.workspaceAppId
    ? { id: n.source.workspaceAppId, name: n.source.label ?? "" }
    : null;

/** The app a row stands for with all it has open, or null: one notification, which opens by itself. */
export const appGroupOf = (n: Pick<AppNotification, "kind" | "group" | "source">): string | null =>
  (isAppNotice(n) && n.group && n.group.open > 1 && n.source.workspaceAppId) || null;

/** One that a push named: with a single one waiting it is about that one, whatever else the app has open. */
export const pushedNotice = (n: AppNotification): AppNotification =>
  isAppNotice(n) && n.waiting && n.group?.waiting === 1 ? { ...n, group: undefined } : n;

/** The app's own words, or what stands for the ones past a day's limit. Null for any other notice. */
export function appNoticeTitle(
  t: TFunction,
  n: Pick<AppNotification, "kind" | "latest" | "source" | "count">,
  now = new Date(),
): string | null {
  if (!isAppNotice(n)) return null;
  const app = n.source.label ?? "";
  if (!n.latest.more) return n.latest.title || app;
  // The limit's day turns at midnight UTC (ADR 0413 §2).
  const today = n.latest.day === now.toISOString().slice(0, 10);
  return t(today ? "workspaceApps.notices.moreToday" : "workspaceApps.notices.more", { app, count: n.count });
}

/** An app that sent someone more than a day takes, told to whoever looks after it. Null for any other notice. */
function noisyAppTitle(
  t: TFunction,
  n: Pick<AppNotification, "kind" | "latest" | "source">,
  meId: string | null | undefined,
): string | null {
  if (n.kind !== "workspace_app_noisy") return null;
  const [app, name, limit] = [n.source.label ?? "", n.latest.names?.[0] ?? "", n.latest.limit ?? 0];
  return n.source.userId === meId
    ? t("workspaceApps.notices.noisyYou", { app, limit })
    : t("workspaceApps.notices.noisy", { app, name, limit });
}

/** Why work Halted, as its notice says it. A reason of a newer server's is left out. */
const HALTED = [
  "step_failed",
  "another_path",
  "body_failed",
  "too_many_steps",
  "too_old",
  "restored",
  "files_lost",
  "not_declared",
  "taken_back",
] as const;

/** Calls of outside services that wait for a person's decision, or waited too long for one. */
function haltedCallsTitle(t: TFunction, { kind, latest, source }: Pick<AppNotification, "kind" | "latest" | "source">) {
  const { halted: count = 1, webhook, reason } = latest;
  const said = { app: source.label ?? "", webhook, count };
  if (kind === "workspace_app_halted_over") return t("workspaceApps.halted.callsOver", said);
  // What a call failed with, its webhook's page says.
  const why = reason === "failed" ? "body_failed" : HALTED.find((one) => one === reason);
  return why
    ? t("workspaceApps.halted.callsBecause", { ...said, why: t(`workspaceApps.halted.why.${why}`, { step: "" }) })
    : t("workspaceApps.halted.calls", said);
}

/** Whether what is Halted are Listeners: one's that kept ending, or all as the app's code kept being ended at a limit. */
export const isHaltedListener = ({ kind, latest }: Pick<AppNotification, "kind" | "latest">): boolean =>
  kind === "workspace_app_halted" &&
  (Boolean(latest.listener) || latest.reason === "memory" || latest.reason === "computing");

/** Listeners that run again once a person starts them (ADR 0407 §6). */
function haltedListenersTitle(t: TFunction, { latest, source }: Pick<AppNotification, "latest" | "source">) {
  const { listener, reason, halted: count = 1 } = latest;
  const app = source.label ?? "";
  if (!listener)
    return t(`workspaceApps.halted.${reason === "memory" ? "listenersMemory" : "listenersComputing"}`, {
      ...{ app, times: APP_KILLS_IN_A_ROW },
    });
  return t("workspaceApps.halted.listener", { app, listener, count, times: APP_LISTENER_ENDINGS_IN_A_ROW });
}

/** What became of an account, and the app's code never took (ADR 0408 §8). */
function haltedChangesTitle(
  t: TFunction,
  { kind, latest, source }: Pick<AppNotification, "kind" | "latest" | "source">,
) {
  const { account = "", halted: count = 1 } = latest;
  const said = { app: source.label ?? "", account, count };
  return kind === "workspace_app_halted_over"
    ? t("workspaceApps.halted.changesOver", said)
    : t("workspaceApps.halted.changes", said);
}

/** Many accounts of one kind that need reconnecting. Null for one alone, and for any other notice. */
function accountsTitle(t: TFunction, { kind, latest, source }: Pick<AppNotification, "kind" | "latest" | "source">) {
  if (kind !== "workspace_app_account" || (latest.accounts ?? 1) < 2) return null;
  return t("workspaceApps.accounts.noticeMany", { app: source.label ?? "", count: latest.accounts });
}

/** Executions that wait for a person's decision, or waited too long for one. Null for any other notice. */
function haltedTitle(t: TFunction, n: Pick<AppNotification, "kind" | "latest" | "source">): string | null {
  if (!isHaltedNotice(n)) return null;
  // None of it is halted: it goes on by itself.
  const { computer } = n.latest;
  if (computer) return t("workspaceApps.halted.computer", { app: n.source.label ?? "", computer });
  if (n.latest.webhook !== undefined) return haltedCallsTitle(t, n);
  if (n.latest.account !== undefined) return haltedChangesTitle(t, n);
  if (n.latest.takenBack) return t("workspaceApps.halted.takenBack", { app: n.source.label ?? "" });
  if (n.latest.messages)
    return t("workspaceApps.halted.messages", { app: n.source.label ?? "", count: n.latest.halted ?? 1 });
  if (isHaltedListener(n)) return haltedListenersTitle(t, n);
  // One that failed waits for nobody: it is told, and paused after a few more.
  if (n.latest.schedule) {
    const { schedule, halted: count = 1 } = n.latest;
    const said = { app: n.source.label ?? "", schedule, count };
    return count === 1 ? t("workspaceApps.halted.scheduleOnce", said) : t("workspaceApps.halted.schedule", said);
  }
  const { halted: count = 1, reason, step } = n.latest;
  const said = { app: n.source.label ?? "", count };
  if (n.kind === "workspace_app_halted_over") return t("workspaceApps.halted.over", said);
  const why = HALTED.find((one) => one === reason);
  // An older notice, or one whose Step has no name, says less.
  if (!why || (why === "step_failed" && !step)) return t("workspaceApps.halted.waits", said);
  return t("workspaceApps.halted.because", { ...said, why: t(`workspaceApps.halted.why.${why}`, { step }) });
}

/** Until when the live Version of an app works, in words. Null: nobody knows yet, or that day is over. */
export const worksUntil = (t: TFunction, locale: string, until: string | null | undefined, now = new Date()) =>
  until && new Date(until) > now
    ? t("workspaceApps.update.until", { date: dateFormat(locale, { dateStyle: "long" }).format(new Date(until)) })
    : null;

/** An app built again for a newer App kit, or that couldn't be (ADR 0403 §10). Null for any other notice. */
function updateTitle(
  t: TFunction,
  { kind, latest, source }: Pick<AppNotification, "kind" | "latest" | "source">,
  locale: string,
) {
  if (kind !== "workspace_app_update") return null;
  const said = t(`workspaceApps.update.${latest.statusTo === "ready" ? "ready" : "failed"}`, {
    name: source.label ?? "",
  });
  const until = worksUntil(t, locale, latest.until);
  return until ? t("common.joinSentences", { a: `${said}.`, b: until }) : said;
}

/**
 * What a notice of an app's own, of one that told too much, met a limit, was built again or has Halted work says at its
 * head. Null for any other.
 */
export const appToldTitle = (
  t: TFunction,
  n: Pick<AppNotification, "kind" | "latest" | "source" | "count">,
  meId: string | null | undefined,
  locale: string,
): string | null =>
  updateTitle(t, n, locale) ??
  appNoticeTitle(t, n) ??
  haltedTitle(t, n) ??
  noisyAppTitle(t, n, meId) ??
  appLimitTitle(t, n) ??
  accountsTitle(t, n);

/** Under the title: which app, and how many more of its own the row stands for. */
export function appNoticeFrom(t: TFunction, n: Pick<AppNotification, "group" | "latest" | "source">): string {
  const others = (n.group?.open ?? 1) - 1;
  return [
    // The row for the rest names the app in its own words.
    n.latest.more ? "" : n.source.label,
    others > 0 ? t("workspaceApps.notices.others", { count: others }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What the apps have for me, in their list. `counts`: every app with something, or that I muted. */
export const withAppCounts = (
  apps: readonly WorkspaceAppEntry[],
  counts: Readonly<Record<string, WorkspaceAppCount>>,
): WorkspaceAppEntry[] =>
  apps.map((app) => {
    const { waiting, unread, muted } = counts[app.id] ?? { waiting: 0, unread: 0, muted: false };
    return app.waiting === waiting && app.unread === unread && app.muted === muted
      ? app
      : { ...app, waiting, unread, muted };
  });
