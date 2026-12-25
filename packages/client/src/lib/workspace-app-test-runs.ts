/**
 * The Test runs of an app as people read them (ADR 0412 §10): the list, and of one what nobody got and what really
 * happened. One for the web and the phone. What a test would have said is the app's own text: text, never markup.
 */
import type { TFunction } from "i18next";
import type { WorkspaceAppNotReached, WorkspaceAppTestRun, WorkspaceAppTestRunLine } from "../api/types";
import { formatBytes } from "./files";
import { durationText, formatFullDate, formatShortDate, formatTime, joinNames, whenAt } from "./format";
import { failureLine, outsideRows } from "./workspace-app-activity";
import { appRoute } from "./workspace-app-address";
import { appTestPath } from "./workspace-app-test";

const DOES: Record<WorkspaceAppTestRunLine["does"], true> = {
  page: true,
  tool: true,
  schedule: true,
  webhook: true,
  message: true,
  listener: true,
  execution: true,
};

/** What was tried: "Called add". */
export const testRunTitle = (t: TFunction, { does, name }: Pick<WorkspaceAppTestRunLine, "does" | "name">) =>
  t(`workspaceApps.test.runs.does.${Object.hasOwn(DOES, does) ? does : "tool"}`, { name: name ?? "" }).trim();

/** A line of the list. `withVersion`: the list is of several, so each says which it tried. */
export function testRunRow(
  t: TFunction,
  locale: string,
  run: WorkspaceAppTestRunLine,
  { withVersion = false, now = new Date() }: { withVersion?: boolean; now?: Date } = {},
) {
  const { id, version, at, ms, person, agent, failure, notDelivered, realCalls } = run;
  return {
    id,
    title: testRunTitle(t, run),
    why: failure && failureLine(t, failure),
    counts: [
      notDelivered > 0 ? t("workspaceApps.test.runs.notDeliveredCount", { count: notDelivered }) : "",
      realCalls > 0 ? t("workspaceApps.test.runs.realCount", { count: realCalls }) : "",
    ].filter(Boolean),
    facts: [
      withVersion ? t("workspaceApps.versions.one", { version }) : "",
      agent && person ? t("workspaceApps.versions.byFor", { agent, name: person }) : (person ?? agent ?? ""),
      whenAt(t, locale, at, now),
      ms === null ? "" : durationText(t, ms),
    ]
      .filter(Boolean)
      .join(" · "),
    at: formatFullDate(locale, at),
  };
}

export interface NotReachedRow {
  key: string;
  what: WorkspaceAppNotReached["what"];
  /** What it is, and for whom: "Notification", "To Ana and Rui". */
  title: string;
  to: string | null;
  waits: boolean;
  /** The app's own words. Null: there are none, or I read the facts alone. */
  head: string | null;
  text: string | null;
  files: string[];
  /** Of a task or a page: its folder, labels, date and the like. */
  facts: string[];
  /** Where it would have led: that place on the page of its own test. */
  opens: string | null;
  time: string;
}

/** Each as it would have looked. `at`: the app and its Version, for where one leads. */
export function notReachedRows(
  t: TFunction,
  locale: string,
  rows: readonly WorkspaceAppNotReached[],
  { orgId, app, version }: { orgId: string; app: string; version: number },
): NotReachedRow[] {
  return rows.map((one, i) => {
    const { what, kind, place, to, people, said, at } = one;
    const names = people.length > 0 ? joinNames(people, t) : null;
    const route = said?.link === undefined ? null : appRoute(said.link);
    return {
      key: `${at} ${i}`,
      what,
      title: titleOf(t, what, kind, place),
      to: to
        ? t(`workspaceApps.test.runs.to.${to}`)
        : names === null
          ? null
          : t("workspaceApps.test.runs.to.people", { names }),
      waits: said?.waits === true,
      head: said?.title ?? null,
      text: said?.text ?? null,
      files: (said?.files ?? []).map(({ name, size }) =>
        size === null ? name : `${name} · ${formatBytes(locale, size)}`,
      ),
      facts: [
        kind === "tasks" && place ? place : "",
        said?.folder ?? "",
        ...(said?.labels ?? []),
        said?.priority ? t(`issues.priority.${said.priority}`, { defaultValue: said.priority }) : "",
        said?.status ? t(`issues.status.${said.status}`, { defaultValue: said.status }) : "",
        said?.due ? formatShortDate(locale, said.due, true, "UTC") : "",
      ].filter(Boolean),
      opens: route && appTestPath(orgId, app, version, route),
      time: formatTime(locale, at),
    };
  });
}

function titleOf(
  t: TFunction,
  what: WorkspaceAppNotReached["what"],
  kind: WorkspaceAppNotReached["kind"],
  place: string | null,
): string {
  if (what === "post" && place) return t("workspaceApps.test.runs.what.postIn", { place });
  if (what === "hand_off" && place) return t("workspaceApps.test.runs.what.handOffIn", { place });
  if (what === "make" || what === "make_change" || what === "make_delete")
    return t(`workspaceApps.test.runs.what.${kind ?? "files"}.${what}`);
  return t(`workspaceApps.test.runs.what.${what}`);
}

/** The calls that did go out: where, and what was answered. */
export const realCallRows = (t: TFunction, locale: string, { calls }: Pick<WorkspaceAppTestRun, "calls">) =>
  outsideRows(t, locale, { outside: { calls } });
