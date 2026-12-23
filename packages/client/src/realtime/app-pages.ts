/**
 * The Workspace apps' pages open here, on the realtime socket (ADR 0410 §4): each holds what its Watches last read, as
 * the server sealed it, and hears which of them are out of date. All of it is said again to every new socket, so what
 * changed while there was none is heard as it opens.
 */
import { APP_WATCH_SAY_EVERY_MS } from "@agenteschat/adapters/app-guards";
import type { Timers } from "./connection";

export interface AppPageLine {
  /** `id`: whoever holds it knows it by this, once. */
  hold(id: number, seen: string): void;
  drop(id: number): void;
  close(): void;
}
/** These are held no more, and what they read may have another answer. */
export type AppPageStale = (ids: number[]) => void;
export interface AppPages {
  open(app: string, onStale: AppPageStale): AppPageLine;
}

type Frame =
  | { type: "app.watch"; page: string; app: string; watches: [number, string][] }
  | { type: "app.unwatch"; page: string; watches?: number[] };

interface Page {
  app: string;
  held: Map<number, string>;
  /** Not said to this socket yet. */
  unsaid: Set<number>;
  dropped: Set<number>;
  onStale: AppPageStale;
}

export function createAppPages({
  send,
  setTimeout,
}: {
  send: (frame: Frame) => void;
  setTimeout: Timers["setTimeout"];
}) {
  const pages = new Map<string, Page>();
  let named = 0;
  let waiting = false;

  const say = () => {
    for (const [name, page] of pages) {
      if (page.dropped.size > 0) send({ type: "app.unwatch", page: name, watches: [...page.dropped] });
      page.dropped.clear();
      const watches = [...page.unsaid].map((id): [number, string] => [id, page.held.get(id) as string]);
      page.unsaid.clear();
      if (watches.length > 0) send({ type: "app.watch", page: name, app: page.app, watches });
    }
  };
  const unsaid = () => [...pages.values()].some((page) => page.unsaid.size + page.dropped.size > 0);
  /** In a moment, together with what the page's other Watches were answered, and no more often than that. */
  const soon = () => {
    if (waiting || !unsaid()) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      say();
    }, APP_WATCH_SAY_EVERY_MS);
  };

  return {
    open(app: string, onStale: AppPageStale): AppPageLine {
      const name = `p${++named}`;
      const page: Page = { app, held: new Map(), unsaid: new Set(), dropped: new Set(), onStale };
      pages.set(name, page);
      return {
        hold(id, seen) {
          page.held.set(id, seen);
          page.unsaid.add(id);
          soon();
        },
        drop(id) {
          if (!page.held.delete(id)) return;
          if (!page.unsaid.delete(id)) page.dropped.add(id);
          soon();
        },
        close() {
          if (pages.delete(name)) send({ type: "app.unwatch", page: name });
        },
      };
    },
    /** A new socket, which knows of nothing. */
    resume() {
      for (const page of pages.values()) {
        page.dropped.clear();
        page.unsaid = new Set(page.held.keys());
      }
      say();
    },
    hear(frame: { page?: unknown; watches?: unknown }) {
      const page = pages.get(String(frame.page));
      if (!page || !Array.isArray(frame.watches)) return;
      const ids = frame.watches.filter((id): id is number => page.held.delete(id));
      for (const id of ids) page.unsaid.delete(id);
      if (ids.length > 0) page.onStale(ids);
    },
  };
}
