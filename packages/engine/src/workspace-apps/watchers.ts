/**
 * Which answers of apps' pages are out of date (ADR 0404 §9, ADR 0410 §4). A Watch's host keeps, sealed, what the Watch
 * read and at which revision of the app's tables. Where a page's own call changed something, or its connection says it
 * still holds that, the server compares it with how far the tables have come since. All the page's host ever hears is
 * which of its own Watches to run again.
 */
import {
  APP_CHANGE_RETRY_MS,
  APP_WATCH_LINE_MS,
  APP_WATCH_TABLES_BYTES,
  APP_WATCHES_AT_ONCE,
  APP_WATCHES_TOLD_A_SECOND,
  appChangesTopic,
  listenResumedTopic,
  type PubSub,
  type Unsubscribe,
} from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import { aesGcmDecrypt, aesGcmEncrypt, deriveSecret, SealedValueError } from "../crypto";
import { type AppRevision, appRevision } from "./database";

/** Whose page of which app. */
export interface AppReader {
  orgId: string;
  appId: string;
  userId: string;
}
/** What an answer was read from. `tables` null: nobody can say, so any change of the app's may have changed it. */
export interface AppSeen {
  revision: number;
  tables: string[] | null;
}
/** A Watch as its host holds it: the host's own number for it, and what the server sealed with its last answer. */
export interface HeldWatch {
  id: number;
  seen: string;
}

export interface FollowedPage {
  /** These Watches are held under what they last read, in the place of what was said of them before. */
  hold(watches: readonly HeldWatch[]): void;
  drop(ids: readonly number[]): void;
  close(): void;
}

export interface AppWatchers {
  seal(reader: AppReader, seen: AppSeen): string;
  /** Of these, the ones to run again now that a call of the same page has changed something. */
  stale(reader: AppReader, watches: readonly HeldWatch[]): Promise<number[]>;
  /**
   * Runs a Watch once its turn among the app's has come, telling it if it waited. `first`: somebody waits for it, so it
   * goes ahead of the ones that only follow what others change. Null: its turn didn't come in time.
   */
  inLine<T>(
    appId: string,
    how: { first?: boolean; signal?: AbortSignal },
    run: (waited: boolean) => Promise<T>,
  ): Promise<T | null>;
  /** Says which of a page's Watches are out of date, each once, until it is held again. */
  follow(reader: AppReader, tell: (ids: number[]) => void): FollowedPage;
  close(): void;
}

interface Page {
  watches: Map<number, AppSeen>;
  /** Out of date, and still to be told so. */
  due: Set<number>;
  tell: (ids: number[]) => void;
}
interface Followed {
  id: string;
  pages: Set<Page>;
  off: Unsubscribe;
  /** As last read. */
  now?: AppRevision;
  reading: boolean;
  /** It changed while it was being read. */
  again: boolean;
  /** The pages with something due, the longest waiting first. */
  line: Set<Page>;
  /** How many Watches may be told now, and when that was counted. */
  room: { left: number; at: number };
  timer?: Timer;
}

const isStale = ({ revision, tables }: AppSeen, now: AppRevision) =>
  now.everything > revision ||
  // A copy of the server's database was put back since.
  now.revision < revision ||
  (tables ? tables.some((name) => (now.tables[name] ?? 0) > revision) : now.revision > revision);

export function createAppWatchers({
  db,
  pubsub,
  masterSecret,
}: {
  db: Database;
  pubsub: PubSub;
  masterSecret: string;
}): AppWatchers {
  const key = Buffer.from(deriveSecret(masterSecret, "app-watches"), "hex");
  const sealedFor = ({ orgId, appId, userId }: AppReader) => `app-watch|${orgId}|${appId}|${userId}`;
  /** Null: it isn't this person's of this app, or was sealed under another key. */
  const open = (reader: AppReader, sealed: string): AppSeen | null => {
    try {
      const [revision, tables] = JSON.parse(aesGcmDecrypt(key, sealed, sealedFor(reader)).toString());
      return { revision, tables };
    } catch (error) {
      if (error instanceof SealedValueError) return null;
      throw error;
    }
  };

  const followed = new Map<string, Followed>();

  /** Reads how far the app has come and says what is out of date by it. */
  const look = (app: Followed) => {
    app.again = true;
    if (app.reading) return;
    app.reading = true;
    void (async () => {
      while (app.again && app.pages.size > 0) {
        app.again = false;
        try {
          app.now = await appRevision(db, app.id);
          for (const page of app.pages) weigh(app, page);
          sendDue(app);
        } catch {
          app.again = true;
          await Bun.sleep(APP_CHANGE_RETRY_MS);
        }
      }
      app.reading = false;
    })();
  };
  const weigh = (app: Followed, page: Page) => {
    for (const [id, seen] of page.watches) {
      if (!app.now || !isStale(seen, app.now)) continue;
      page.watches.delete(id);
      page.due.add(id);
      app.line.add(page);
    }
  };
  const sendDue = (app: Followed) => {
    if (app.timer) return;
    const { room } = app;
    const since = ((performance.now() - room.at) / 1000) * APP_WATCHES_TOLD_A_SECOND;
    room.left = Math.min(APP_WATCHES_TOLD_A_SECOND, room.left + since);
    room.at = performance.now();
    for (const page of app.line) {
      if (room.left < 1) break;
      app.line.delete(page);
      if (page.due.size === 0) continue;
      room.left -= page.due.size;
      const ids = [...page.due];
      page.due.clear();
      page.tell(ids);
    }
    if (app.line.size === 0) return;
    app.timer = setTimeout(() => {
      app.timer = undefined;
      sendDue(app);
    }, 100);
  };

  const followedApp = (id: string): Followed => {
    const there = followed.get(id);
    if (there) return there;
    const app: Followed = {
      id,
      pages: new Set(),
      off: pubsub.subscribe(appChangesTopic(id), () => look(app)),
      reading: false,
      again: false,
      line: new Set(),
      room: { left: APP_WATCHES_TOLD_A_SECOND, at: performance.now() },
    };
    followed.set(id, app);
    return app;
  };
  const forget = (app: Followed) => {
    app.off();
    clearTimeout(app.timer);
    followed.delete(app.id);
  };
  const offResumed = pubsub.subscribe(listenResumedTopic, () => {
    for (const app of followed.values()) look(app);
  });

  /** The runs going now of each app, and who waits for one to end. */
  const lines = new Map<string, { going: number; first: Set<() => void>; rest: Set<() => void> }>();

  return {
    seal(reader, { revision, tables }) {
      const small = tables && Buffer.byteLength(JSON.stringify(tables)) <= APP_WATCH_TABLES_BYTES;
      return aesGcmEncrypt(key, Buffer.from(JSON.stringify([revision, small ? tables : null])), sealedFor(reader));
    },

    async stale(reader, watches) {
      const now = await appRevision(db, reader.appId);
      return watches.flatMap(({ id, seen }) => {
        const held = open(reader, seen);
        // What read no table may have read what the code itself holds: the page's own calls change that too.
        return !held?.tables || isStale(held, now) ? [id] : [];
      });
    },

    async inLine(appId, { first, signal }, run) {
      const line = lines.get(appId) ?? { going: 0, first: new Set(), rest: new Set() };
      lines.set(appId, line);
      const waits = line.going >= APP_WATCHES_AT_ONCE;
      if (waits) {
        const mine = first ? line.first : line.rest;
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const turn = () => resolve(true);
        const leave = () => {
          mine.delete(turn);
          resolve(false);
        };
        mine.add(turn);
        const late = setTimeout(leave, APP_WATCH_LINE_MS);
        signal?.addEventListener("abort", leave, { once: true });
        if (signal?.aborted) leave();
        const came = await promise;
        clearTimeout(late);
        signal?.removeEventListener("abort", leave);
        if (!came) return null;
      } else line.going++;
      try {
        return await run(waits);
      } finally {
        // Whoever is next takes this one's place, so that nobody new gets in between.
        const [next] = [...line.first, ...line.rest];
        if (next) {
          line.first.delete(next);
          line.rest.delete(next);
          next();
        } else if (--line.going === 0) lines.delete(appId);
      }
    },

    follow(reader, tell) {
      const page: Page = { watches: new Map(), due: new Set(), tell };
      const leave = () => {
        const app = followed.get(reader.appId);
        app?.pages.delete(page);
        app?.line.delete(page);
        if (app?.pages.size === 0) forget(app);
      };
      return {
        hold(watches) {
          const lost: number[] = [];
          for (const { id, seen } of watches) {
            page.due.delete(id);
            const held = open(reader, seen);
            if (held) page.watches.set(id, held);
            else lost.push(id);
          }
          if (lost.length > 0) tell(lost);
          // Nothing is followed for whoever has no answer of the app's.
          if (page.watches.size === 0) return;
          const app = followedApp(reader.appId);
          app.pages.add(page);
          const ahead = [...page.watches.values()].some(({ revision }) => revision > (app.now?.revision ?? -1));
          if (ahead) return look(app);
          weigh(app, page);
          sendDue(app);
        },
        drop(ids) {
          for (const id of ids) {
            page.watches.delete(id);
            page.due.delete(id);
          }
        },
        close: leave,
      };
    },

    close() {
      offResumed();
      for (const app of [...followed.values()]) forget(app);
    },
  };
}
