/**
 * A look at a page by the agent that builds it (ADR 0412 §6, §11): what the server asks its computer to open, and what a
 * computer says that a page shows, which goes to a model.
 */
import { APP_LOOK_PICTURE_CHARS, APP_LOOK_TEXT_CHARS } from "./app-guards";

/** What a page shows: a JPEG as base64, and its text. */
export interface PageLook {
  picture: string;
  text: string;
}

/** `browser.look`: a page of this server's that a one-time address opens, at the size and in the theme of a person's window. */
export interface PageLookRequest {
  url: string;
  width: number;
  height: number;
  dark: boolean;
}
/** How the page stood as its picture was taken. `late`: it was still working on it. */
export const PAGE_LOOK_STATES = ["drawn", "failed", "late"] as const;
export type PageLookState = (typeof PAGE_LOOK_STATES)[number];

export const PAGE_LOOK_WIDTHS = [1280, 390] as const;
export const PAGE_LOOK_HEIGHTS = [400, 3000] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is wrong with a request, or null. The server makes them, and the computer never trusts one. */
export function pageLookProblem(request: unknown): string | null {
  if (!isRecord(request)) return "The request is missing";
  const { url, width, height, dark } = request;
  const at = typeof url === "string" && url.length <= 4000 ? URL.parse(url) : null;
  if (!at || !/^https?:$/.test(at.protocol) || at.username || at.password) return "The address isn't one of a page";
  if (!PAGE_LOOK_WIDTHS.some((one) => one === width)) return "The width isn't one of a window's";
  const [least, most] = PAGE_LOOK_HEIGHTS;
  if (!Number.isInteger(height) || Number(height) < least || Number(height) > most)
    return `The height must be between ${least} and ${most} px`;
  return typeof dark === "boolean" ? null : "The theme is missing";
}

/** What a computer says that a page shows, or null: it isn't that. */
export function readPageLook(v: unknown): PageLook | null {
  if (!isRecord(v) || typeof v.picture !== "string" || typeof v.text !== "string") return null;
  const isPicture = v.picture.length <= APP_LOOK_PICTURE_CHARS && /^\/9j\/[A-Za-z0-9+/]+=*$/.test(v.picture);
  return isPicture ? { picture: v.picture, text: v.text.slice(0, APP_LOOK_TEXT_CHARS) } : null;
}
