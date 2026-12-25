/**
 * An app's own conversation (ADR 0412 §12, §13) as both apps read it: what a message of it is about, the pins of the
 * elements people marked on the page, and who reads it. The words and the path of an element are the page's own, so they
 * are only ever shown as text.
 */
import {
  APP_FIX_ERROR_CHARS,
  APP_MARK_PATH_CHARS,
  APP_MARK_WORDS_CHARS,
  APP_PAGE_ROUTE_CHARS,
} from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import type { AppMessageRef, AppRefInput, Message, WorkspaceAppConversation } from "../api/types";
import { isPinnedSelection, messageLiveRef, type ResolvedMark, resolvedOf } from "../live/types";
import { NAMES_SHOWN, namesText } from "./format";

const record = (raw: unknown) =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
const line = (raw: unknown, most: number) => (typeof raw === "string" ? raw.slice(0, most) : "");
const count = (raw: unknown) => (Number.isInteger(raw) && (raw as number) >= 1 ? (raw as number) : null);

/** `meta.appRef`, when it reads right. */
export function appRefOf(meta: Record<string, unknown> | null | undefined): AppMessageRef | null {
  const raw = record(meta?.appRef);
  if (typeof raw?.appId !== "string") return null;
  const mark = record(raw.mark);
  const path = line(mark?.path, APP_MARK_PATH_CHARS);
  const number = count(mark?.number);
  const words = line(mark?.words, APP_MARK_WORDS_CHARS);
  return {
    appId: raw.appId,
    name: line(raw.name, 200),
    route: line(raw.route, APP_PAGE_ROUTE_CHARS) || null,
    version: count(raw.version),
    test: raw.test === true,
    mark: path && number ? { path, number, ...(words ? { words } : {}) } : null,
  };
}
/** What a message says of an app's page: the server's word, or what a message still on its way carries. */
export const messageAppRef = (m: Pick<Message, "appRef" | "meta">): AppMessageRef | null =>
  m.appRef ?? appRefOf(m.meta);

/** A comment with a pin of its own, on a file (ADR 0208) or on an app's page: it can be resolved. */
export const isPinnedComment = (m: Pick<Message, "appRef" | "liveRef" | "meta">): boolean =>
  isPinnedSelection(messageLiveRef(m)?.selection) || Boolean(messageAppRef(m)?.mark);

/** What a message sends of it: the server names the app, and numbers the pin. */
export const appRefSent = ({ route, version, test, mark }: AppMessageRef): AppRefInput => ({
  ...(route ? { route } : {}),
  ...(version ? { version, test } : {}),
  ...(mark ? { mark: { path: mark.path, ...(mark.words ? { words: mark.words } : {}) } } : {}),
});

/** The app a conversation's root stands for, or null for any other message. */
export function appConversationOf(
  meta: Record<string, unknown> | null | undefined,
): { appId: string; name: string } | null {
  const raw = record(meta?.appConversation);
  return typeof raw?.appId === "string" ? { appId: raw.appId, name: line(raw.name, 200) } : null;
}

/** What the app failed with, of a message that "Ask the builder to fix it" posted: its code's own words. */
export function appFixErrors(meta: Record<string, unknown> | null | undefined): string[] {
  const errors = record(meta?.appFix)?.errors;
  return Array.isArray(errors)
    ? errors.flatMap((one) => line(record(one)?.text, APP_FIX_ERROR_CHARS).trim() || [])
    : [];
}

export interface AppComment {
  message: Message;
  ref: AppMessageRef & { mark: NonNullable<AppMessageRef["mark"]> };
  resolved: ResolvedMark | null;
}
/** Every comment on an element there is in the conversation, the oldest first. */
export const appCommentsOf = (messages: readonly Message[] | undefined): AppComment[] =>
  (messages ?? []).flatMap((message) => {
    const ref = messageAppRef(message);
    return ref?.mark ? [{ message, ref: { ...ref, mark: ref.mark }, resolved: resolvedOf(message.meta) }] : [];
  });

/** The number the next one gets, unless somebody else's comes first. */
export const nextMark = (comments: readonly AppComment[]) =>
  Math.max(0, ...comments.map(({ ref }) => ref.mark.number)) + 1;

/** One pin on the page: every comment on one element. */
export interface AppPin {
  path: string;
  /** The newest first. */
  comments: AppComment[];
  /** The one it shows: the one that is open, or its newest. */
  lead: AppComment;
  /** All that it shows are resolved. */
  faded: boolean;
}
/** Where on the app a place is, for its pins: a page's own query is another place, what follows a `#` is not. */
const placeOf = (route: string | null) => (route ?? "/").split("#")[0] || "/";
export const isOnRoute = (ref: { route: string | null }, route: string) => placeOf(ref.route) === placeOf(route);

/**
 * The pins of the page that is open, the newest first. Resolved ones only where they are shown, or one of them is the one
 * that is open (`focus`, a message's id).
 */
export function appPinsOf(
  comments: readonly AppComment[],
  { route, focus, resolved }: { route: string; focus: string | null; resolved: boolean },
): AppPin[] {
  const pins = new Map<string, AppComment[]>();
  for (const comment of [...comments].reverse()) {
    if (!isOnRoute(comment.ref, route)) continue;
    if (comment.resolved && !resolved && comment.message.id !== focus) continue;
    const { path } = comment.ref.mark;
    pins.set(path, [...(pins.get(path) ?? []), comment]);
  }
  return [...pins].flatMap(([path, its]) => {
    const lead = its.find(({ message }) => message.id === focus) ?? its.find((one) => !one.resolved) ?? its[0];
    return lead ? [{ path, comments: its, lead, faded: its.every((one) => one.resolved) }] : [];
  });
}
/** The comment a press on a pin opens: its lead, and pressed again, the one before it. */
export function pinOpens({ comments, lead }: AppPin, focus: string | null): AppComment {
  const at = comments.indexOf(lead);
  return lead.message.id === focus ? (comments[(at + 1) % comments.length] ?? lead) : lead;
}

/** Where something is on the app, in words: its page's route, and the Version. */
export function appPlaceWords(
  t: TFunction,
  { route, version, test }: Pick<AppMessageRef, "route" | "version" | "test">,
) {
  const which = version ? t(test ? "workspaceApps.test.title" : "workspaceApps.versions.one", { version }) : null;
  return { route, version: which };
}
/** The line over a message: what it is about, and where that is. */
export function appRefWords(t: TFunction, ref: AppMessageRef): { what: string; where: string } {
  const { route, version } = appPlaceWords(t, ref);
  const its = [route, version].filter((one) => one !== null);
  if (ref.mark)
    return {
      what: t("live.conversation.what.element", { n: ref.mark.number }),
      where: [ref.mark.words, ...its].filter(Boolean).join(" · "),
    };
  return { what: its[0] ?? ref.name, where: its.slice(1).join(" · ") };
}

/** Who reads the conversation, said over it. `nameOf`: a member's name, or null for somebody who left. */
export function appReadersLine(
  t: TFunction,
  { readerIds }: Pick<WorkspaceAppConversation, "readerIds">,
  me: string,
  nameOf: (id: string) => string | null | undefined,
): string {
  const others = readerIds.filter((id) => id !== me).flatMap((id) => nameOf(id) ?? []);
  return others.length > 0
    ? t("workspaceApps.talk.readers", { names: namesText(t, others, NAMES_SHOWN) })
    : t("workspaceApps.talk.onlyYou");
}
