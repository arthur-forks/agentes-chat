/**
 * The one seam between a page and what holds it (ADR 0410 §3): everything a part or a hook asks of the outside goes
 * through a `PageHost`. The Bridge fills it in the frame; `testing/fake-host.ts` does in tests and in the catalog.
 */
import type { OpenKind } from "@agenteschat/app-kit";
import type { KitText } from "./text";
import type { PageAsk } from "./wire";

/** The product's look: its theme and the workspace's accent (ADR 0193). */
export interface Look {
  theme: "light" | "dark";
  /** "#rrggbb", or null for the product's own. */
  accent: string | null;
}

/** The app's state. `reason` is a word from the platform's list of them (ADR 0414). */
export interface Standing {
  state: "live" | "paused";
  reason?: string;
}

/** Who is looking, and what they may do with the app. */
export interface Viewer {
  id: string;
  name: string;
  level: "use" | "edit";
}

/** What a page is told as it starts. */
export interface PageStart {
  viewer: Viewer;
  /** The viewer's language: the kit's own words, dates and numbers. */
  language: string;
  /** The app's one language (ADR 0416): the page's direction. */
  appLanguage: string;
  route: string;
  /** The app's tools that only read: they answer while it is Paused. */
  reads: readonly string[];
  look: Look;
  standing: Standing;
  /** What covers the page's foot on the phone, in pixels. */
  inset: number;
  /** The kit's own words, in the viewer's language (`kitText`). */
  text: KitText;
}

/** A refusal as it travels: `refusalOf` makes the `Error` a page is handed. */
export interface RefusalData {
  code: string;
  message: string;
  retryable: boolean;
  what?: string;
  reason?: string;
  appCode?: string;
}

export type Answer = { ok: true; value: unknown } | { ok: false; error: RefusalData };

/** Plays a sound from `at` seconds, also one that plays already, or pauses it. The host plays one at a time. */
export interface SoundAsk {
  ref: string;
  to: "play" | "pause";
  at?: number;
}
/** The sound the host has for the page, by the `ref` it was asked for with. Times are in seconds. */
export interface SoundNow {
  ref: string;
  state: "starting" | "playing" | "paused" | "ended" | "failed";
  at: number;
  /** As its player reads it, null until it does. */
  length: number | null;
}

/** What the host says by itself. */
export type HostEvent =
  | { type: "route"; route: string }
  | { type: "look"; look: Look }
  | { type: "standing"; standing: Standing }
  /** The person may do something else with the app now. */
  | { type: "viewer"; viewer: Viewer }
  | { type: "inset"; inset: number }
  | { type: "sound"; sound: SoundNow }
  /** The person cleared the dim over the rest of the window: what is open over the page closes. */
  | { type: "undim" };

export interface PageHost {
  start: PageStart;
  /** Runs a tool once. Never rejects. */
  call(tool: string, input: unknown): Promise<Answer>;
  /** Asks for a Watch: `hear` gets each answer that differs, until the returned function ends it. */
  watch(tool: string, input: unknown, hear: (answer: Answer) => void): () => void;
  /** Moves forward to a route. The host answers with `route`. */
  go(route: string): void;
  /** One step back, or to `fallback`. The host answers with `route`. */
  back(fallback: string): void;
  open(kind: OpenKind, id: string): void;
  copy(text: string): void;
  connect(account: string): void;
  /** Opens one of the app's files in the product's viewer, or downloads it. */
  file(ref: string, to: "open" | "download"): void;
  /** Asks for one of the app's sounds. The host answers with `sound`. */
  sound(ask: SoundAsk): void;
  /**
   * A small picture of a file, in base64, or null; a sound's length; or what the person added, or null for nothing.
   * `dropped`: the files they put on the page, which goes on to the host. Or what the ids it holds are called. Never
   * rejects: what can't be had is null.
   */
  ask(ask: PageAsk, dropped?: File[]): Promise<Answer>;
  /** Opens the card on which the person lends the app something. */
  review(what: string | undefined): void;
  /** Something opened over the page, or the last of it closed: the rest of the window dims with it. */
  dim(on: boolean): void;
  /** The page's own code threw, while it drew or (`code`) anywhere else. */
  report(error: { message: string; stack?: string }, kind?: "draw" | "code"): void;
  /** Hears what the host says, until the returned function is called. */
  hear(listener: (event: HostEvent) => void): () => void;
}

/** Whatever the page's code threw, as the host keeps it. */
export function reportOf(thrown: unknown): { message: string; stack?: string } {
  const { message, stack } = thrown instanceof Error ? thrown : new Error(String(thrown));
  return { message, stack };
}
