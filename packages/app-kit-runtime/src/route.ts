/** A route without its search and its trailing slash: "/orders/12". */
const pathOf = (route: string) => route.replace(/[?#].*$/, "").replace(/(?<=.)\/+$/, "");

/** Whether a route is `to` or inside it. "/" is only itself. */
export function isUnder(route: string, to: string): boolean {
  const [at, place] = [pathOf(route), pathOf(to)];
  return at === place || (place !== "/" && at.startsWith(`${place}/`));
}

/** The one of `places` a route is in: the longest of those it is under. */
export const placeOf = <P extends { to: string }>(route: string, places: readonly P[]): P | undefined =>
  places.filter((p) => isUnder(route, p.to)).sort((a, b) => pathOf(b.to).length - pathOf(a.to).length)[0];
