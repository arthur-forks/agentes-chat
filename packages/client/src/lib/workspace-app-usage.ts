/**
 * What Workspace apps used and the limits they met (ADR 0413 §3, §6), as a person reads them, one for the web and the
 * phone. A count is a number beside a word of the server's lists. One that a newer server knows and this app doesn't is
 * left out, but a limit, which still says that one was met.
 */
import { APP_COMPUTING_NEAR } from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import type { AppNotification, WorkspaceAppsUsage, WorkspaceAppUsage } from "../api/types";
import { formatBytes } from "./files";
import { formatLineTime, joinNames, upperFirst } from "./format";

const LIMIT_WORDS = {
  calls_in_flight: "calls",
  bytes_in_flight: "bytes",
  requests_open: "requests",
  // The workspace's day, and the app's own.
  uploads_a_day: "uploads",
  files_a_day: "uploads",
  reads_a_day: "reads",
  posts_a_day: "posts",
  makes_a_day: "makes",
  listener_keys: "listeners",
  executions_in_flight: "executions",
  starts: "executions",
  starts_at_once: "executions",
  assignments: "assignments",
} as const;
/** The codes that say by themselves which limit it was. */
const LIMIT_CODES = {
  message_too_large: "input",
  answer_too_large: "answer",
  timed_out: "time",
  rate_limited: "rate",
  too_many_sockets: "sockets",
  "sql_refused.size": "statement",
  store_full: "data",
} as const;
const own = <T extends object>(of: T, key: string) =>
  Object.hasOwn(of, key) ? (of[key as keyof T] as T[keyof T]) : undefined;

/** Which limit it was, after a colon. `what`: the word a `limit_reached` names. */
export const limitText = (t: TFunction, what = "") => t(`workspaceApps.limits.${own(LIMIT_WORDS, what) ?? "other"}`);

/** The same of a counted refusal: its code, with that word after a dot where there is one. */
function limitName(t: TFunction, word: string): string | null {
  const [code = "", what = ""] = word.split(/\.(.*)/s);
  const known = own(LIMIT_WORDS, what) ?? own(LIMIT_CODES, word) ?? own(LIMIT_CODES, code);
  if (known) return t(`workspaceApps.limits.${known}`);
  return code === "limit_reached" ? limitText(t) : null;
}

const REFUSED = {
  host_not_approved: "host",
  needs_approval: "approval",
  not_bound: "unbound",
  not_lent: "unlent",
  needs_reconnect: "reconnect",
  read_only: "readOnly",
  sql_refused: "statement",
  paused: "paused",
  navigation_stalled: "unloaded",
  element_not_found: "unseen",
} as const;
/** The refusals of a Visit whose own sentence tells all (ADR 0411). */
const SAID = {
  insecure_address: "insecureAddress",
  field_masked: "fieldMasked",
  visit_expired: "visitExpired",
  no_browser: "noBrowser",
} as const;
/** What a refusal was, in a few words and with no name in them. Empty for a word this app doesn't know. */
export function refusedText(t: TFunction, locale: string, word: string): string {
  const known = own(REFUSED, word);
  if (known) return t(`workspaceApps.usage.${known}`);
  const said = own(SAID, word);
  return said
    ? t(`workspaceApps.refusals.${said}`).replace(/[.。]$/, "")
    : upperFirst(limitName(t, word) ?? "", locale);
}
const WAYS = ["page", "agent", "schedule", "webhook", "execution", "listener", "event"] as const;
/** The counts with no word, in the order they are read in after the ways in. */
const PLAIN = ["outside", "visits", "executions", "assignments", "recordings", "builds", "starts"] as const;

/** Computing as people say it: "0 s", "1.5 s", "22 min", "8.5 h". */
export const computingText = (locale: string, seconds: number): string =>
  seconds > 0 ? formatLineTime(locale, seconds * 1000) : "0 s";

export interface CountRow {
  key: string;
  title: string;
  line: string;
}
/** An app's Usage tab. */
export function usageRows(t: TFunction, locale: string, { computing, counts, bytes }: WorkspaceAppUsage) {
  const number = new Intl.NumberFormat(locale);
  const days = computing.length;
  const row = (measure: string, word: string, title: string | null | undefined): CountRow[] => {
    const one = title ? counts.find((count) => count.measure === measure && count.word === word) : undefined;
    if (!one || !title) return [];
    const [today, total] = [number.format(one.today), number.format(one.total)];
    return [{ key: `${measure} ${word}`, title, line: t("workspaceApps.usage.counts", { today, total, days }) }];
  };
  const of = (measure: string) => counts.filter((count) => count.measure === measure).map(({ word }) => word);
  const did = [
    ...WAYS.flatMap((way) => row("calls", way, t(`workspaceApps.usage.${way}`))),
    ...PLAIN.flatMap((measure) => row(measure, "", t(`workspaceApps.usage.${measure}`))),
  ];
  const stopped = [
    ...of("refusals").flatMap((word) => row("refusals", word, refusedText(t, locale, word))),
    ...(["memory", "computing"] as const).flatMap((why) =>
      row("kills", why, upperFirst(t(`workspaceApps.listeners.ended.${why}`), locale)),
    ),
  ];
  const kept = [
    { key: "database", title: t("workspaceApps.manage.tables"), bytes: bytes.database },
    { key: "files", title: t("workspaceApps.manage.files"), bytes: bytes.files },
    { key: "source", title: t("workspaceApps.usage.source"), bytes: bytes.source },
  ].map(({ key, title, bytes }) => ({ key, title, line: formatBytes(locale, bytes) }));
  return { computing: computingRows(t, locale, computing), did, stopped, kept };
}

/** Computing day by day: today's, all of it, and each day's share of the most, null while there was none. */
export function computingRows(t: TFunction, locale: string, computing: WorkspaceAppUsage["computing"]) {
  const days = computing.length;
  const seconds = computing.map((day) => day.seconds);
  const most = Math.max(0, ...seconds);
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return {
    today: computingText(locale, seconds.at(-1) ?? 0),
    total: computingText(
      locale,
      seconds.reduce((sum, one) => sum + one, 0),
    ),
    totalTitle: t("workspaceApps.usage.total", { days }),
    label: t("workspaceApps.usage.perDay", { days }),
    bars:
      most === 0
        ? null
        : computing.map((one) => ({
            key: one.day,
            value: one.seconds > 0 ? Math.max(8, (one.seconds / most) * 100) : 0,
            title: `${day.format(new Date(one.day))}: ${computingText(locale, one.seconds)}`,
          })),
  };
}

/** One of a workspace's two limits beside what it holds of it. `level` null: there is no limit, and no bar is drawn. */
export interface AppsMeter {
  value: string;
  used: number;
  limit: number | null;
  level: "ok" | "near" | "full" | null;
}
const meter = (t: TFunction, used: number, limit: number | null, said: (n: number) => string): AppsMeter => ({
  ...{ used, limit },
  value:
    limit === null
      ? [said(used), t("billing.noLimit")].join(" · ")
      : t("billing.usedOf", { used: said(used), limit: said(limit) }),
  level: limit === null ? null : used >= limit ? "full" : used >= limit * APP_COMPUTING_NEAR ? "near" : "ok",
});

const isTight = ({ level }: AppsMeter) => level === "near" || level === "full";

/** The workspace's apps against its limits, and the lines under each. */
export function appsUsageView(t: TFunction, locale: string, { apps, computing, most }: WorkspaceAppsUsage) {
  const number = new Intl.NumberFormat(locale);
  const count = meter(t, apps.count, apps.limit, (n) => number.format(n));
  const today = meter(t, computing.today, computing.limit, (seconds) => computingText(locale, seconds));
  return {
    apps: {
      ...count,
      line:
        count.level === "full" && apps.limit !== null
          ? t("errors.workspaceApps.appsLimit", { count: apps.count, limit: apps.limit })
          : null,
    },
    today: {
      ...today,
      lines: [
        computing.pausedUntil ? `${t("workspaceApps.pausedNotice.computing")}.` : null,
        mostOf(
          t,
          most.map(({ name }) => name),
        ),
      ].filter((line): line is string => line !== null),
    },
    days: computingRows(t, locale, computing.days),
    /** Beside which of the two the way to more room goes, near its limit or at it. */
    room: isTight(today) ? ("today" as const) : isTight(count) ? ("apps" as const) : null,
  };
}

const NAMED = 3;
const mostOf = (t: TFunction, names: readonly string[]) =>
  names.length > 0 ? t("workspaceApps.usage.most", { apps: joinNames(names.slice(0, NAMED), t) }) : null;

/** A limit an app met, or the day's computing nearly used up, as the inbox says it. Null for any other notice. */
export function appLimitTitle(
  t: TFunction,
  { kind, latest, source }: Pick<AppNotification, "kind" | "latest" | "source">,
): string | null {
  if (kind === "workspace_app_limit")
    return t("workspaceApps.limitNotice", {
      app: source.label ?? "",
      what: limitName(t, latest.reason ?? "") ?? limitText(t),
    });
  if (kind !== "workspace_app_computing") return null;
  const near = t("workspaceApps.nearNotice", { percent: Math.round(latest.percent ?? APP_COMPUTING_NEAR * 100) });
  const most = mostOf(t, latest.names ?? []);
  return most ? t("common.joinSentences", { a: `${near}.`, b: most }) : near;
}
