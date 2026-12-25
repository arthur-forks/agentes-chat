/**
 * An app's own manage page (ADR 0401 §5): its tabs, what its Reach is made of and what it keeps, as a person reads them,
 * one for the web and the phone. A new tab gets its place in `APP_TABS`, a new kind of Reach its section in the Reach tab.
 */
import type { TFunction } from "i18next";
import type {
  ManagedWorkspaceApp,
  WorkspaceAppAccess,
  WorkspaceAppDeletedFile,
  WorkspaceAppRestoredFiles,
  WorkspaceAppTable,
} from "../api/types";
import { formatBytes } from "./files";
import { hostTitle, type ReachNames, subjectKey, subjectName } from "./workspace-app-reach";

/** In their order. */
export const APP_TABS = ["reach", "tools", "versions", "activity", "data", "usage"] as const;
export type AppTab = (typeof APP_TABS)[number];
export const appTabOf = (tab: unknown): AppTab => APP_TABS.find((one) => one === tab) ?? "reach";
export const appTabLabel = (t: TFunction, tab: AppTab) =>
  tab === "versions" ? t("workspaceApps.versions.title") : t(`workspaceApps.manage.tabs.${tab}`);

/** An app among those I look after. `app`: its handle, or its id. */
export const managedAppNamed = (apps: readonly ManagedWorkspaceApp[], app: string) =>
  apps.find(({ id, handle }) => id === app || handle === app);

/** More rows than these of one kind are listed on a press on "See all". */
const FOLD = 10;
export function folded<T>(rows: readonly T[], all: boolean): { shown: readonly T[]; folds: boolean } {
  const folds = rows.length > FOLD + 1;
  return { shown: folds && !all ? rows.slice(0, FOLD) : rows, folds };
}

const ORDER = { everyone: 0, role: 1, person: 2 } as const;
/** Those who can use it beside its owner: everyone, then the roles and the people, by name. */
export function audienceRows(t: TFunction, { audience }: Pick<WorkspaceAppAccess, "audience">, names: ReachNames) {
  return audience
    .map(({ who, level }) => ({ key: subjectKey(who), who, level, name: subjectName(t, who, names) }))
    .sort((a, b) => ORDER[a.who.type] - ORDER[b.who.type] || a.name.localeCompare(b.name));
}
export type AudienceRow = ReturnType<typeof audienceRows>[number];

/** The outside hosts its live Version calls and nobody approves any more, as rows. */
export const missingHosts = (t: TFunction, { hostsMissing }: Pick<WorkspaceAppAccess, "hostsMissing">) =>
  hostsMissing.map(({ host, asked }) => ({ host, asked, title: hostTitle(t, host) }));

/** How many files it keeps. */
export const fileCount = (t: TFunction, locale: string, count: number): string =>
  t("workspaceApps.manage.fileCount", { count, files: new Intl.NumberFormat(locale).format(count) });

const DAY_MS = 86_400_000;
/** What one of its deleted files says under its path: its size, and how long it can still be restored. */
export function deletedLine(
  t: TFunction,
  locale: string,
  { size, until }: Pick<WorkspaceAppDeletedFile, "size" | "until">,
  now: Date,
): string {
  const days = (new Date(until).getTime() - now.getTime()) / DAY_MS;
  const gone =
    days < 1
      ? t("workspaceApps.manage.deleted.today")
      : t("workspaceApps.manage.deleted.days", { count: Math.ceil(days) });
  return `${formatBytes(locale, size)} · ${gone}`;
}
/** What a restore came to, said once. `path`: where the one file asked for was. */
export function restoredLine(t: TFunction, locale: string, done: WorkspaceAppRestoredFiles, path?: string): string {
  if (path && done.path && done.path !== path) return t("workspaceApps.manage.deleted.as", { path: done.path });
  const said = (count: number) => ({ count, files: new Intl.NumberFormat(locale).format(count) });
  const restored = t("workspaceApps.manage.deleted.done", said(done.restored));
  return done.numbered > 0 && !path
    ? `${restored} ${t("workspaceApps.manage.deleted.numbered", said(done.numbered))}`
    : restored;
}

/** What one of its tables holds: how many rows, unless they couldn't be counted, and its size. */
export function tableLine(t: TFunction, locale: string, { rows, more, bytes }: WorkspaceAppTable): string {
  const size = formatBytes(locale, bytes);
  if (rows === null) return size;
  const said = new Intl.NumberFormat(locale).format(rows);
  const count = more
    ? t("workspaceApps.manage.moreRows", { rows: said })
    : t("workspaceApps.manage.rows", { count: rows, rows: said });
  return `${count} · ${size}`;
}
