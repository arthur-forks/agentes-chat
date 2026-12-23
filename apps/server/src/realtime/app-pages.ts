/**
 * The Workspace apps' pages a person has open, on their realtime socket (ADR 0410 §4). Its host sends what the page's
 * Watches last read, sealed by this server, and hears which of them are out of date: no table, no row, nobody's name.
 *
 *   → {"type":"app.watch","page":"…","app":"<uuid>","watches":[[1,"v1.…"]]}   held, in the place of what was said before
 *   → {"type":"app.unwatch","page":"…","watches":[1]}                          without `watches`: the page is gone
 *   ← {"type":"app.stale","page":"…","watches":[1]}
 */
import { APP_PAGE_WATCHES, APP_WATCH_FRAMES_A_SECOND, APP_WATCH_TABLES_BYTES } from "@agenteschat/adapters";
import type { AppWatchers, FollowedPage, HeldWatch } from "@agenteschat/engine";
import { z } from "zod";

/** The page's own state is held beside its Watches. */
const HELD = APP_PAGE_WATCHES + 1;
/** What `seal` makes of the most a Watch may have read: a third longer as text, and what the cipher adds. */
export const SEEN_CHARS = 2 * APP_WATCH_TABLES_BYTES;
const FRAME_CHARS = HELD * (SEEN_CHARS + 32) + 1000;
/** Lines one tab of the product has open, two for each app: its screen and its page. More than one app while it moves on. */
const PAGES = 8;

const id = z.number().int().nonnegative();
const page = z.string().min(1).max(40);
const AppPageFrame = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("app.watch"),
    page,
    app: z.uuid(),
    watches: z.array(z.tuple([id, z.string().max(SEEN_CHARS)])).max(HELD),
  }),
  z.object({ type: z.literal("app.unwatch"), page, watches: z.array(id).max(1000).optional() }),
]);
export type AppPageFrame = z.infer<typeof AppPageFrame>;

/** Undefined: the frame is about something else. Null: it is one of these, and wrong. */
export function parseAppPageFrame(raw: string | Buffer): AppPageFrame | null | undefined {
  if (!String(raw.slice(0, 40)).startsWith('{"type":"app.')) return undefined;
  if (raw.length > FRAME_CHARS) return null;
  try {
    return AppPageFrame.parse(JSON.parse(String(raw)));
  } catch {
    return null;
  }
}

/** One socket's pages, by the name their host gave each. */
export interface OpenAppPages {
  pages: Map<string, { app: string; page: FollowedPage; held: Set<number> }>;
  /** What it said of them this second. */
  heard: { from: number; frames: number };
}
export const noAppPages = (): OpenAppPages => ({ pages: new Map(), heard: { from: 0, frames: 0 } });

export function takeAppPageFrame(
  watchers: Pick<AppWatchers, "follow">,
  { orgId, userId, open }: { orgId: string; userId: string; open: OpenAppPages },
  frame: AppPageFrame,
  send: (frame: { type: "app.stale"; page: string; watches: number[] }) => void,
): void {
  const { pages, heard } = open;
  const there = pages.get(frame.page);
  if (frame.type === "app.unwatch") {
    if (frame.watches) {
      for (const one of frame.watches) there?.held.delete(one);
      there?.page.drop(frame.watches);
    } else {
      there?.page.close();
      pages.delete(frame.page);
    }
    return;
  }
  const stale = (watches: number[]) => send({ type: "app.stale", page: frame.page, watches });
  const now = Date.now();
  if (now - heard.from >= 1000) Object.assign(heard, { from: now, frames: 0 });
  const watches = frame.watches.map(([id, seen]): HeldWatch => ({ id, seen }));
  const known = there?.app === frame.app ? there : undefined;
  const held = known?.held ?? new Set<number>();
  for (const { id } of watches) held.add(id);
  // Not held, so nobody would tell of them: their host runs them again, a second later at the soonest.
  const refused = ++heard.frames > APP_WATCH_FRAMES_A_SECOND || held.size > HELD || (!there && pages.size >= PAGES);
  if (refused) {
    stale(watches.map(({ id }) => id));
    return;
  }
  if (known) {
    known.page.hold(watches);
    return;
  }
  there?.page.close();
  const page = watchers.follow({ orgId, userId, appId: frame.app }, (ids) => {
    for (const id of ids) held.delete(id);
    stale(ids);
  });
  pages.set(frame.page, { app: frame.app, page, held });
  page.hold(watches);
}

export function leaveAppPages({ pages }: OpenAppPages): void {
  for (const { page } of pages.values()) page.close();
  pages.clear();
}
