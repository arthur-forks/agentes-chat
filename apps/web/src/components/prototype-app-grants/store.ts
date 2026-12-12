// PROTOTYPE, throwaway: never merged. The prototype's whole state, in memory, with what a picture needs in the address.
import { useSyncExternalStore } from "react";
import {
  type Ask,
  asked,
  askOf,
  type DataSet,
  type Held,
  heldOf,
  type Level,
  type PersonState,
  type Piece,
  type Since,
  whatsappOf,
} from "./data";

export type Variant = "A" | "B" | "C";
export const VARIANTS: { key: Variant; name: string; gist: string }[] = [
  {
    key: "A",
    name: "A list to tick, one place by app",
    gist: "Asked with one card before the app's page opens. What you lent is in Settings, under your account, one app at a time.",
  },
  {
    key: "B",
    name: "Asked when needed, on the app itself",
    gist: "The page opens at once and a sheet asks for one thing when the page needs it. What you lent is behind a You button on the app.",
  },
  {
    key: "C",
    name: "In the inbox, by what was lent",
    gist: "The ask is an inbox item, with a red count on the app. What you lent is one page: views, accounts, computers, notifications.",
  },
];

export type Screen = "ask" | "home" | "app" | "read" | "file" | "channel" | "computer" | "again" | "phone";
export const SCREENS: { value: Screen; label: string }[] = [
  { value: "ask", label: "Being asked" },
  { value: "home", label: "What I lent" },
  { value: "app", label: "One app" },
  { value: "read", label: "What it read" },
  { value: "file", label: "A file's access" },
  { value: "channel", label: "A channel's apps" },
  { value: "computer", label: "My computer" },
  { value: "again", label: "Agree again" },
  { value: "phone", label: "Phone" },
];

/**
 * Where the ask stands. `start` is each variant's first sight: A's card, B's first sheet, C's inbox item. `second` is
 * B's sheet for the next thing, `page` C's app page while it waits, `later` after "Not now", `done` after "Allow".
 */
export type Step = "start" | "second" | "page" | "later" | "done";
export const STEPS: { value: Step; label: string }[] = [
  { value: "start", label: "First sight" },
  { value: "second", label: "B: the next thing" },
  { value: "page", label: "C: the app's page" },
  { value: "later", label: "After Not now" },
  { value: "done", label: "After Allow" },
];

export type Viewer = "member" | "manager";

type State = {
  on: boolean;
  variant: Variant;
  screen: Screen;
  data: DataSet;
  state: PersonState;
  step: Step;
  as: Viewer;
  /** The dialog that confirms taking a view back, for this app. */
  confirm: string | null;
  /** The computer's Apps switch. */
  apps: boolean;
  /** The file's access dialog with its list of who can be added open. */
  add: boolean;
  /** Variant C: only this app's rows. */
  filter: string;
  /** Pieces unticked on the card. */
  off: Record<string, boolean>;
  level: Record<string, Level>;
  since: Since;
  notify: "on" | "muted";
  /** What changed since the screen opened: views taken back, accounts disconnected or agreed, apps muted. */
  taken: Record<string, boolean>;
  gone: Record<string, boolean>;
  agreed: Record<string, boolean>;
  mute: Record<string, boolean>;
  /** The "agree again" card: answered. */
  again: "agreed" | "later" | null;
  /** The switcher shows: off with `bar=0`, for a picture with nothing over it. */
  bar: boolean;
};

const params = () => new URLSearchParams(window.location.search);
const read = <T extends string>(key: string, among: readonly T[], or: T): T => {
  const v = params().get(key) as T | null;
  return v && among.includes(v) ? v : or;
};

const fresh = {
  off: {},
  level: {},
  since: "now" as Since,
  notify: "on" as const,
  taken: {},
  gone: {},
  agreed: {},
  mute: {},
  again: null,
};

let state: State = {
  on: false,
  variant: "A",
  screen: "ask",
  data: "few",
  state: "lent",
  step: "start",
  as: "member",
  confirm: null,
  apps: false,
  add: false,
  filter: "",
  bar: true,
  ...fresh,
};
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  emit();
};

/** The story turns the prototype on: the real app never shows it. */
export function enableProto() {
  const p = params();
  const screen = read<Screen>(
    "screen",
    ["ask", "home", "app", "read", "file", "channel", "computer", "again", "phone"],
    "ask",
  );
  state = {
    ...state,
    on: true,
    variant: read<Variant>("variant", ["A", "B", "C"], "A"),
    screen,
    data: read<DataSet>("data", ["none", "few", "forty", "worst"], "few"),
    // Being asked starts with nothing granted, every other screen with something lent.
    state: read<PersonState>(
      "state",
      ["asked", "lent", "away", "taken", "reconnect", "newhost", "muted", "paused", "left"],
      "lent",
    ),
    step: read<Step>("step", ["start", "second", "page", "later", "done"], "start"),
    as: read<Viewer>("as", ["member", "manager"], "member"),
    confirm: p.get("confirm") === "1" ? "whatsapp" : null,
    apps: p.get("apps") === "on",
    add: p.get("add") === "1",
    filter: p.get("filter") ?? "",
    bar: p.get("bar") !== "0",
  };
  emit();
}

const remember = (key: string, value: string | null) => {
  const p = params();
  if (value === null) p.delete(key);
  else p.set(key, value);
  window.history.replaceState(null, "", `${window.location.pathname}?${p}`);
};

export const proto = {
  variant(v: Variant) {
    remember("variant", v);
    set({ variant: v });
  },
  move(by: 1 | -1) {
    const keys = VARIANTS.map((v) => v.key);
    proto.variant(keys[(keys.indexOf(state.variant) + by + keys.length) % keys.length] as Variant);
  },
  screen(s: Screen) {
    remember("screen", s);
    remember("confirm", null);
    set({ screen: s, confirm: null });
  },
  data(d: DataSet) {
    remember("data", d);
    set({ data: d, ...fresh });
  },
  state(s: PersonState) {
    remember("state", s);
    set({ state: s, ...fresh });
  },
  step(s: Step) {
    remember("step", s === "start" ? null : s);
    set({ step: s });
  },
  as(v: Viewer) {
    remember("as", v === "member" ? null : v);
    set({ as: v });
  },
  confirm(app: string | null) {
    remember("confirm", app ? "1" : null);
    set({ confirm: app });
  },
  apps(on: boolean) {
    remember("apps", on ? "on" : null);
    set({ apps: on });
  },
  add(add: boolean) {
    remember("add", add ? "1" : null);
    set({ add });
  },
  filter(app: string) {
    remember("filter", app || null);
    set({ filter: app });
  },
  tick: (piece: string, on: boolean) => set({ off: { ...state.off, [piece]: !on } }),
  level: (piece: string, level: Level) => set({ level: { ...state.level, [piece]: level } }),
  since: (since: Since) => set({ since }),
  notify: (notify: "on" | "muted") => set({ notify }),
  take(app: string) {
    remember("confirm", null);
    set({ taken: { ...state.taken, [app]: true }, confirm: null });
  },
  disconnect: (key: string) => set({ gone: { ...state.gone, [key]: true } }),
  agree: (key: string) => set({ agreed: { ...state.agreed, [key]: true } }),
  mute: (app: string, on: boolean) => set({ mute: { ...state.mute, [app]: on } }),
  again: (again: State["again"]) => set({ again }),
};

/** An app as it stands after what was pressed since the screen opened. */
const after = (s: State, h: Held): Held => ({
  ...h,
  view: s.taken[h.app.id] ? undefined : h.view,
  ended: s.taken[h.app.id] ? { how: "taken", when: "just now" } : h.ended,
  accounts: h.accounts
    .filter((a) => !s.gone[`${h.app.id}:${a.id}`])
    .map((a) =>
      s.agreed[`${h.app.id}:${a.id}`] && a.state === "newhost"
        ? { ...a, state: "ok" as const, hosts: [...a.hosts, ...(a.adds ?? [])], adds: undefined }
        : a,
    ),
  muted: s.mute[h.app.id] ?? h.muted,
});

export function useProto() {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  const ask: Ask = askOf(s.data);
  // The ask screen is about an app that holds nothing yet, unless the address says a state.
  const person: PersonState = s.screen === "ask" && !params().has("state") ? "asked" : s.state;
  const held = heldOf(s.data, person).map((h) => after(s, h));
  const pieces = asked(ask);
  const ticked = pieces.filter((x) => tickedOf(s, x));
  // One app is the one every screen is about, also where the person holds no app at all.
  const main: Held =
    held.find((h) => h.app.id === "whatsapp") ??
    after(s, whatsappOf(s.data === "none" ? "asked" : person === "asked" ? "lent" : person, ask.app));
  return { ...s, person, ask, held, pieces, ticked, main, manager: s.as === "manager" };
}

/** A piece is ticked unless the person unticked it. One that reaches anywhere starts unticked. */
export const tickedOf = (s: Pick<State, "off">, piece: Piece): boolean => !(s.off[piece.id] ?? Boolean(piece.anywhere));

export const levelOf = (s: Pick<State, "level">, piece: string): Level => s.level[piece] ?? "use";
