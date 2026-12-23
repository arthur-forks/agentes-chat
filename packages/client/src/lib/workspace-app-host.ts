/**
 * What the screen that shows a Workspace app's page is built on, the same on the web and on the phone (ADR 0410 §2):
 * the app as the server gives it, the App kit's files, and one opening of its page with the Bridge that answers it.
 */
import { APP_PAGE_ERROR_CHARS, APP_PAGE_START_MS } from "@agenteschat/adapters/app-guards";
import type { Look } from "@agenteschat/app-kit-runtime/host";
import { kitText } from "@agenteschat/app-kit-runtime/text";
import type { PageErrorKind } from "@agenteschat/app-kit-runtime/wire";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApi } from "../api/context";
import { keys } from "../api/keys";
import { useWorkspaceApps } from "../api/queries";
import { AppBridge, type AppBridgeHost } from "./workspace-app-bridge";
import { type AppWithPage, appPageParts, appPageStart, appRefusalText, type KitTexts } from "./workspace-app-page";

/**
 * An app opened by one person. Asked for afresh each time a screen opens it, and never again under a page that is
 * already there: a Version that went live meanwhile would take away what the person was typing.
 */
export const useWorkspaceAppPage = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  // It was opened to the person, closed under them, or lets them do something else (ADR 0401 §5): opened again at once.
  const apps = useWorkspaceApps(orgId).data?.apps;
  const level = apps && (apps.find(({ id, handle }) => id === app || handle === app)?.level ?? null);
  const was = useRef({ app, level });
  useEffect(() => {
    if (level === undefined) return;
    const before = was.current;
    was.current = { app, level };
    if (before.app === app && before.level !== undefined && before.level !== level)
      void qc.resetQueries({ queryKey: keys.workspaceAppPage(orgId, app), exact: true });
  }, [qc, orgId, app, level]);
  return useQuery({
    queryKey: keys.workspaceAppPage(orgId, app),
    queryFn: () => api.workspaceApps.page(orgId, app),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
};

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
export interface AppPlace extends Pick<AppBridgeHost, "post" | "go" | "back" | "copy" | "open"> {
  orgId: string;
  t: TFunction;
  language: string;
  /** Every string of that language, and English for what it lacks: the kit takes its own words out of them. */
  strings: { own: object; english: object };
  look: Look;
  route: string;
  inset: number;
}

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
  /** The person cleared the dim: the page dims nothing more until they are back in it, so it can't hold the window. */
  const cleared = useRef(false);
  const bridge = useRef<AppBridge | null>(null);
  const now = useRef(place);
  now.current = place;
  /** What the document of this opening says. The page is told of what changed since when it is ready. */
  const started = useRef({ route: place.route, look: place.look, inset: place.inset });

  const { app, page, standing } = opened;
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
    if (message) report({ kind: "load", message });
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
    const mine = new AppBridge(
      {
        post: (text) => now.current.post(text),
        go: (route) => now.current.go(route),
        back: (fallback) => now.current.back(fallback),
        copy: (text) => now.current.copy(text),
        open: (kind, id) => now.current.open(kind, id),
        call: (ask) => api.workspaceApps.call(now.current.orgId, app.id, ask),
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
          fail();
        },
      },
      { ...started.current, standing },
      new Set(page.reads),
    );
    bridge.current = mine;
    return () => {
      clearTimeout(late);
      mine.close();
    };
  }, [document]);

  const { route, look, inset } = place;
  const { theme, accent } = look;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the look by what is in it
  useEffect(() => {
    bridge.current?.update({ route, look: { theme, accent }, inset, standing });
  }, [route, theme, accent, inset, standing, document]);

  return {
    document,
    stage,
    dimmed,
    hear: (raw: unknown) => bridge.current?.hear(raw),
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
