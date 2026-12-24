/**
 * What a Workspace app tells people itself (ADR 0409 §11), as the web and the phone say it. In the inbox one row stands
 * for all an app has open for me (`group`); the app's own list has each by itself. Its words are the app's, as it wrote
 * them: text, never markup.
 */
import type { TFunction } from "i18next";
import type { AppNotification, WorkspaceAppCount, WorkspaceAppEntry } from "../api/types";

export const isAppNotice = (n: Pick<AppNotification, "kind">): boolean => n.kind === "workspace_app_notice";

/** The app that speaks in a notice, or that spoke too much: its mark is the notice's face. Null for any other. */
export const appOfNotice = (n: Pick<AppNotification, "kind" | "source">): { id: string; name: string } | null =>
  (isAppNotice(n) || n.kind === "workspace_app_noisy") && n.source.workspaceAppId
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

/** What a notice of an app's own, or of one that told too much, says at its head. Null for any other notice. */
export const appToldTitle = (
  t: TFunction,
  n: Pick<AppNotification, "kind" | "latest" | "source" | "count">,
  meId: string | null | undefined,
): string | null => appNoticeTitle(t, n) ?? noisyAppTitle(t, n, meId);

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
