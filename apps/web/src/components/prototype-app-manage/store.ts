// PROTOTYPE, throwaway: never merged. The prototype's whole state, in memory, with what a picture needs in the address.
import { useSyncExternalStore } from "react";
import { type AppSet, type Ask, type AskSet, asksOf, type ManageState, type Piece } from "./data";

export type Variant = "A" | "B" | "C";
export const VARIANTS: { key: Variant; name: string; gist: string }[] = [
  { key: "A", name: "A list to tick", gist: "One card lists every piece with a checkbox. An app is managed on a page with tabs. Go-live is a dialog." },
  { key: "B", name: "One piece at a time", gist: "A short card, then a walk through each piece. An app is managed on one long page. Go-live is a page." },
  { key: "C", name: "A card per piece", gist: "Each piece is its own card. An app is managed in a panel beside its page. Go-live is a strip over the page." },
];

export type Screen = "chat" | "inbox" | "apps" | "app" | "golive" | "phone";
export const SCREENS: { value: Screen; label: string }[] = [
  { value: "chat", label: "In a conversation" },
  { value: "inbox", label: "In the inbox" },
  { value: "apps", label: "Every app" },
  { value: "app", label: "One app" },
  { value: "golive", label: "Go-live" },
  { value: "phone", label: "Phone" },
];
export type Viewer = "holder" | "member";
export type Tab = "reach" | "tools" | "versions" | "activity" | "data";
export type Decision = { how: "approved" | "later" | "asked"; n: number };

type State = {
  on: boolean;
  variant: Variant;
  screen: Screen;
  ask: AskSet;
  as: Viewer;
  apps: AppSet;
  state: ManageState;
  tab: Tab;
  /** Go-live was refused: another version went live meanwhile. */
  refused: boolean;
  /** Variant C's strip, folded. */
  folded: boolean;
  /** Pieces not ticked (A), skipped (B) or set aside (C). */
  off: Record<string, boolean>;
  /** Variant C: pieces already allowed one by one, and those answered "Not now". */
  allowed: Record<string, boolean>;
  aside: Record<string, boolean>;
  choices: Record<string, string>;
  /** A tool of a request: not offered, or never asking. */
  tools: Record<string, { offered?: boolean; ask?: "ask" | "never" }>;
  decided: Record<string, Decision>;
  /** Variant B's walk: which request, and the step (the number of pieces is the recap). */
  review: { ask: string; step: number } | null;
  /** Variant C: every card shown. */
  all: Record<string, boolean>;
};

const params = () => new URLSearchParams(window.location.search);
const read = <T extends string>(key: string, among: readonly T[], or: T): T => {
  const v = params().get(key) as T | null;
  return v && among.includes(v) ? v : or;
};

/** The loud piece starts unticked: saying yes to it is a choice of its own. */
const startOff = (asks: Ask[]) => {
  const off: Record<string, boolean> = {};
  for (const a of asks) for (const p of a.pieces) if (p.loud) off[p.id] = true;
  return off;
};

let state: State = {
  on: false,
  variant: "A",
  screen: "chat",
  ask: "few",
  as: "holder",
  apps: "few",
  state: "live",
  tab: "reach",
  refused: false,
  folded: false,
  off: {},
  allowed: {},
  aside: {},
  choices: {},
  tools: {},
  decided: {},
  review: null,
  all: {},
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
  const ask = read<AskSet>("ask", ["one", "few", "twenty", "worst", "stale", "done"], "few");
  const asks = asksOf(ask);
  const off = startOff(asks);
  for (const id of (p.get("off") ?? "").split(",").filter(Boolean)) off[id] = true;
  const step = p.get("review");
  const first = asks[0];
  state = {
    ...state,
    on: true,
    variant: read<Variant>("variant", ["A", "B", "C"], "A"),
    screen: read<Screen>("screen", ["chat", "inbox", "apps", "app", "golive", "phone"], "chat"),
    ask,
    as: read<Viewer>("as", ["holder", "member"], "holder"),
    apps: read<AppSet>("apps", ["few", "forty", "worst"], "few"),
    state: read<ManageState>("state", ["live", "paused", "archived", "nobrowser", "full"], "live"),
    tab: read<Tab>("tab", ["reach", "tools", "versions", "activity", "data"], "reach"),
    refused: p.get("golive") === "refused",
    folded: p.get("fold") === "1",
    off,
    review: step && first ? { ask: first.id, step: step === "recap" ? first.pieces.length : Math.max(0, Number(step) - 1) } : null,
    all: p.get("all") === "1" && first ? { [first.id]: true } : {},
  };
  emit();
}

const remember = (key: string, value: string | null) => {
  const p = params();
  if (value === null) p.delete(key);
  else p.set(key, value);
  window.history.replaceState(null, "", `${window.location.pathname}?${p}`);
};

/** A fresh request: nothing ticked off, nothing decided. */
const fresh = (ask: AskSet) => ({ off: startOff(asksOf(ask)), allowed: {}, aside: {}, choices: {}, tools: {}, decided: {}, review: null, all: {} });

export const proto = {
  variant(v: Variant) {
    remember("variant", v);
    set({ variant: v, review: null });
  },
  step(by: 1 | -1) {
    const keys = VARIANTS.map((v) => v.key);
    proto.variant(keys[(keys.indexOf(state.variant) + by + keys.length) % keys.length] as Variant);
  },
  screen(s: Screen) {
    remember("screen", s);
    set({ screen: s, review: null });
  },
  ask(a: AskSet) {
    remember("ask", a);
    set({ ask: a, ...fresh(a) });
  },
  as(v: Viewer) {
    remember("as", v);
    set({ as: v, ...fresh(state.ask) });
  },
  apps(a: AppSet) {
    remember("apps", a);
    set({ apps: a });
  },
  state(s: ManageState) {
    remember("state", s);
    set({ state: s });
  },
  tab(t: Tab) {
    remember("tab", t);
    set({ tab: t });
  },
  refused(refused: boolean) {
    remember("golive", refused ? "refused" : null);
    set({ refused });
  },
  folded(folded: boolean) {
    remember("fold", folded ? "1" : null);
    set({ folded });
  },
  tick: (piece: string, on: boolean) => set({ off: { ...state.off, [piece]: !on } }),
  tickMany(pieces: Piece[], on: boolean) {
    const off = { ...state.off };
    for (const p of pieces) off[p.id] = !on;
    set({ off });
  },
  allow: (piece: string) => set({ allowed: { ...state.allowed, [piece]: true } }),
  setAside: (piece: string) => set({ aside: { ...state.aside, [piece]: true } }),
  choose: (piece: string, value: string) => set({ choices: { ...state.choices, [piece]: value } }),
  tool: (key: string, next: { offered?: boolean; ask?: "ask" | "never" }) => set({ tools: { ...state.tools, [key]: { ...state.tools[key], ...next } } }),
  decide: (ask: string, how: Decision["how"], n: number) => set({ decided: { ...state.decided, [ask]: { how, n } }, review: null }),
  undo(ask: string) {
    const decided = { ...state.decided };
    delete decided[ask];
    set({ decided });
  },
  review: (review: State["review"]) => set({ review }),
  showAll: (ask: string) => set({ all: { ...state.all, [ask]: true } }),
};

export function useProto() {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  return { ...s, asks: asksOf(s.ask), holder: s.as === "holder" };
}

export const choiceOf = (s: Pick<State, "choices">, piece: Piece) => s.choices[piece.id] ?? piece.choice?.value ?? "";
export const toolOf = (s: Pick<State, "tools">, piece: Piece, name: string) => ({ offered: true, ask: "ask" as const, ...s.tools[`${piece.id}:${name}`] });
