// PROTOTYPE, throwaway: never merged. The prototype's whole state, in memory, with the variant in the address.
import { useSyncExternalStore } from "react";
import { appsOf, type DataSet, IN_SIGHT, type ProtoApp } from "./data";

export type Variant = "A" | "B" | "C";
export const VARIANTS: { key: Variant; name: string; gist: string }[] = [
  { key: "A", name: "A section in the list", gist: "Apps are rows under their own heading. An open app's pages hang under its row." },
  { key: "B", name: "Tiles in the column", gist: "Each app is a tile among the tools. Its pages are tabs over the page." },
  { key: "C", name: "One Apps tool", gist: "One tile opens every app. Inside an app, the list becomes the app's own." },
];
export type Place = "always" | "more" | "hidden";

type State = {
  on: boolean;
  variant: Variant;
  set: DataSet;
  /** The open app and its page, or the launcher (variant C), or nothing: the product's own page shows. */
  open: { app: string; page: string } | "launcher" | null;
  places: Record<string, Place>;
  order: string[];
  customizing: boolean;
  phone: boolean;
};

const params = () => new URLSearchParams(window.location.search);
const read = <T extends string>(key: string, among: readonly T[], or: T): T => {
  const v = params().get(key) as T | null;
  return v && among.includes(v) ? v : or;
};

let state: State = {
  on: false,
  variant: "A",
  set: "few",
  open: null,
  places: {},
  order: [],
  customizing: false,
  phone: false,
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
  const data = read<DataSet>("data", ["none", "one", "few", "forty", "worst"], "few");
  state = { ...state, on: true, variant: read<Variant>("variant", ["A", "B", "C"], "A"), set: data, order: appsOf(data).map((a) => a.id) };
  emit();
}

const remember = (key: string, value: string) => {
  const p = params();
  p.set(key, value);
  window.history.replaceState(null, "", `${window.location.pathname}?${p}`);
};

export const proto = {
  variant(v: Variant) {
    remember("variant", v);
    set({ variant: v, open: null });
  },
  step(by: 1 | -1) {
    const keys = VARIANTS.map((v) => v.key);
    proto.variant(keys[(keys.indexOf(state.variant) + by + keys.length) % keys.length] as Variant);
  },
  data(d: DataSet) {
    remember("data", d);
    set({ set: d, open: null, places: {}, order: appsOf(d).map((a) => a.id) });
  },
  open(app: string, page?: string) {
    const a = appsOf(state.set).find((x) => x.id === app);
    if (a) set({ open: { app, page: page ?? (a.pages[0]?.id as string) } });
  },
  launcher: () => set({ open: "launcher" }),
  close: () => set({ open: null }),
  place: (app: string, place: Place) => set({ places: { ...state.places, [app]: place } }),
  move(app: string, by: 1 | -1) {
    const order = [...state.order];
    const i = order.indexOf(app);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j] as string, app];
    set({ order });
  },
  customize: (customizing: boolean) => set({ customizing }),
  phone: (phone: boolean) => set({ phone }),
};

export function useProto() {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  const all = appsOf(s.set);
  const apps = s.order.map((id) => all.find((a) => a.id === id)).filter((a): a is ProtoApp => !!a);
  const placeOf = (a: ProtoApp): Place => s.places[a.id] ?? (apps.indexOf(a) < IN_SIGHT ? "always" : "more");
  const open = s.open && s.open !== "launcher" ? s.open : null;
  const app = open ? (apps.find((a) => a.id === open.app) ?? null) : null;
  return {
    ...s,
    apps,
    placeOf,
    /** In sight, then one click away. Hidden ones are only in the list of every app. */
    inSight: apps.filter((a) => placeOf(a) === "always"),
    inMore: apps.filter((a) => placeOf(a) === "more"),
    app,
    page: app && open ? (app.pages.find((p) => p.id === open.page) ?? app.pages[0] ?? null) : null,
    launcher: s.open === "launcher",
  };
}
