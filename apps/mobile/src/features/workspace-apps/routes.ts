import { APP_PAGE_MOVES, APP_PAGE_MOVES_MS } from "@agenteschat/adapters/app-guards";
import { appRoute } from "@agenteschat/client/lib/workspace-app-address";

/** Where the person is in an app's page: its routes, the one shown last. Nothing in it is written to (ADR 0410 §11). */
export interface AppRoutes {
  stack: readonly string[];
  /** The person touched the page since they last went back. */
  touched: boolean;
  /** When the latest routes were added. */
  moves: readonly number[];
}

export const startRoutes = (at?: string): AppRoutes => ({ stack: [appRoute(at) ?? "/"], touched: false, moves: [] });

export const shownRoute = ({ stack }: AppRoutes) => stack.at(-1) ?? "/";

/**
 * The page moved forward. It takes the shown route's place, and adds none to go back over, when it moves by itself right
 * after the person went back or moves without end: either would keep them from ever leaving the app.
 */
export function moveTo(routes: AppRoutes, to: string, now: number): AppRoutes {
  if (to === shownRoute(routes)) return routes;
  const moves = routes.moves.filter((at) => now - at < APP_PAGE_MOVES_MS);
  const added = routes.touched && moves.length < APP_PAGE_MOVES;
  return {
    ...routes,
    stack: [...(added ? routes.stack : routes.stack.slice(0, -1)), to],
    moves: added ? [...moves, now] : moves,
  };
}

/** One route back, or to `fallback` where none is under it. */
export function stepBack(routes: AppRoutes, fallback = "/"): AppRoutes {
  return { ...routes, touched: false, stack: routes.stack.length > 1 ? routes.stack.slice(0, -1) : [fallback] };
}

/** Points along the edge's strip that are a step back, and the speed (points a second) that makes a short one enough. */
const STRIP_BACK = 40;
const STRIP_FLICK = 400;

/**
 * Whether a finger that started on the strip along the iPhone's edge goes back, as it lifts: `moved` and `speed` are
 * away from that edge. One that came back, or was on its way there, goes nowhere.
 */
export const stripGoesBack = (moved: number, speed: number) =>
  moved > 0 && speed > -STRIP_FLICK && (moved >= STRIP_BACK || speed >= STRIP_FLICK);
