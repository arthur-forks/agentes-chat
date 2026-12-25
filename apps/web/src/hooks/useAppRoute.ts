import { APP_PAGE_MOVES, APP_PAGE_MOVES_MS } from "@agenteschat/adapters/app-guards";
import { appAddress, appRoute } from "@agenteschat/client/lib/workspace-app-address";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

/** What an entry of the history says of the app's page it holds. */
interface Kept {
  /** The route as the page wrote it, which it compares its links with. */
  appRoute?: string;
  /** How many routes of the app are under this one: a step back stays inside it while there are some. */
  appDepth?: number;
}

/**
 * Where an app's page is, kept in the address after `/apps/<app>` (ADR 0410 §1), so a link opens a record and the
 * browser's back button goes back inside the app first. Read and written straight on the history: the router reads a
 * search as values and writes `?v=1.0` back as `?v=1`. `pathOf`: a route's address in the product, one function while it
 * is the same page.
 */
export function useAppRoute(pathOf: (route?: string) => string) {
  const { history } = useRouter();
  // The address moves with the router, which draws again.
  useRouterState({ select: (s) => s.location.href });
  const base = pathOf();
  const { href, state } = history.location;
  const kept = state as Kept;
  const after = href.startsWith(base) ? href.slice(base.length) : null;
  const last = useRef("/");
  // Null: the person is on their way to another screen, and this one draws once more.
  if (after !== null && /^([/?#]|$)/.test(after)) {
    const path = appRoute(after.startsWith("/") ? after : `/${after}`) ?? "/";
    last.current = kept.appRoute && appAddress(kept.appRoute) === appAddress(path) ? kept.appRoute : path;
  }
  const route = last.current;

  const moves = useRef<number[]>([]);
  const leaving = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each entry the history lands on
  useEffect(() => {
    leaving.current = false;
  }, [href, state]);

  const go = useCallback(
    (to: string) => {
      const { href, state } = history.location;
      const path = pathOf(to);
      if (path === href) return;
      const now = Date.now();
      moves.current = moves.current.filter((at) => now - at < APP_PAGE_MOVES_MS);
      const depth = (state as Kept).appDepth ?? 0;
      // A page that moves without end would bury the way out of the app under its own routes.
      if (moves.current.length >= APP_PAGE_MOVES)
        return history.replace(path, { appRoute: to, appDepth: depth } as never);
      moves.current.push(now);
      history.push(path, { appRoute: to, appDepth: depth + 1 } as never);
    },
    [history, pathOf],
  );
  const back = useCallback(
    (fallback: string) => {
      // One at a time: the depth is read again only once the browser has moved, and two would step out of the app.
      if (leaving.current) return;
      if (((history.location.state as Kept).appDepth ?? 0) > 0) {
        leaving.current = true;
        history.back();
      } else history.replace(pathOf(fallback), { appRoute: fallback, appDepth: 0 } as never);
    },
    [history, pathOf],
  );
  return { route, go, back };
}
