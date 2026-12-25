/**
 * The browsers an app drives on a connected computer (ADR 0411), as people read and decide them: which computer it may be,
 * each browser on the app's Reach tab, the apps on a computer's page, and what a Step did in one. One for the web and the
 * phone.
 */
import type { TFunction } from "i18next";
import type {
  AppOnComputer,
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppComputer,
  WorkspaceAppStepTry,
} from "../api/types";
import { formatLineTime, joinNames, relativeTime } from "./format";
import { folded } from "./workspace-app-manage";
import { forLine } from "./workspace-app-reach";
import { refusedText } from "./workspace-app-usage";

const WHY = {
  system: "workspaceApps.versions.notServed",
  old_runner: "errors.said.updateComputerApp",
  switched_off: "workspaceApps.reach.browserOff",
} as const;
/** Why a computer opens no browser for apps. Null: it does, once it is on. */
export const computerWhy = (t: TFunction, { why }: Pick<WorkspaceAppComputer, "why">) => why && t(WHY[why]);

/** The computers to pick from, each with what is in its way: `held`, it can't be picked. */
export const computerChoices = (t: TFunction, computers: readonly WorkspaceAppComputer[]) =>
  computers.map((one) => ({
    id: one.id,
    name: one.name,
    held: one.why !== null,
    note: computerWhy(t, one) ?? (one.online ? null : t("presence.offline")),
  }));

type Given = Pick<WorkspaceAppAccess, "browsers" | "browsersMissing">;

export interface BrowserRow {
  need: string;
  /** The computer it runs on. */
  title: string;
  lines: string[];
  /** Before it is taken back, and what that sends. `app`: its name. */
  takesBack: (app: string) => { title: string; line: string; change: WorkspaceAppAccessChange };
}
export const browserRows = (t: TFunction, locale: string, { browsers = [] }: Given): BrowserRow[] =>
  browsers.map(({ need, label, sites, computer, openedAt, used }) => ({
    need,
    title: computer.name,
    lines: [
      joinNames(sites, t),
      ...(label ? [forLine(t, label)] : []),
      ...[computerWhy(t, computer)].filter((why) => why !== null),
      ...(openedAt ? [lastOpened(t, locale, openedAt)] : []),
      ...(used ? [] : [t("workspaceApps.reads.unused")]),
    ],
    takesBack: (name) => ({
      title: t("workspaceApps.reads.asking", { name, place: computer.name }),
      line: t("workspaceApps.reads.askingLine"),
      change: { browsersOut: [need] },
    }),
  }));

/** What its live Version drives and nobody approves. `change`: asks for it again. */
export const missingBrowsers = (
  t: TFunction,
  { browsersMissing = [] }: Given,
): { need: string; asked: boolean; title: string; change: WorkspaceAppAccessChange }[] =>
  browsersMissing.map(({ need, label, asked }) => ({
    need,
    asked,
    title: t("workspaceApps.versions.item", { kind: t("browser.title"), name: label }),
    change: { browsersAgain: [need] },
  }));

const lastOpened = (t: TFunction, locale: string, at: string) =>
  t("peopleUsage.now.last", { when: relativeTime(t, locale, at) });
/** The apps whose browsers run on a computer. `line` null: it never opened one. */
export const appsOnComputer = (t: TFunction, locale: string, apps: readonly AppOnComputer[]) =>
  apps.map(({ app, openedAt }) => ({ ...app, line: openedAt && lastOpened(t, locale, openedAt) }));

/** What a try did in a browser: the command as its code has it, the element, how long it took and what it failed with. */
export const visitRows = (t: TFunction, locale: string, { visits = [] }: Pick<WorkspaceAppStepTry, "visits">) =>
  visits.map(({ at, ms, verb, target, error }, i) => ({
    key: `${at} ${i}`,
    title: [verb, target].filter(Boolean).join(" "),
    took: formatLineTime(locale, ms),
    /** Null: it did what was asked. */
    failed: error && (refusedText(t, locale, error) || t("workspaceApps.activity.step.state.failed")),
  }));

/** The ones to list: the last of a long run, which is where it went wrong. `folds`: a press shows the rest. */
export function visitsShown<T>(rows: readonly T[], all: boolean) {
  const { shown, folds } = folded(rows, all);
  return { shown: rows.slice(-shown.length), folds };
}
