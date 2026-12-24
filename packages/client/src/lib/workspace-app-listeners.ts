/**
 * An app's Listeners, code of its own that keeps running, as a person reads and decides on them (ADR 0407 §10): a row, a
 * page, how one ended and what it logged. One for the web and the phone. An app may keep one running for each of many
 * things: to people each of those is a Listener, called what the app calls it. Those names, a status line, a reason and a
 * log line are the app's own text: text, never markup.
 */
import type { TFunction } from "i18next";
import type {
  WorkspaceAppAccess,
  WorkspaceAppListener,
  WorkspaceAppListenerAct,
  WorkspaceAppListenerEnd,
  WorkspaceAppListenerEndings,
  WorkspaceAppListenerLine,
  WorkspaceAppListenerLog,
  WorkspaceAppListenerState,
  WorkspaceAppReachPiece,
} from "../api/types";
import {
  dayLabel,
  durationText,
  formatFullDate,
  joinNames,
  joinSentences,
  upcomingAt,
  upperFirst,
  wasAt,
  whenAt,
} from "./format";
import { failureLine, listenerHaltedWhy, logText } from "./workspace-app-activity";

/* Among what an app may reach. */

type ListenerPiece = Extract<WorkspaceAppReachPiece, { kind: "listener" }>;
/** What a person has to know before they let one run: that it always does, and where it may hold a connection open. */
export function listenerNotes(t: TFunction, { hosts }: Pick<ListenerPiece, "hosts">): string[] {
  const said = hosts.map((host) => (host === "*" ? t("audit.change.workspaceAppReach.anySite") : host));
  return [
    t("workspaceApps.reach.listenerLine"),
    ...(said.length > 0 ? [t("workspaceApps.reach.listenerHosts", { hosts: joinNames(said, t) })] : []),
  ];
}

/** What an app may keep running, and first what its live Version has that nobody lets it any more, to be asked for again. */
export function listenerReachRows(
  t: TFunction,
  { listeners = [], listenersMissing = [] }: Pick<WorkspaceAppAccess, "listeners" | "listenersMissing">,
): { listener: string; line: string; missing: boolean; asked: boolean }[] {
  return [
    ...listenersMissing.map(({ listener, asked }) => ({
      ...{ listener, asked, missing: true },
      line: t("workspaceApps.listeners.missing"),
    })),
    ...listeners.map(({ listener, used, keys }) => ({
      ...{ listener, asked: false, missing: false },
      line: !used
        ? t("workspaceApps.listeners.unused")
        : keys > 0
          ? t("workspaceApps.listeners.keys", { count: keys })
          : t("workspaceApps.listeners.noKeys"),
    })),
  ];
}

/* How one stands. */

/** What the app calls it: which of its Listener's it is, or the Listener's own name. */
export const listenerTitle = ({ listener, key }: Pick<WorkspaceAppListenerLine, "listener" | "key">) => key ?? listener;
export const listenerStateText = (t: TFunction, state: WorkspaceAppListenerState) =>
  t(`workspaceApps.listeners.state.${state}`);

const ENDS = {
  returned: "warning",
  threw: "danger",
  memory: "danger",
  computing: "danger",
  crashed: "danger",
  person: "neutral",
  app: "neutral",
  new_version: "neutral",
  new_process: "neutral",
  paused: "neutral",
  workspace_hold: "neutral",
  platform: "warning",
  other: "neutral",
} as const;
/** One of a newer server's says only that it ended. */
const knownEnd = (reason: WorkspaceAppListenerEnd) =>
  Object.hasOwn(ENDS, reason) ? (reason as keyof typeof ENDS) : "other";
/** Why it ended, in lower case, for after a colon. */
const endText = (t: TFunction, reason: WorkspaceAppListenerEnd) =>
  t(`workspaceApps.listeners.ended.${knownEnd(reason)}`);

const says = (t: TFunction, said: string | null) => said && t("workspaceApps.accounts.why.said", { said });

/** Why one doesn't run, in a line. Null: it does, or is about to. */
function restsFor(t: TFunction, { state, stoppedBy, stopReason, haltedFor }: WorkspaceAppListenerLine): string | null {
  if (state === "halted" && haltedFor) return listenerHaltedWhy(t, haltedFor);
  if (state !== "stopped" || !stoppedBy) return null;
  return (stoppedBy === "app" && says(t, stopReason)) || t(`workspaceApps.listeners.stoppedBy.${stoppedBy}`);
}

const lastText = (t: TFunction, locale: string, { last }: WorkspaceAppListenerLine, now: Date) =>
  last &&
  t("workspaceApps.listeners.lastEnded", {
    when: whenAt(t, locale, last.at, now),
    why: endText(t, last.reason),
  });

/** One in a list: what it is, how it stands, what it says it is doing or why it doesn't run, and what became of it. */
export function listenerRow(t: TFunction, locale: string, line: WorkspaceAppListenerLine, now = new Date()) {
  const { id, listener, key, state, since, nextAt, restarts, status } = line;
  return {
    id,
    title: listenerTitle(line),
    state,
    stateText: listenerStateText(t, state),
    why: status?.trim() || restsFor(t, line),
    facts: [
      key === null ? "" : listener,
      t("workspaceApps.listeners.since", { when: whenAt(t, locale, since, now) }),
      nextAt && new Date(nextAt) > now
        ? t("workspaceApps.listeners.next", { when: upcomingAt(t, locale, nextAt, now) })
        : "",
      restarts > 0 ? t("workspaceApps.listeners.restarts", { count: restarts }) : "",
      lastText(t, locale, line, now),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

/* Its own page. */

/** Under its name: whose it is, and of which Listener of theirs it is one. */
export const listenerOf = (t: TFunction, { app, listener, key }: WorkspaceAppListener) =>
  key === null
    ? t("workspaceApps.listeners.of", { app: app.name })
    : t("workspaceApps.listeners.oneOf", { app: app.name, listener });

/** Over it: why it doesn't run, and what has it run again. Null: it runs, or starts by itself. */
export function listenerStands(
  t: TFunction,
  locale: string,
  one: WorkspaceAppListener,
  now = new Date(),
): { title: string | null; text: string } | null {
  const { app, standing, state, since, stoppedBy, stopReason, haltedFor, together } = one;
  if (standing.state === "archived")
    return { title: null, text: t("workspaceApps.listeners.stands.appArchived", { app: app.name }) };
  if (state === "paused")
    return { title: null, text: t("workspaceApps.listeners.stands.appPaused", { app: app.name }) };
  const when = whenAt(t, locale, since, now);
  if (state === "halted" && haltedFor)
    return {
      title: `${listenerHaltedWhy(t, haltedFor)}.`,
      text: joinSentences(
        t,
        t("workspaceApps.listeners.stands.halted", { when }),
        together > 1 && t("workspaceApps.listeners.together", { count: together - 1 }),
      ),
    };
  if (state !== "stopped" || !stoppedBy) return null;
  return {
    title: null,
    text: joinSentences(
      t,
      t(`workspaceApps.listeners.stands.${stoppedBy}`, { when }),
      stoppedBy === "app" && says(t, stopReason),
    ),
  };
}

/** What is known of it, line by line. */
export function listenerFacts(
  t: TFunction,
  locale: string,
  one: WorkspaceAppListener,
  now = new Date(),
): { key: string; title: string; value: string }[] {
  const { state, stoppedBy, since, nextAt, restarts, last, status } = one;
  // Over it, a Halted or Stopped one says since when, but for one that nobody lets run.
  const isTold = state === "halted" || (state === "stopped" && stoppedBy !== "approval");
  const said = (key: "status" | "since" | "next" | "restarts" | "last", value: string) => ({
    ...{ key, value },
    title: t(`workspaceApps.listeners.fact.${key}`),
  });
  return [
    ...(status?.trim() ? [said("status", status)] : []),
    ...(isTold ? [] : [said("since", whenAt(t, locale, since, now))]),
    ...(nextAt && new Date(nextAt) > now ? [said("next", upcomingAt(t, locale, nextAt, now))] : []),
    said("restarts", t("workspaceApps.listeners.inADay", { count: restarts })),
    ...(last
      ? [said("last", `${whenAt(t, locale, last.at, now)} · ${upperFirst(endText(t, last.reason), locale)}`)]
      : []),
  ];
}

/** What a person may do with it now, what leads first. None where only an approval, or the app's return, has it run. */
export function listenerActs({
  state,
  stoppedBy,
  standing,
}: Pick<WorkspaceAppListener, "state" | "stoppedBy" | "standing">): WorkspaceAppListenerAct[] {
  if (standing.state === "archived" || stoppedBy === "approval") return [];
  if (state === "halted" || state === "stopped") return ["start"];
  return state === "paused" ? ["stop"] : ["restart", "stop"];
}
export const listenerActText = (t: TFunction, act: WorkspaceAppListenerAct) => t(`workspaceApps.listeners.act.${act}`);
/** What a toast says once it was done. */
export const listenerChanged = (
  t: TFunction,
  act: WorkspaceAppListenerAct,
  one: Pick<WorkspaceAppListenerLine, "listener" | "key">,
) => t(`workspaceApps.listeners.done.${act}`, { listener: listenerTitle(one) });

/** One time it ended: why, when, how long it had run, and what its code failed with or said. */
export function endingRow(
  t: TFunction,
  locale: string,
  { id, startedAt, endedAt, reason, said, failure }: WorkspaceAppListenerEndings["endings"][number],
  now = new Date(),
) {
  const ran = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  return {
    id,
    state: upperFirst(endText(t, reason), locale),
    tone: ENDS[knownEnd(reason)],
    when: wasAt(t, locale, endedAt, now),
    at: formatFullDate(locale, endedAt),
    facts: t("workspaceApps.listeners.ran", { time: durationText(t, ran) }),
    why: failure ? failureLine(t, failure) : says(t, said),
  };
}

/** Whether what its code failed with is left out of what is listed, for it is for whoever is in the app's audience. */
export const endingErrorsLeftOut = (
  { readsAll }: Pick<WorkspaceAppListener, "readsAll">,
  endings: readonly Pick<WorkspaceAppListenerEndings["endings"][number], "failure">[] = [],
) => !readsAll && endings.some(({ failure }) => failure !== null);

/** What it logged, a text for each day, the newest day and the newest line first. `pages`: each older than the one before. */
export function listenerLog(
  t: TFunction,
  locale: string,
  pages: readonly WorkspaceAppListenerLog[],
  now = new Date(),
): { day: string; text: string }[] {
  const days = new Map<string, { level: string; text: string; at: string }[]>();
  for (const { lines } of pages)
    for (const line of [...(lines ?? [])].reverse()) {
      const day = dayLabel(t, locale, line.at, now);
      const of = days.get(day);
      if (of) of.push(line);
      else days.set(day, [line]);
    }
  return [...days].map(([day, lines]) => ({ day, text: logText(locale, { lines, cut: false }) }));
}
