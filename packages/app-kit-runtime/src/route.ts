/** A route without its search and its trailing slash: "/orders/12". */
const pathOf = (route: string) => route.replace(/[?#].*$/, "").replace(/(?<=.)\/+$/, "");

/** Whether a route is `to` or inside it. "/" is only itself. */
export function isUnder(route: string, to: string): boolean {
  const [at, place] = [pathOf(route), pathOf(to)];
  return at === place || (place !== "/" && at.startsWith(`${place}/`));
}

/** Whether a route is a page of the list at `to`. A list at "/" is the app's first: every other route is a page of it. */
export const isPageOf = (route: string, to: string) =>
  pathOf(to) === "/" ? pathOf(route) !== "/" : isUnder(route, to) && !isUnder(to, route);

/** The one of `places` a route is in: the longest of those it is under. */
export const placeOf = <P extends { to: string }>(route: string, places: readonly P[]): P | undefined =>
  places.filter((p) => isUnder(route, p.to)).sort((a, b) => pathOf(b.to).length - pathOf(a.to).length)[0];
