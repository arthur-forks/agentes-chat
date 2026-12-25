/**
 * A page of an app's browser that waits for a person (ADR 0411 §10), one for the web and the phone: what its card and its
 * own page say, who may watch the browser, what it shows while somebody looks and what their keys and presses send, and
 * the people an app may ask, on its Reach tab.
 */
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import type {
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppBrowserLook,
  WorkspaceAppBrowserSeen,
  WorkspaceAppHandOff,
  WorkspaceAppOpenBrowser,
} from "../api/types";
import { BROWSER_INPUT_BATCH, type BrowserInputEvent, TEXT_EVENT_MAX } from "../browser/live";
import { formatTime, upcomingAt } from "./format";
import { can } from "./permissions";
import { forLine } from "./workspace-app-reach";

const STATES: readonly string[] = ["waiting", "held", "done", "given_up", "out_of_time", "stopped"];
/** The one a message is the card of (`meta.handOff`). */
export function appHandOffOf(meta: Record<string, unknown> | null | undefined): WorkspaceAppHandOff | null {
  const said = meta?.handOff as Partial<WorkspaceAppHandOff> | undefined;
  const isOne = typeof said?.id === "string" && typeof said.doing === "string" && typeof said.app?.id === "string";
  return isOne && STATES.includes(said.state ?? "") ? (said as WorkspaceAppHandOff) : null;
}

export interface HandOffWords {
  title: string;
  /** Which computer, and until when. Null: it is over. */
  where: string | null;
  /** Who has it, or how it ended. Null: it waits. */
  now: string | null;
  /** It may be taken now. */
  waits: boolean;
}
/** `late`: its time ran out, which its card may not say yet. */
export function handOffWords(
  t: TFunction,
  locale: string,
  { app, computer, dueAt, state, controller, takenAt, endedAt }: WorkspaceAppHandOff,
  { meId, late = false }: { meId: string; late?: boolean },
): HandOffWords {
  const name = controller?.name || t("agentActions.someone");
  const isOver = endedAt !== null || (late && state === "waiting");
  const time = formatTime(locale, endedAt ?? takenAt ?? dueAt);
  const until = t("workspaceApps.activity.step.state.waitingUntil", { when: upcomingAt(t, locale, dueAt) });
  return {
    title: t("workspaceApps.handOff.title", { name: app.name }),
    where: isOver || state === "held" ? null : [computer, until].filter(Boolean).join(" · "),
    now: isOver
      ? ended(t, state, { name, time })
      : state !== "held"
        ? null
        : controller?.id === meId
          ? t("browser.live.inControl")
          : t("workspaceApps.handOff.since", { name, time }),
    waits: !isOver && state === "waiting",
  };
}
function ended(t: TFunction, state: WorkspaceAppHandOff["state"], said: { name: string; time: string }) {
  if (state === "done") return t("workspaceApps.handOff.done", said);
  if (state === "given_up") return t("workspaceApps.handOff.gaveUp", said);
  return t(`workspaceApps.handOff.${state === "stopped" ? "closed" : "missed"}`);
}

/** Whoever looks after the app: its owner, and who manages the workspace's apps. Its execution is theirs to read. */
export const looksAfter = (org: Parameters<typeof can>[0], meId: string, app: WorkspaceAppHandOff["app"]) =>
  app.ownerUserId === meId || can(org, "manage_apps");
/** Of those, who may see what its browser shows too. */
export const mayWatch = (org: Parameters<typeof can>[0], meId: string, app: WorkspaceAppHandOff["app"]) =>
  app.ownerUserId === meId || (can(org, "manage_apps") && can(org, "control_browsers"));

/** Who has a browser of an execution in place of the app's code, and since when. Null: its code has it. */
export function heldLine(t: TFunction, locale: string, { held, waitsFor, heldBy, heldAt }: WorkspaceAppOpenBrowser) {
  if (!held) return null;
  if (held === "waiting" || !heldAt)
    return [
      t("workspaceApps.activity.step.state.waiting"),
      t(`workspaceApps.activity.step.${waitsFor === "agent" ? "waitsForAgent" : "waitsForPerson"}`),
    ].join(" · ");
  const name = heldBy ?? t(held === "agent" ? "workspaceApps.activity.execution.via.agent" : "agentActions.someone");
  return t("workspaceApps.handOff.since", { name, time: formatTime(locale, heldAt) });
}

/* What it shows. */

/** What answered with no picture waits this long before it is asked again. */
const AGAIN_MS = 2_000;
/** Between two answers, whatever comes: no page asks in a tight loop. */
const LEAST_MS = 60;
const nap = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** What ends the looking: it is over, or it isn't theirs any more. */
const isOver = (error: unknown) => {
  const status = (error as { status?: number }).status;
  const code = (error as { code?: string }).code;
  return (
    code !== "workspace_app.computer_away" && status !== undefined && status >= 400 && status < 500 && status !== 429
  );
};

export interface BrowserSight {
  look: WorkspaceAppBrowserLook | null;
  /** A person has control, so nobody else sees it. */
  hidden: boolean;
  /** Its picture stopped coming, and is asked for again. */
  away: boolean;
  /** Nothing more is shown. */
  over: unknown;
}
const DARK: BrowserSight = { look: null, hidden: false, away: false, over: null };

/** The page, picture after picture, for as long as whoever looks stays. `of`: which one it is. Null: nobody looks. */
export function useBrowserSight(
  of: string | null,
  ask: (not: string | undefined) => Promise<WorkspaceAppBrowserSeen>,
): BrowserSight {
  const [sight, setSight] = useState(DARK);
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    setSight(DARK);
    if (of === null) return;
    let isGone = false;
    const say = (next: (was: BrowserSight) => BrowserSight) => !isGone && setSight(next);
    const go = async () => {
      let mark: string | undefined;
      while (!isGone) {
        try {
          const seen = await latest.current(mark);
          if ("look" in seen) {
            mark = seen.look.mark;
            say(() => ({ ...DARK, look: seen.look }));
          } else if ("hidden" in seen) {
            mark = undefined;
            say(() => ({ ...DARK, hidden: true }));
            await nap(AGAIN_MS);
          } else say((was) => (was.away ? { ...was, away: false } : was));
          await nap(LEAST_MS);
        } catch (error) {
          if (isOver(error)) return say(() => ({ ...DARK, over: error }));
          say((was) => ({ ...was, away: true }));
          await nap(AGAIN_MS);
        }
      }
    };
    void go();
    return () => {
      isGone = true;
    };
  }, [of]);
  return sight;
}

/* What is pressed and typed there. */

type Press = { events: BrowserInputEvent[]; back?: true };
const isDrag = (event: BrowserInputEvent | undefined) => event?.kind === "mouse" && event.type === "mouseMoved";
const isWheel = (event: BrowserInputEvent | undefined) => event?.kind === "mouse" && event.type === "mouseWheel";

/** What goes in the next request: no more than one takes, a step back by itself, and of a drag where it is by then. */
function nextOf(queue: Press[]): Press {
  const first = queue.shift() as Press;
  if (first.back) return first;
  const events: BrowserInputEvent[] = [];
  let chars = 0;
  let from: BrowserInputEvent[] | undefined = first.events;
  while (from) {
    while (from.length > 0) {
      const event = from[0] as BrowserInputEvent;
      const more = event.kind === "text" ? event.text.length : 0;
      if (events.length === BROWSER_INPUT_BATCH || chars + more > TEXT_EVENT_MAX) {
        queue.unshift({ events: from });
        return { events };
      }
      from.shift();
      chars += more;
      const last = events.at(-1);
      if (isDrag(event) && isDrag(last)) events[events.length - 1] = event;
      else if (event.kind === "mouse" && last?.kind === "mouse" && isWheel(event) && isWheel(last))
        events[events.length - 1] = {
          ...event,
          deltaX: (last.deltaX ?? 0) + (event.deltaX ?? 0),
          deltaY: (last.deltaY ?? 0) + (event.deltaY ?? 0),
        };
      else events.push(event);
    }
    from = queue[0]?.back ? undefined : queue.shift()?.events;
  }
  return { events };
}

/** Sends what a person does there, one request at a time and in order. What couldn't be sent is dropped with what waited. */
export function useBrowserPresses(
  send: (does: Press) => Promise<{ kept: boolean }>,
  tell: { kept: () => void; failed: (error: unknown) => void },
) {
  const latest = useRef({ send, tell });
  latest.current = { send, tell };
  const hand = useRef<{ queue: Press[]; busy: boolean }>({ queue: [], busy: false });
  const [press] = useState(() => async (does: Press) => {
    const { current } = hand;
    current.queue.push({ ...does, events: [...does.events] });
    if (current.busy) return;
    current.busy = true;
    try {
      while (current.queue.length > 0) {
        const { kept } = await latest.current.send(nextOf(current.queue));
        if (kept) latest.current.tell.kept();
      }
    } catch (error) {
      current.queue = [];
      latest.current.tell.failed(error);
    } finally {
      current.busy = false;
    }
  });
  return press;
}

/* The people an app may ask, on its Reach tab. */

type Asked = Pick<WorkspaceAppAccess, "people" | "peopleMissing">;
export interface AskedPersonRow {
  need: string;
  title: string;
  lines: string[];
  takesBack: (app: string) => { title: string; line: string; change: WorkspaceAppAccessChange };
}
export const askedPersonRows = (t: TFunction, { people = [] }: Asked): AskedPersonRow[] =>
  people.map(({ need, label, person, used }) => ({
    need,
    title: person.name,
    lines: [...(label ? [forLine(t, label)] : []), ...(used ? [] : [t("workspaceApps.reads.unused")])],
    takesBack: (name) => ({
      title: t("workspaceApps.reads.asking", { name, place: person.name }),
      line: t("workspaceApps.reads.askingLine"),
      change: { peopleOut: [need] },
    }),
  }));
/** Whom its live Version asks to come and nobody chose anyone for. `change`: asks for it again. */
export const missingPeople = (
  t: TFunction,
  { peopleMissing = [] }: Asked,
): { need: string; asked: boolean; title: string; change: WorkspaceAppAccessChange }[] =>
  peopleMissing.map(({ need, label, asked }) => ({
    need,
    asked,
    title: t("workspaceApps.versions.item", { kind: t("channel.unknownPerson"), name: label }),
    change: { peopleAgain: [need] },
  }));
