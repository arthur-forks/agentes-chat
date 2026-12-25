/**
 * What a page and its host say to each other (ADR 0410 §3). Every message, both ways, is the JSON text of `{agentes: 1,
 * type, …}`: as text the host can weigh one before it looks inside. Promised to nobody but the two ends.
 */
export type { ErrorCode } from "@agenteschat/app-kit";

import type { OpenKind } from "@agenteschat/app-kit";
import type { Answer, Look, PageStart, SoundAsk, SoundNow, Standing, Viewer } from "./host";

/** The wire this kit speaks, said in `ready`: the phone keeps kits on disk, so the two ends can be of different ages. */
export const WIRE = 1;

/**
 * Where a page's error came. `load`: its script failed before it drew. `draw`: it threw while drawing. `code`: anywhere
 * else, a promise's among them.
 */
export type PageErrorKind = "load" | "draw" | "code";

/** The widths the server makes small pictures in. */
export type PictureWidth = 96 | 480 | 960;
/** What the page asks of the files its app showed it (ADR 0415 §5). `ref` and `to` are the server's own words for them. */
export type FileAsk =
  | { type: "picture"; ref: string; width: PictureWidth }
  | { type: "pick"; to: string; most: number }
  /** How long a sound plays, in milliseconds, or null. */
  | { type: "length"; ref: string }
  /** Has the person record something, in the product's own recorder. */
  | { type: "record"; to: string };

/** A person or a thing of the workspace, by its id. */
export interface NamedThing {
  kind: "person" | "channel" | "file" | "wiki" | "task";
  id: string;
}
/** What it is called, and of a person their photo made small, a WebP in base64. */
export interface NamedAs {
  name: string;
  picture?: string;
}
/** Who can be picked, as far as was asked. `more`: there are others, which what is typed finds. */
export interface People {
  people: ({ id: string; handle?: string } & NamedAs)[];
  more: boolean;
}
/** What the page asks of the ids it holds (ADR 0410 §3): each one's name or null, in their order, or the `People`. */
export type NameAsk = { type: "lookup"; things: NamedThing[] } | { type: "lookup"; people: string };

/** What shows of an element, in the page's own pixels: left, top, width, height. */
export type PlaceBox = [left: number, top: number, width: number, height: number];
/** Where the elements that the host follows are now (ADR 0412 §12). One out of sight, or gone, is left out. */
export interface PlacesSaid {
  places: Record<string, PlaceBox>;
  /** The one under the pointer while somebody marks. */
  over: PlaceBox | null;
}
/** What the host asks of the marks. What is left out stays as it was. */
export interface MarkAsk {
  type: "mark";
  /** Whether a press marks the element that is pressed, and does nothing else. */
  on?: boolean;
  /** The elements to say the places of, by their paths. */
  track?: string[];
  /** Brings one of them into sight. */
  reveal?: string;
}

/** What a page asks that is no call of its app's tools. */
export type PageAsk = FileAsk | NameAsk;

export type ToHost =
  | { type: "ready"; wire: number }
  | { type: "error"; kind: PageErrorKind; message: string; stack?: string }
  /** `id` comes first: the host finds it in a message too large to read. */
  | { type: "call" | "watch"; id: number; tool: string; input: unknown }
  /** Its input can't be written as JSON, so it can't be run. */
  | { type: "call" | "watch"; id: number; tool: string; noJson: true }
  | { type: "unwatch"; id: number }
  | { type: "go"; path: string }
  | { type: "back"; fallback: string }
  | { type: "open"; kind: OpenKind; id: string }
  | { type: "dim"; on: boolean }
  | { type: "review"; what?: string }
  | { type: "copy"; text: string }
  | ({ type: "rects" } & PlacesSaid)
  /** The element the person marked, and what it says. A null path: they gave it up. */
  | { type: "marked"; path: string | null; words?: string }
  | { type: "connect"; account: string }
  | { type: "file"; ref: string; to: "open" | "download" }
  | ({ type: "sound" } & SoundAsk)
  /** Files the person dropped or pasted go as they are beside it, and it is then no text. */
  | ({ id: number } & PageAsk);

export type ToPage =
  /** `reply` ends a call. `data` is a Watch's answer, each time it differs. */
  | ({ type: "reply" | "data"; id: number } & Answer)
  | { type: "route"; path: string }
  | ({ type: "theme" } & Look)
  | { type: "inset"; bottom: number }
  | ({ type: "standing" } & Standing)
  | { type: "level"; level: Viewer["level"] }
  | { type: "undim" }
  /** Heard by a script of its own (`frame/marking.ts`), which only a page whose app the person may have changed has. */
  | MarkAsk
  /** Where the sound the page asked for stands, a few times a second while it plays. */
  | { type: "sound"; sound: SoundNow };

/** What the host writes into the page's document for `agentesKit.open`. */
export type { PageStart };
