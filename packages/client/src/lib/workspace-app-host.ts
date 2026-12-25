/**
 * What the screen that shows a Workspace app's page is built on, the same on the web and on the phone (ADR 0410 §2):
 * the app as the server gives it, the App kit's files, and one opening of its page with the Bridge that answers it.
 */
import { APP_PAGE_ERROR_CHARS, APP_PAGE_START_MS } from "@agenteschat/adapters/app-guards";
import type { Look, SoundNow } from "@agenteschat/app-kit-runtime/host";
import { kitText } from "@agenteschat/app-kit-runtime/text";
import type { PageErrorKind } from "@agenteschat/app-kit-runtime/wire";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApi } from "../api/context";
import { ApiError } from "../api/http";
import { keys } from "../api/keys";
import { useMe, useWorkspaceApps } from "../api/queries";
import type { AppPageAnswer, AppPageAsk, WorkspaceAppPage, WorkspaceAppPageNow } from "../api/types";
import type { AppPages } from "../realtime/app-pages";
import { can } from "./permissions";
import { AppBridge, type AppBridgeHost, type AppMarked, type PlacesSaid } from "./workspace-app-bridge";
import {
  type AppWithPage,
  appPageParts,
  appPageStart,
  appRefusalText,
  type KitTexts,
  standingForPage,
} from "./workspace-app-page";
import { closesPage } from "./workspace-app-states";

export type { AppPages };

/** How long until a server that didn't say how an open app stands is asked again. */
const ASK_AGAIN_MS = 15_000;

/** The server's own no, and not a server out of reach or in trouble. */
const isRefusal = (error: unknown) => error instanceof ApiError && [403, 404, 410].includes(error.status);

/** What the screen of an open page holds: what the server gave, and what became of it since. */
type Opened = WorkspaceAppPage & {
  /** The number of the Version that is live now. */
  live?: number | null;
  /** Of a test: why nothing of it answers any more. */
  over?: ApiError;
  /** Of a test: its page, while the app is one whose page nobody sees. */
  closed?: WorkspaceAppPage["page"];
};
interface HowOpened {
  queryKey: readonly unknown[];
  open(): Promise<WorkspaceAppPage>;
  now(opened: Opened): Promise<WorkspaceAppPageNow>;
  /** It isn't opened again by itself: what a test kept is gone, and only its person begins another. */
  stays: boolean;
}

/**
 * An app opened by one person, asked for afresh each time a screen opens it. While it is open, `pages` says when
 * something about the app itself may have changed: its standing and what the person may do with it are then the new ones,
 * and an app that closed to the person closes here. A page already there stays under a Version that went live meanwhile,
 * or it would take away what the person was typing: `hasNew` says there is one, and `refetch` opens it.
 */
export const useWorkspaceAppPage = (orgId: string, app: string, pages: AppPages | null | undefined) => {
  const api = useApi();
  return useOpened(orgId, app, pages, {
    queryKey: keys.workspaceAppPage(orgId, app),
    open: () => api.workspaceApps.page(orgId, app),
    now: () => api.workspaceApps.now(orgId, app),
    stays: false,
  });
};

/**
 * A Version's page opened as a test (ADR 0412 §9), once for each visit. Its person's connection says when the test is over:
 * its data went, or the Version is live. What is on screen then stays, under `over`. `again`: another one, `anew` on
 * nothing that the last kept.
 */
export const useWorkspaceAppTest = (
  orgId: string,
  app: string,
  version: number,
  pages: AppPages | null | undefined,
) => {
  const api = useApi();
  const cache = useQueryClient();
  const queryKey = keys.workspaceAppTest(orgId, app, version);
  const anew = useRef(false);
  const opened = useOpened(orgId, app, pages, {
    queryKey,
    open: () => api.workspaceApps.openTest(orgId, app, version, { anew: anew.current }),
    now: ({ app: { id }, test }) => api.workspaceApps.now(orgId, id, test?.run ? { run: test.run } : undefined),
    stays: true,
  });
  const change = (how: (now: Opened) => Opened) => cache.setQueryData<Opened>(queryKey, (now) => now && how(now));
  const {
    mutate: pair,
    isPending: pairing,
    error: pairingFailed,
  } = useMutation({
    mutationFn: ({ test, act }: { test: string; act: "start" | "stop" }) =>
      api.workspaceApps.testPairing(orgId, test, act),
    onSuccess: (pairing) => change((now) => (now.test ? { ...now, test: { ...now.test, pairing } } : now)),
  });
  return {
    ...opened,
    pair,
    pairing,
    pairingFailed,
    again: (how: { anew: boolean }) => {
      anew.current = how.anew;
      return cache.resetQueries({ queryKey, exact: true }).finally(() => {
        anew.current = false;
      });
    },
  };
};

function useOpened(orgId: string, app: string, pages: AppPages | null | undefined, how: HowOpened) {
  const cache = useQueryClient();
  const { queryKey, stays } = how;
  const query = useQuery({
    queryKey,
    queryFn: (): Promise<Opened> => how.open(),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { data: opened, refetch } = query;

  /** Asks how the app stands. False: the server didn't say. */
  const look = async (): Promise<boolean> => {
    const old = cache.getQueryData<Opened>(queryKey);
    if (!old) {
      // It was refused: it may be open to them by now (ADR 0401 §5).
      if (!stays && cache.getQueryState(queryKey)?.status === "error")
        await cache.resetQueries({ queryKey, exact: true });
      return true;
    }
    if (old.over) return true;
    try {
      // Nothing is open that could be lost.
      if (!old.page && !stays) {
        await refetch({ throwOnError: true });
        return true;
      }
      const { version, ...news } = await how.now(old);
      // Nobody sees the page of an Archived app or of one agentes.chat holds: asked for again, it says so in its place.
      if (closesPage(news.standing)) {
        if (stays)
          cache.setQueryData<Opened>(queryKey, {
            ...{ ...old, ...news, page: null, without: closedAs(news.standing) },
            closed: old.page ?? old.closed,
          });
        else await cache.resetQueries({ queryKey, exact: true });
        return true;
      }
      const back = old.closed ? { page: old.closed, without: null, closed: null } : {};
      cache.setQueryData<Opened>(queryKey, (now) => now && { ...now, ...news, ...back, live: version });
      return true;
    } catch (error) {
      if (!isRefusal(error)) return false;
      if (stays) {
        cache.setQueryData<Opened>(queryKey, (now) => now && { ...now, over: error as ApiError });
        return true;
      }
      // Asked for once more from nothing, which says why.
      await cache.resetQueries({ queryKey, exact: true });
      return true;
    }
  };
  const looks = useRef(look);
  looks.current = look;
  const closing = useRef<Promise<unknown> | null>(null);

  const { id, seen } = { id: opened?.app.id, seen: opened?.seen };
  useEffect(() => {
    if (!pages || !id || !seen) return;
    let again: ReturnType<typeof setTimeout> | undefined;
    let left = false;
    const ask = async () => {
      if (!(await looks.current()) && !left) again = setTimeout(ask, ASK_AGAIN_MS);
    };
    const line = pages.open(id, () => void ask());
    line.hold(0, seen);
    return () => {
      left = true;
      clearTimeout(again);
      line.close();
    };
  }, [pages, id, seen]);

  // What is none of the app's own changes, the person hears of with the rest of the workspace: its standing, and whether
  // they manage its apps. And of an app that isn't open here, their list of apps says when it is open to them.
  const org = useMe().data?.organizations.find((one) => one.id === orgId);
  const around = org && `${org.standing?.state ?? "active"} ${!!org.deletion} ${can(org, "manage_apps")}`;
  const apps = useWorkspaceApps(orgId).data?.apps;
  const level = apps && (apps.find(({ id, handle }) => id === app || handle === app)?.level ?? "none");
  const last = useRef({ app, around, level });
  useEffect(() => {
    const before = last.current;
    last.current = { app, around, level };
    const differs = (was: string | undefined, is: string | undefined) =>
      was !== undefined && is !== undefined && was !== is;
    if (before.app === app && (differs(before.around, around) || differs(before.level, level))) void looks.current();
  }, [app, around, level]);

  return {
    ...query,
    /** Another Version is live than the one whose page is open. */
    hasNew: !!opened?.page && opened.live != null && opened.live !== opened.page.version,
    /** The server refused a call of the page's as one who may not open the app: many at once are one. */
    refused: useCallback(() => {
      closing.current ??= looks.current().finally(() => {
        closing.current = null;
      });
    }, []),
    /** The person changed what the app may use of theirs: asks at once how it stands, whatever the connection says. */
    changed: useCallback(() => void looks.current(), []),
  };
}
const closedAs = ({ reason }: WorkspaceAppPage["standing"]) => (reason === "app_hold" ? "held" : "archived");

/** The kit's files, each read once: its address holds its hash. `read` is where the phone keeps them on disk. */
export function useKitTexts(
  kit: { scripts: string[]; styles: string[] } | undefined,
  read?: (path: string) => Promise<string>,
) {
  const api = useApi();
  const paths = [...(kit?.styles ?? []), ...(kit?.scripts ?? [])];
  const files = useQueries({
    queries: paths.map((path) => ({
      queryKey: ["app-kit", path],
      queryFn: () => (read ?? api.workspaceApps.kitFile)(path),
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: Number.POSITIVE_INFINITY,
    })),
  });
  const failed = files.some((file) => file.isError);
  const texts = files.map((file) => file.data);
  const whole = kit && texts.every((text) => text !== undefined);
  // Written once the last one is there: a new list would be a new document.
  const key = whole ? paths.join() : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says which files, and a file never changes
  const kitTexts = useMemo((): KitTexts | null => {
    if (!key || !kit) return null;
    const all = texts as string[];
    return { styles: all.slice(0, kit.styles.length), scripts: all.slice(kit.styles.length) };
  }, [key]);
  return { kit: kitTexts, failed, retry: () => void Promise.all(files.map((file) => file.isError && file.refetch())) };
}

/** Where the page is shown: what the host tells it, and what it does of the page's asking. */
export interface AppPlace
  extends Pick<
    AppBridgeHost,
    "post" | "go" | "back" | "copy" | "open" | "connect" | "review" | "file" | "pick" | "record" | "sound"
  > {
  orgId: string;
  t: TFunction;
  language: string;
  /** Every string of that language, and English for what it lacks: the kit takes its own words out of them. */
  strings: { own: object; english: object };
  look: Look;
  route: string;
  inset: number;
  /** The person's connection, which says when a Watch's answer is out of date. */
  pages: AppPages | null | undefined;
  /** Somebody can see the page: its tab, or the app on the phone, is in front. */
  visible: boolean;
  /** The server refused a call as from one who may not open the app: its screen finds out why. */
  refused(): void;
  /** Of a page opened as a test: what its host plays of it (`workspace-app-test.ts`). */
  playing?: AppPlaying;
  /** Where comments are pinned on the page (ADR 0412 §12). */
  marks?: AppMarks;
}
export interface AppMarks {
  /** The person's next press in the page marks what they press. */
  on: boolean;
  /** The elements with a pin, by their paths. */
  track: readonly string[];
  onRects(rects: PlacesSaid): void;
  onMarked(mark: AppMarked | null): void;
}
export interface AppPlaying {
  /** What is played now: once it is something else, all that the page keeps fresh is asked again. */
  key: string;
  /** Answers in the server's place, or hands the page's asking on to it. */
  call(ask: AppPageAsk, server: AppBridgeHost["call"]): ReturnType<AppBridgeHost["call"]>;
}
/** The first lines of a stack that say where, without the ones of the kit. */
const STACK_LINES = 3;

/**
 * One opening of an app's page. `document` is what the frame shows, in a new frame for each `opening`, and `hear` takes
 * what it says. `stage` is `failed` where the page left nothing to look at: its script broke before it drew, it never
 * started, or it left its document.
 */
export function useAppFrame(opened: AppWithPage, kit: KitTexts | null, place: AppPlace) {
  const api = useApi();
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState<"opening" | "open" | "failed">("opening");
  const [dimmed, setDimmed] = useState(false);
  /** Why there is nothing to look at, in the words of the page's own code: for whoever builds the app. */
  const [broke, setBroke] = useState<string | null>(null);
  const { app, page } = opened;
  const { state, reason } = standingForPage(opened.standing);
  const { level } = opened.viewer;
  /** A page opened again on a newer Version starts as any other, on the route it was on. */
  const [version, setVersion] = useState(page.version);
  if (version !== page.version) {
    setVersion(page.version);
    setStage("opening");
    setDimmed(false);
    setAttempt((n) => n + 1);
  }
  /** The person cleared the dim: the page dims nothing more until they are back in it, so it can't hold the window. */
  const cleared = useRef(false);
  const bridge = useRef<AppBridge | null>(null);
  const now = useRef(place);
  now.current = place;
  /** What the document of this opening says. The page is told of what changed since when it is ready. */
  const started = useRef({ route: place.route, look: place.look, inset: place.inset });

  // biome-ignore lint/correctness/useExhaustiveDependencies: written once an opening: a new document loses what the person was doing
  const document = useMemo(() => {
    if (!kit) return null;
    const { language, strings, look, route, inset } = now.current;
    started.current = { route, look, inset };
    const text = kitText(strings.own, strings.english);
    // One of its own for each opening: the text of two can be the same.
    return {
      opening: attempt,
      parts: appPageParts(page, kit, appPageStart(opened, { language, look, route, inset, text })),
    };
  }, [page, kit, attempt]);

  const report = (error: { kind: PageErrorKind; message: string; stack?: string }) =>
    void api.workspaceApps
      .reportError(place.orgId, app.id, {
        ...error,
        version: page.version,
        route: now.current.route.slice(0, APP_PAGE_ERROR_CHARS),
      })
      // The page goes on without it, and there is nobody to tell.
      .catch(() => {});
  /** The host's own word for why there is nothing to look at. */
  const fail = (message?: string) => {
    if (message) {
      report({ kind: "load", message });
      setBroke(message);
    }
    bridge.current?.close();
    setDimmed(false);
    setStage("failed");
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: one Bridge a document
  useEffect(() => {
    if (document === null) return;
    const late = setTimeout(
      () => fail(`The page had not started after ${APP_PAGE_START_MS / 1000} seconds.`),
      APP_PAGE_START_MS,
    );
    /** What the server says of a file or an id: a wait it asks for, or that there is nothing to say. */
    const said = async (ask: () => Promise<unknown>): Promise<AppPageAnswer> => {
      try {
        return { ok: true, value: await ask() };
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const { status, retryAfterMs, params } = error;
        const wait = status === 429 || status >= 500;
        const seconds = Number(params?.seconds) || Math.ceil((retryAfterMs ?? 0) / 1000) || undefined;
        return { ok: false, error: { code: wait ? "rate_limited" : "failed", seconds, retryable: wait } };
      }
    };
    const mine = new AppBridge(
      {
        post: (text) => now.current.post(text),
        go: (route) => now.current.go(route),
        back: (fallback) => now.current.back(fallback),
        copy: (text) => now.current.copy(text),
        connect: (account) => now.current.connect(account),
        review: (what) => now.current.review(what),
        open: (kind, id) => now.current.open(kind, id),
        file: (ref, to) => now.current.file(ref, to),
        pick: (ask) => now.current.pick(ask),
        record: (to) => now.current.record(to),
        sound: (ask) => now.current.sound(ask),
        rects: (rects) => now.current.marks?.onRects(rects),
        marked: (mark) => now.current.marks?.onMarked(mark),
        picture: (ref, width) => said(() => api.workspaceApps.picture(now.current.orgId, app.id, ref, width)),
        length: (ref) => said(() => api.workspaceApps.soundLength(now.current.orgId, app.id, ref)),
        names: (things) => said(() => api.workspaceApps.names(now.current.orgId, app.id, things)),
        people: (typed) => said(() => api.workspaceApps.people(now.current.orgId, app.id, typed)),
        call: (ask) => {
          const server: AppBridgeHost["call"] = async (ask) => {
            try {
              return await api.workspaceApps.call(now.current.orgId, app.id, ask);
            } catch (error) {
              if (isRefusal(error)) now.current.refused();
              throw error;
            }
          };
          const { playing } = now.current;
          return playing ? playing.call(ask, server) : server(ask);
        },
        say: (failure) => appRefusalText(now.current.t, failure),
        dim: (on) => setDimmed(on && !cleared.current),
        ready: () => {
          clearTimeout(late);
          setStage("open");
        },
        report: (error) => {
          report(error);
          if (error.kind !== "load") return;
          clearTimeout(late);
          const at = (error.stack ?? "").split("\n").filter((line) => line.trim() && !line.includes(error.message));
          setBroke([error.message, ...at.slice(0, STACK_LINES)].join("\n"));
          fail();
        },
      },
      { ...started.current, standing: { state, reason }, level },
      new Set(page.reads),
    );
    bridge.current = mine;
    mine.show(now.current.visible);
    return () => {
      clearTimeout(late);
      mine.close();
    };
  }, [document]);

  const { route, look, inset } = place;
  const { theme, accent } = look;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the look by what is in it
  useEffect(() => {
    bridge.current?.update({ route, look: { theme, accent }, inset, standing: { state, reason }, level });
  }, [route, theme, accent, inset, state, reason, level, document]);

  const { pages, visible } = place;
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for each document's Bridge
  useEffect(() => {
    bridge.current?.follow(pages ? (onStale) => pages.open(app.id, onStale) : null);
  }, [pages, app.id, document]);
  useEffect(() => bridge.current?.show(visible), [visible]);
  const { on = false, track = [] } = place.marks ?? {};
  const followed = track.join(" ");
  const asked = useRef("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the paths by what is in them, and again for each document's Bridge
  useEffect(() => {
    // A page nobody marks is never told of it.
    if (!on && !followed && !asked.current) return;
    asked.current = `${on} ${followed}`;
    bridge.current?.mark(on, track);
  }, [on, followed, document]);
  const played = place.playing?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each thing that is played
  useEffect(() => bridge.current?.refreshAll(), [played]);

  return {
    document,
    stage,
    broke: stage === "failed" ? broke : null,
    dimmed,
    hear: (raw: unknown) => bridge.current?.hear(raw),
    /** Where the sound the page asked for stands. */
    sound: (sound: SoundNow) => bridge.current?.sound(sound),
    /** Brings a marked element into sight. */
    reveal: (path: string) => bridge.current?.reveal(path),
    /** The person pressed what the page dimmed: what is open over the page closes. */
    undim: () => {
      cleared.current = true;
      setDimmed(false);
      bridge.current?.undim();
    },
    /** The person pressed inside the page. */
    pressed: () => {
      cleared.current = false;
    },
    /** The frame shows something that isn't the document it was given. */
    left: () => fail("The page moved away from its own document and was closed."),
    /** The page took the focus from a field of the product's, again and again. */
    stole: () => fail("The page kept taking the keyboard from a field outside it and was closed."),
    retry: () => {
      setStage("opening");
      setAttempt((n) => n + 1);
    },
  };
}
