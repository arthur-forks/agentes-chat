// PROTOTYPE, throwaway: never merged. The prototype's whole state, in memory, with what a picture needs in the address.
import { useSyncExternalStore } from "react";
import type { OpenKey } from "./data";

export type Variant = "A" | "B" | "C" | "D";
export const VARIANTS: { key: Variant; name: string; gist: string }[] = [
  { key: "A", name: "A panel beside the list", gist: "The Activity tab is sections on one page. Whatever you click opens in a panel beside it, the list still in sight." },
  { key: "B", name: "A page of its own", gist: "The Activity tab has a list per kind. Whatever you click becomes a page, an execution with its steps on the left and one step on the right." },
  { key: "C", name: "One stream that unfolds", gist: "The Activity tab is one stream of everything that happened, newest first. A row unfolds where it is." },
  { key: "D", name: "The one chosen", gist: "The tab of A, sections with what needs a person first. Whatever you click becomes a page as in B, with an address of its own." },
];

export type Screen = "activity" | "all" | "mine" | "chat" | "phone";
export const SCREENS: { value: Screen; label: string }[] = [
  { value: "activity", label: "One app's activity" },
  { value: "all", label: "Executions of every app" },
  { value: "mine", label: "A person's own reads" },
  { value: "chat", label: "The hand-off in a channel" },
  { value: "phone", label: "Phone" },
];
/** What is open: an execution by its key, or one of the other things an app's activity holds. */
export type Open = OpenKey | "hook" | "schedule" | "listener" | "history" | "none";
export const OPENS: { value: Open; label: string }[] = [
  { value: "none", label: "Nothing open" },
  { value: "halted", label: "A halted execution" },
  { value: "waiting", label: "A waiting execution" },
  { value: "big", label: "300 steps" },
  { value: "long", label: "A page-long error, with a Visit" },
  { value: "live", label: "A live Visit" },
  { value: "hook", label: "A webhook's calls" },
  { value: "schedule", label: "A schedule's firings" },
  { value: "listener", label: "A Listener's key" },
  { value: "history", label: "The app's history" },
];
export type Viewer = "owner" | "holder";
export type AppState = "live" | "paused" | "back" | "nobrowser";
export const APP_STATES: { value: AppState; label: string }[] = [
  { value: "live", label: "Live" },
  { value: "paused", label: "Paused, or the workspace on hold" },
  { value: "back", label: "Back from a suspension" },
  { value: "nobrowser", label: "Waiting for its browser" },
];

type State = {
  on: boolean;
  variant: Variant;
  screen: Screen;
  open: Open;
  as: Viewer;
  state: AppState;
  /** A thousand halted calls. */
  thousand: boolean;
  /** The step in sight (B's right column, an unfolded one elsewhere). */
  step: string | null;
  /** Variant B's list in the Activity tab. */
  list: "executions" | "listeners" | "hooks" | "schedules" | "history";
};

const params = () => new URLSearchParams(window.location.search);
const read = <T extends string>(key: string, among: readonly T[], or: T): T => {
  const v = params().get(key) as T | null;
  return v && among.includes(v) ? v : or;
};

let state: State = { on: false, variant: "A", screen: "activity", open: "none", as: "owner", state: "live", thousand: false, step: null, list: "executions" };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
  const p = params();
  for (const k of ["variant", "screen", "open", "as", "state", "list"] as const) p.set(k, state[k]);
  if (state.step) p.set("step", state.step);
  else p.delete("step");
  if (state.thousand) p.set("calls", "thousand");
  else p.delete("calls");
  window.history.replaceState(null, "", `?${p}`);
};

/** The story turns the prototype on: the real app never shows it. */
export function enableProto() {
  const p = params();
  state = {
    on: true,
    variant: read<Variant>("variant", ["A", "B", "C", "D"], "A"),
    screen: read<Screen>("screen", ["activity", "all", "mine", "chat", "phone"], "activity"),
    open: read<Open>("open", OPENS.map((o) => o.value), "none"),
    as: read<Viewer>("as", ["owner", "holder"], "owner"),
    state: read<AppState>("state", ["live", "paused", "back", "nobrowser"], "live"),
    thousand: p.get("calls") === "thousand",
    step: p.get("step"),
    list: read<State["list"]>("list", ["executions", "listeners", "hooks", "schedules", "history"], "executions"),
  };
  for (const l of listeners) l();
}

export const proto = {
  step: (by: number) => {
    const i = VARIANTS.findIndex((v) => v.key === state.variant);
    set({ variant: VARIANTS[(i + by + VARIANTS.length) % VARIANTS.length]?.key ?? "A" });
  },
  screen: (screen: Screen) => set({ screen }),
  open: (open: Open) => set({ open, step: null }),
  as: (as: Viewer) => set({ as }),
  state: (s: AppState) => set({ state: s }),
  thousand: (thousand: boolean) => set({ thousand }),
  pick: (step: string | null) => set({ step }),
  list: (list: State["list"]) => set({ list }),
};

export function useProto() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
