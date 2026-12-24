/**
 * The connections an app's code opens to outside services, as a person reads them (ADR 0408 §10), one for the web and the
 * phone: where one is open to, how much went each way, and why it closed. What was said over one is kept nowhere. The
 * name of the code that opened it is the app's own: text, never markup.
 */
import type { TFunction } from "i18next";
import type { WorkspaceAppSocket, WorkspaceAppSockets } from "../api/types";
import { formatBytes } from "./files";
import { durationText, formatFullDate, wasAt } from "./format";

/** Why one closed, and whether something went wrong. */
const WHYS = {
  host_removed: ["host", "neutral"],
  account_removed: ["account", "neutral"],
  message_too_big: ["large", "danger"],
  too_slow: ["slow", "danger"],
  restarting: ["restarted", "neutral"],
  server_ended: ["restarted", "neutral"],
  call_ended: ["ended", "neutral"],
  generation_retired: ["ended", "neutral"],
  broken: ["unreadable", "danger"],
  app_ended: ["crashed", "warning"],
} as const;

function closedAs(t: TFunction, { by, code, reason }: NonNullable<WorkspaceAppSocket["closed"]>) {
  if (by === "server") {
    // One of a newer server's says only who closed it.
    const [why, tone] =
      reason && Object.hasOwn(WHYS, reason) ? WHYS[reason as keyof typeof WHYS] : (["other", "neutral"] as const);
    return { state: t(`workspaceApps.sockets.why.${why}`), tone };
  }
  const why = t(`workspaceApps.sockets.why.${by}`);
  // 1000: it was closed because it was over.
  const isPlain = code === null || code === 1000;
  return { state: isPlain ? why : t("workspaceApps.sockets.code", { why, code }), tone: "neutral" as const };
}

/** What was read so far. One that closed as the pages were read is on the later page as closed, and only there. */
export function appConnections(pages: readonly WorkspaceAppSockets[] = []) {
  const closed = pages.flatMap((page) => page.closed);
  const over = new Set(closed.map(({ id }) => id));
  return { open: pages.flatMap((page) => page.open).filter(({ id }) => !over.has(id)), closed };
}

/** One in a list. `isNamed`: says what of the app's code opened it, where that isn't what the list is of. */
export function socketRow(
  t: TFunction,
  locale: string,
  { id, host, openedBy, openedAt, received, sent, closed }: WorkspaceAppSocket,
  { isNamed = false, now = new Date() } = {},
) {
  const until = closed?.at ?? null;
  const passed = (way: "received" | "sent", { messages, bytes }: WorkspaceAppSocket["sent"]) =>
    t(`workspaceApps.sockets.${way}`, { count: messages, size: formatBytes(locale, bytes) });
  const lasted = (until ? new Date(until) : now).getTime() - new Date(openedAt).getTime();
  const { state, tone } = closed ? closedAs(t, closed) : { state: host, tone: "neutral" as const };
  return {
    ...{ id, state, tone },
    when: wasAt(t, locale, until ?? openedAt, now),
    at: formatFullDate(locale, until ?? openedAt),
    facts: [
      closed ? host : "",
      isNamed ? t("workspaceApps.sockets.openedBy", { name: openedBy }) : "",
      t("workspaceApps.sockets.lasted", { time: durationText(t, lasted) }),
      passed("received", received),
      passed("sent", sent),
    ]
      .filter(Boolean)
      .join(" · "),
    why: null,
  };
}
