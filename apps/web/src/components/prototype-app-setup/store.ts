// PROTOTYPE, throwaway: never merged. What the prototype shows now, kept in memory and mirrored in the address so a
// link reopens the same picture.
import { useSyncExternalStore } from "react";
import type { AcctKey } from "./data";

export type Variant = "A" | "B" | "C" | "D";
export type Screen = "reach" | "chat" | "page" | "versions" | "version" | "import" | "agent" | "connectors" | "vault" | "phone";
export const SCREENS: { value: Screen; label: string }[] = [
  { value: "reach", label: "Reach tab, accounts and places" },
  { value: "chat", label: "Connect from a card in the chat" },
  { value: "page", label: "Connect from the app's own page" },
  { value: "versions", label: "Versions tab" },
  { value: "version", label: "Reading a Version" },
  { value: "import", label: "Importing a Package" },
  { value: "agent", label: "On an agent" },
  { value: "connectors", label: "Connectors screen" },
  { value: "vault", label: "A Vault item's access" },
  { value: "phone", label: "Phone" },
];

/** What each screen's three variants are; a screen that is not here is the same in the three. */
export const VARIANTS: Partial<Record<Screen, { key: Variant; name: string; gist: string }[]>> = {
  reach: [
    { key: "A", name: "One form", gist: "The connect dialog is one form: every field in sight, each typed or pointed at a Vault item." },
    { key: "B", name: "Steps", gist: "The connect dialog is a walk: where the values come from, then a group of fields at a time, then the check." },
    { key: "C", name: "A row per field", gist: "The connect dialog is a list of fields with their state. One opens at a time, and Connect waits for them all." },
    { key: "D", name: "The one chosen", gist: "Chosen: one form for a new account, with one picker at the top that fills what a Vault item can. Reconnecting opens as a row per field." },
  ],
  version: [
    { key: "A", name: "Down one page", gist: "A Version is one page read from the top: what changed, what it needs, what agents are told, its packages, its files." },
    { key: "B", name: "Files on the left", gist: "A Version is a reader: its parts and its files on the left, the one you picked on the right." },
    { key: "C", name: "Changes first", gist: "A Version opens on what differs from the live one, every changed file under the other. The rest is one switch away." },
    { key: "D", name: "The one chosen", gist: "Chosen: A. A Version is one page read from the top, and a file opens as a page with a way back." },
  ],
  import: [
    { key: "A", name: "A dialog with steps", gist: "Importing is a dialog: the file, the build, what it declares, where it goes." },
    { key: "B", name: "Straight to a Draft", gist: "Importing asks only where it goes. The Draft opens at once and is read there, with nothing approved." },
    { key: "C", name: "A page of its own", gist: "Importing is a page: the file and the build on the left, everything it declares on the right." },
    { key: "D", name: "The one chosen", gist: "Chosen: A. Importing is a dialog: the file, the build and what it declares, where it goes." },
  ],
};
VARIANTS.chat = VARIANTS.reach;
VARIANTS.page = VARIANTS.reach;

export type Dialog = "none" | "connect" | "oauth" | "widen" | "export" | "golive" | "confirm";
export const DIALOGS: { value: Dialog; label: string }[] = [
  { value: "none", label: "No dialog" },
  { value: "connect", label: "Connect an account" },
  { value: "oauth", label: "Connect by signing in" },
  { value: "widen", label: "Share with more people" },
  { value: "confirm", label: "Confirm a private channel" },
  { value: "export", label: "Export a Package" },
  { value: "golive", label: "Make a Version live" },
];
export type Step = "start" | "mid" | "checking" | "done" | "failed";
export const STEPS: { value: Step; label: string }[] = [
  { value: "start", label: "Nothing filled" },
  { value: "mid", label: "Partly filled" },
  { value: "checking", label: "Checking" },
  { value: "done", label: "Connected" },
  { value: "failed", label: "The check failed" },
];
export type ImportStep = "file" | "built" | "where" | "done" | "refused";
export const IMPORT_STEPS: { value: ImportStep; label: string }[] = [
  { value: "file", label: "Choosing the file" },
  { value: "built", label: "Built, what it declares" },
  { value: "where", label: "Where it goes" },
  { value: "done", label: "Arrived as a Draft" },
  { value: "refused", label: "Refused" },
];
export type Viewer = "manager" | "member";
export type Part = "changes" | "needs" | "told" | "packages" | "source" | "file";

type State = {
  on: boolean;
  variant: Variant;
  screen: Screen;
  dialog: Dialog;
  acct: AcctKey;
  why: "new" | "reconnect";
  step: Step;
  open: "none" | "portals";
  imp: ImportStep;
  origin: "match" | "none";
  as: Viewer;
  part: Part;
  file: string;
};
let state: State = { on: false, variant: "A", screen: "reach", dialog: "none", acct: "billing", why: "new", step: "start", open: "none", imp: "built", origin: "match", as: "manager", part: "changes", file: "lib/reminders/send.ts" };
const listeners = new Set<() => void>();
const KEYS: (keyof State)[] = ["variant", "screen", "dialog", "acct", "why", "step", "open", "imp", "origin", "as", "part", "file"];

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  const u = new URL(window.location.href);
  for (const k of KEYS) u.searchParams.set(k, String(state[k]));
  window.history.replaceState(null, "", u);
  for (const l of listeners) l();
}

/** Turned on by the story alone. Reads what the address asks for. */
export function enableProto() {
  const p = new URLSearchParams(window.location.search);
  const read = <T extends string>(k: string, all: readonly T[], d: T) => (all.includes(p.get(k) as T) ? (p.get(k) as T) : d);
  state = {
    on: true,
    variant: read<Variant>("variant", ["A", "B", "C", "D"], "A"),
    screen: read<Screen>("screen", SCREENS.map((s) => s.value), "reach"),
    dialog: read<Dialog>("dialog", DIALOGS.map((d) => d.value), "none"),
    acct: read<AcctKey>("acct", ["meta", "billing", "portal", "google"], "billing"),
    why: read<State["why"]>("why", ["new", "reconnect"], "new"),
    step: read<Step>("step", STEPS.map((s) => s.value), "start"),
    open: read<State["open"]>("open", ["none", "portals"], "none"),
    imp: read<ImportStep>("imp", IMPORT_STEPS.map((s) => s.value), "built"),
    origin: read<State["origin"]>("origin", ["match", "none"], "match"),
    as: read<Viewer>("as", ["manager", "member"], "manager"),
    part: read<Part>("part", ["changes", "needs", "told", "packages", "source", "file"], "changes"),
    file: p.get("file") ?? "lib/reminders/send.ts",
  };
  for (const l of listeners) l();
}

export const proto = {
  flip: (by: number) => {
    const all: Variant[] = ["A", "B", "C", "D"];
    set({ variant: all[(all.indexOf(state.variant) + by + 4) % 4] ?? "A" });
  },
  set,
  connect: (acct: AcctKey, why: State["why"] = "new", step: Step = "start") => set({ dialog: acct === "google" ? "oauth" : "connect", acct, why, step }),
  close: () => set({ dialog: "none" }),
  file: (file: string) => set({ part: "file", file }),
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
