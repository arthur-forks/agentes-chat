/**
 * How a person marks an element of the page to say what should change (ADR 0412 §12). A script of its own, which the server
 * hands out beside the core only to somebody who may have the app changed. It does nothing until the host asks, and
 * everything it says the host weighs.
 */
import type { MarkAsk, PlaceBox, PlacesSaid, ToHost } from "../wire";

/** The longest path the host takes, and the most of an element's words (`APP_MARK_PATH_CHARS`, `APP_MARK_WORDS_CHARS`). */
const PATH_CHARS = 300;
const WORDS_CHARS = 200;
/** As often as places are said while the page moves, and how often it is looked at for what moves by itself. */
const SAY_EVERY_MS = 50;
const LOOK_EVERY_MS = 1000;

/**
 * An element's place in the page: each step the tag, with its number among its like where it has any ("main>section:2>h2").
 * One too deep is the closest of those around it that can be told.
 */
export function pathOf(element: Element): string | null {
  const steps: string[] = [];
  for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
    const { parentElement: around, localName } = at;
    if (!around) return null;
    const like = [...around.children].filter((one) => one.localName === localName);
    steps.unshift(like.length > 1 ? `${localName}:${like.indexOf(at) + 1}` : localName);
  }
  while (steps.join(">").length > PATH_CHARS) steps.pop();
  return steps.join(">") || null;
}

/** The element there now, or null where the page has none. */
export function elementAt(path: string): Element | null {
  let at: Element = document.body;
  for (const step of path.split(">")) {
    const [name, number = "1"] = step.split(":");
    const next = [...at.children].filter((one) => one.localName === name)[Number(number) - 1];
    if (!next) return null;
    at = next;
  }
  return at === document.body ? null : at;
}

const wordsOf = (element: Element) =>
  ((element as HTMLElement).innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, WORDS_CHARS);

/** What shows of an element: its box within all that cuts it. Null: nothing does, or something is over it. */
export function shownOf(element: Element): PlaceBox | null {
  if (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    return null;
  const its = element.getBoundingClientRect();
  let [left, top, right, bottom] = [
    Math.max(its.left, 0),
    Math.max(its.top, 0),
    Math.min(its.right, innerWidth),
    Math.min(its.bottom, innerHeight),
  ];
  for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(at).overflow)) continue;
    const cut = at.getBoundingClientRect();
    left = Math.max(left, cut.left);
    top = Math.max(top, cut.top);
    right = Math.min(right, cut.right);
    bottom = Math.min(bottom, cut.bottom);
  }
  if (right - left < 1 || bottom - top < 1) return null;
  // Its pin stands on its top end corner: under a bar that sticks, or a dialog, it would be a pin on that.
  const seen = [
    [right - 1, top + 1],
    [(left + right) / 2, (top + bottom) / 2],
  ].some(([x = 0, y = 0]) => {
    const over = document.elementFromPoint(x, y);
    return !over || element.contains(over) || over.contains(element);
  });
  return seen ? ([left, top, right - left, bottom - top].map(Math.round) as PlaceBox) : null;
}

/** Speaks to the host with `say`. Returns what hears it, and ends it. */
export function marks(say: (message: Extract<ToHost, { type: "rects" | "marked" }>) => void) {
  let marking = false;
  let tracked: string[] = [];
  let over: Element | null = null;
  let last = "";
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const look = () => {
    waiting = undefined;
    if (!marking && tracked.length === 0) return;
    const places: PlacesSaid["places"] = {};
    for (const path of tracked) {
      const element = elementAt(path);
      const box = element && shownOf(element);
      if (box) places[path] = box;
    }
    const said: PlacesSaid = { places, over: marking && over ? shownOf(over) : null };
    const text = JSON.stringify(said);
    if (text === last) return;
    last = text;
    say({ type: "rects", ...said });
  };
  const soon = () => {
    waiting ??= setTimeout(look, SAY_EVERY_MS);
  };
  /** The element an event is on: a drawing whole, never one line of it. */
  const under = ({ target }: Event) => {
    const element = target instanceof Element ? (target.closest("svg") ?? target) : null;
    return element && element !== document.body && element !== document.documentElement ? element : null;
  };

  /** While somebody marks, a press is on the element and never on what it does. */
  const hold = (event: Event) => {
    if (!marking) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "click") return;
    const element = under(event);
    const path = element && pathOf(element);
    if (path) say({ type: "marked", path, words: wordsOf(elementAt(path) ?? element) });
  };
  const move = (event: Event) => {
    if (!marking) return;
    over = under(event);
    soon();
  };
  const gone = () => {
    over = null;
    if (marking) soon();
  };
  const key = (event: KeyboardEvent) => {
    if (!marking || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    say({ type: "marked", path: null });
  };
  const ends: (() => void)[] = [];
  const on = (at: EventTarget, type: string, hear: (event: never) => void) => {
    at.addEventListener(type, hear as EventListener, { capture: true });
    ends.push(() => at.removeEventListener(type, hear as EventListener, { capture: true }));
  };
  const presses = "pointerdown pointerup mousedown mouseup touchstart touchend click dblclick auxclick contextmenu";
  for (const type of `${presses} submit dragstart`.split(" ")) on(window, type, hold);
  on(window, "pointermove", move);
  on(window, "keydown", key);
  on(document.documentElement, "pointerleave", gone);
  on(window, "scroll", soon);
  on(window, "resize", soon);
  const every = setInterval(look, LOOK_EVERY_MS);

  return {
    hear({ on: now, track, reveal }: Omit<MarkAsk, "type">) {
      if (now !== undefined) {
        marking = now;
        over = null;
        document.documentElement.classList.toggle("agentes-marking", marking);
      }
      if (track) tracked = track;
      if (reveal) elementAt(reveal)?.scrollIntoView({ block: "center", inline: "nearest" });
      last = "";
      soon();
    },
    end() {
      clearInterval(every);
      clearTimeout(waiting);
      for (const end of ends) end();
    },
  };
}
