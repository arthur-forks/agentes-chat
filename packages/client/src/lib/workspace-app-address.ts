/** Where the pages of a Workspace app are: a route inside the app, and its address in the product (ADR 0410 §1). */
import { APP_PAGE_ROUTE_CHARS } from "@agenteschat/adapters/app-guards";

/**
 * Where a page may ask to move: a path inside its app, starting with one slash. Null for anything else, an outside address
 * and one that climbs out of the app's own among them.
 */
export function appRoute(path: unknown): string | null {
  if (typeof path !== "string" || path.length > APP_PAGE_ROUTE_CHARS) return null;
  // A browser drops some of these from an address and reads a backslash as a slash.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
  if (!/^\/(?!\/)/.test(path) || /[\\\u0000-\u001f\u007f]/.test(path)) return null;
  const [before = ""] = path.split(/[?#]/);
  const climbs = before.split("/").some((part) => /^(\.|%2e){1,2}$/i.test(part.trim()));
  return climbs || !isWellFormed(before) || appAddress(path) === null ? null : path;
}
const isWellFormed = (path: string) => {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
};

/** A route as the address bar holds it: what a browser would write in another way is written so here already. */
export function appAddress(route: string): string | null {
  try {
    return encodeURI(route).replace(/%25/g, "%");
  } catch {
    // Half of a character.
    return null;
  }
}

const enc = encodeURIComponent;
export const appPath = (orgId: string, app: string, route = "/") =>
  `/org/${enc(orgId)}/apps/${enc(app)}${route === "/" ? "" : (appAddress(route) ?? "")}`;
