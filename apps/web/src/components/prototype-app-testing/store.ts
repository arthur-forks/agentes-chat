// PROTOTYPE, throwaway: never merged. What the prototype shows now, kept in memory and mirrored in the address so a
// link reopens the same picture.
import { useSyncExternalStore } from "react";

export type Screen = "card" | "test" | "pair" | "ask" | "marks" | "talk" | "activity";
export const SCREENS: { value: Screen; label: string }[] = [
  { value: "card", label: "1. The card in the chat" },
  { value: "test", label: "2. A Version's page as a test" },
  { value: "pair", label: "3. Pairing inside a test" },
  { value: "ask", label: "4. Ask for a change" },
  { value: "marks", label: "5. A mark on an element" },
  { value: "talk", label: "6. The App conversation" },
  { value: "activity", label: "7. Test runs in Activity" },
];

export type Variant = "A" | "B" | "C";
/** What each screen's variants are. A screen that is not here is drawn once. */
export const VARIANTS: Partial<Record<Screen, { key: Variant; name: string; gist: string }[]>> = {
  card: [
    {
      key: "A",
      name: "A card that says why",
      gist: "The card says the Version, where it stands and why in one sentence, with one main button.",
    },
    {
      key: "B",
      name: "One line",
      gist: "The card is one line: the app, the Version, where it stands and its button. The why stays in the agent's own words.",
    },
  ],
  test: [
    {
      key: "A",
      name: "A bar above the frame",
      gist: "The switches are a bar of the host between the test line and the page. The page sits inset on a stage, so the bar reads as the host's.",
    },
    {
      key: "B",
      name: "A panel beside the frame",
      gist: "The switches are a panel of the host beside the page, each with its name. The page sits inset on a stage.",
    },
    {
      key: "C",
      name: "Behind one button",
      gist: "Only the test line shows. Its button opens the switches over the page, which keeps the whole room.",
    },
  ],
  pair: [
    {
      key: "A",
      name: "A strip on the pairing page",
      gist: "On the page the app named for its account, the host adds its own strip: this pairing is for the test and ends with it.",
    },
    {
      key: "B",
      name: "In the test line",
      gist: "The test line itself carries the sentence on every page of the test. Nothing is added on the pairing page.",
    },
  ],
  ask: [
    {
      key: "A",
      name: "The conversation opens beside",
      gist: "Ask for a change opens the App conversation beside the page, with the route and the Version already on its field.",
    },
    {
      key: "B",
      name: "A small dialog",
      gist: "Ask for a change is a small dialog over the page. Sending posts in the App conversation and says so, without opening it.",
    },
  ],
  talk: [
    {
      key: "A",
      name: "Beside the app",
      gist: "The App conversation is a column beside the app's page, as a file's conversation is beside the file.",
    },
    {
      key: "B",
      name: "A page of its own",
      gist: "The App conversation is a page of its own, reached from the app's header, with a way back to the app.",
    },
  ],
  activity: [
    {
      key: "A",
      name: "A switch on the tab",
      gist: "Activity has a switch at its top: the live app, or its Test runs. The two never share a list or a count.",
    },
    {
      key: "B",
      name: "A section at the foot",
      gist: "Test runs are a section of their own under the live app's activity, folded by Version.",
    },
  ],
};

/** The person at the screen. */
export type As = "owner" | "edit" | "manager";
export const AS: { value: As; label: string }[] = [
  { value: "owner", label: "Its owner" },
  { value: "edit", label: "Edit level, no manage_apps" },
  { value: "manager", label: "Someone with manage_apps" },
];

/** A screen's own states, by screen. The first is the default. */
export const STATES: Record<Screen, { value: string; label: string }[]> = {
  card: [
    { value: "all", label: "Every state in one conversation" },
    { value: "live", label: "Live" },
    { value: "ready", label: "Ready for your click" },
    { value: "approval", label: "Waiting for approval" },
    { value: "held", label: "Held back for testing" },
    { value: "failed", label: "The build failed" },
    { value: "waiting", label: "A test waits on a person" },
  ],
  test: [
    { value: "ok", label: "The page loads" },
    { value: "crash", label: "The page crashes on load" },
    { value: "dropped", label: "Its Test database was dropped" },
  ],
  pair: [
    { value: "code", label: "The code is showing" },
    { value: "linked", label: "Paired" },
    { value: "stopped", label: "The Listener stopped after 15 minutes" },
  ],
  ask: [
    { value: "open", label: "Writing it" },
    { value: "sent", label: "Sent" },
    { value: "closed", label: "Before asking" },
  ],
  marks: [
    { value: "list", label: "Comments on the page" },
    { value: "draft", label: "Marking an element" },
    { value: "resolved", label: "With the resolved ones shown" },
    { value: "forty", label: "Forty comments" },
    { value: "closed", label: "The column closed" },
  ],
  talk: [
    { value: "plain", label: "A change asked and built" },
    { value: "kit", label: "The notice after a failed rebuild" },
    { value: "asked", label: "After Ask the builder to fix it" },
  ],
  activity: [
    { value: "list", label: "The list" },
    { value: "run", label: "One Test run, opened" },
  ],
};

export type PageTheme = "light" | "dark";
export type Lang = "en" | "pt-BR" | "ar";
export type Looker = "owner" | "edit" | "use";
export type Net = "normal" | "slow" | "failing";

export type State = {
  on: boolean;
  screen: Screen;
  variant: Variant;
  state: string;
  as: As;
  data: "sample" | "worst";
  /** The switches of a test. */
  who: Looker;
  w: "1280" | "390";
  ptheme: PageTheme;
  lang: Lang;
  paused: boolean;
  lent: boolean;
  net: Net;
  failwrite: boolean;
  /** The switches are showing, where they hide behind a button. */
  open: boolean;
  /** The floating bar is hidden, for a picture. */
  shot: boolean;
};

const START: State = {
  on: false,
  screen: "card",
  variant: "A",
  state: "all",
  as: "owner",
  data: "sample",
  who: "owner",
  w: "1280",
  ptheme: "light",
  lang: "en",
  paused: false,
  lent: true,
  net: "normal",
  failwrite: false,
  open: false,
  shot: false,
};
let state: State = START;
const listeners = new Set<() => void>();
const KEYS = [
  "screen",
  "variant",
  "state",
  "as",
  "data",
  "who",
  "w",
  "ptheme",
  "lang",
  "paused",
  "lent",
  "net",
  "failwrite",
  "open",
] as const;

function write() {
  const u = new URL(window.location.href);
  for (const k of KEYS) {
    const v = state[k];
    if (v === START[k]) u.searchParams.delete(k);
    else u.searchParams.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  }
  window.history.replaceState(null, "", u);
}
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  // A screen's states are its own: one left over from another screen falls back to that screen's first.
  if (!STATES[state.screen].some((s) => s.value === state.state))
    state = { ...state, state: STATES[state.screen][0]?.value ?? "" };
  if (!(VARIANTS[state.screen] ?? []).some((v) => v.key === state.variant)) state = { ...state, variant: "A" };
  write();
  for (const l of listeners) l();
}

/** Turned on by the story alone. Reads what the address asks for. */
export function enableProto() {
  const p = new URLSearchParams(window.location.search);
  const one = <T extends string>(k: string, all: readonly T[], d: T) =>
    all.includes(p.get(k) as T) ? (p.get(k) as T) : d;
  const flag = (k: string, d: boolean) => (p.has(k) ? p.get(k) === "1" : d);
  const screen = one<Screen>(
    "screen",
    SCREENS.map((s) => s.value),
    "card",
  );
  state = {
    on: true,
    screen,
    variant: one<Variant>("variant", ["A", "B", "C"], "A"),
    state: p.get("state") ?? "",
    as: one<As>("as", ["owner", "edit", "manager"], "owner"),
    data: one("data", ["sample", "worst"] as const, "sample"),
    who: one<Looker>("who", ["owner", "edit", "use"], "owner"),
    w: one("w", ["1280", "390"] as const, "1280"),
    ptheme: one<PageTheme>("ptheme", ["light", "dark"], "light"),
    lang: one<Lang>("lang", ["en", "pt-BR", "ar"], "en"),
    paused: flag("paused", false),
    lent: flag("lent", true),
    net: one<Net>("net", ["normal", "slow", "failing"], "normal"),
    failwrite: flag("failwrite", false),
    open: flag("open", false),
    shot: flag("shot", false),
  };
  if (!STATES[state.screen].some((s) => s.value === state.state))
    state = { ...state, state: STATES[state.screen][0]?.value ?? "" };
  if (!(VARIANTS[state.screen] ?? []).some((v) => v.key === state.variant)) state = { ...state, variant: "A" };
  for (const l of listeners) l();
  // A hand on the state for whoever takes the pictures, so one load of the catalog serves every picture.
  (window as unknown as { protoTesting?: unknown }).protoTesting = {
    set,
    reset: (patch: Partial<State>) => set({ ...START, on: true, shot: state.shot, ...patch }),
  };
}

export const proto = {
  set,
  flip: (by: number) => {
    const all = VARIANTS[state.screen];
    if (!all) return;
    const at = all.findIndex((v) => v.key === state.variant);
    set({ variant: all[(at + by + all.length) % all.length]?.key ?? "A" });
  },
  /** How many of the switches stand away from how the page would be opened by itself. */
  switched: () =>
    [
      state.who !== "owner",
      state.ptheme !== "light",
      state.lang !== "en",
      state.paused,
      !state.lent,
      state.net !== "normal",
      state.failwrite,
      state.w !== "1280",
    ].filter(Boolean).length,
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
export const readProto = () => state;
