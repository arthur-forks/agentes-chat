/**
 * The places of the workspace an app declares, and what a person bound each to (ADR 0409 §6, ADR 0403 §2): a Need of the
 * source is a name, and the row says which channel or folder it stands for here.
 */
import { asc, type Executor, eq, type SQL, schema, sql } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { workspaceAppBoundPlaces: places } = schema;
type Declaration = AppVersion["declaration"];

export type AppPlaceKind = schema.WorkspaceAppPlaceKind;
/** A place as the app's source asks for it. */
export interface PlaceNeed {
  need: string;
  is: AppPlaceKind;
  label: string;
  /** Of a channel: what was said before too. */
  history?: true;
  /** Of a channel: the app posts there, and hears what is answered to its posts (ADR 0409 §10). */
  posts?: true;
  /** It posts there and reads nothing else of it. */
  reads?: false;
}
export interface ApprovedPlace {
  need: string;
  kind: AppPlaceKind;
  reads: boolean;
  askedHistory: boolean;
  posts: boolean;
  stopped: schema.WorkspaceAppPlaceStop | null;
}

/**
 * The Needs of a Declaration that are places. Null for one this server can't serve yet, which keeps its Version from going
 * live: an agent, a person, a browser, the directory, a channel the app hears of each new message in.
 */
export function placeOf({ needs, messages, takenBack }: Declaration, name: string): PlaceNeed | null {
  const one = Object.hasOwn(needs, name) ? needs[name] : undefined;
  if (!one || takenBack) return null;
  const { need: is, label } = one;
  if (is === "folder" || is === "wiki") return { need: name, is, label };
  if (is !== "channel" || !(one.read || one.post)) return null;
  // Of a channel it only posts in, the handler hears what is answered to its posts, and that is served.
  if (one.read && messages.includes(name)) return null;
  return {
    ...{ need: name, is, label },
    ...(one.read === "history" ? { history: true } : {}),
    ...(one.post ? { posts: true } : {}),
    ...(one.read ? {} : { reads: false }),
  };
}
export const declaredPlaces = (declaration: Declaration): PlaceNeed[] =>
  Object.keys(declaration.needs).flatMap((name) => placeOf(declaration, name) ?? []);

export const approvedPlaces = (db: Executor, appId: string): Promise<ApprovedPlace[]> =>
  db
    .select({
      need: places.need,
      kind: places.kind,
      reads: readsThereSql,
      askedHistory: places.askedHistory,
      posts: postsThereSql,
      stopped: places.stopped,
    })
    .from(places)
    .where(eq(places.appId, appId))
    .orderBy(asc(places.need));
/** Whether an app reads the place, of a row of the bound places: one it only posts in is read from `infinity` on. */
const readsAt = (row: SQL) => sql<boolean>`(${row}.with_history or ${row}.reads_from < 'infinity')`;
const postsAt = (row: SQL) => sql<boolean>`(${row}.posts_from is not null)`;
export const readsThereSql = readsAt(sql`${places}`);

export const postsThereSql = postsAt(sql`${places}`);
/** The same over a row `p`. */
export const [readsHereSql, postsHereSql] = [readsAt(sql`p`), postsAt(sql`p`)];

/** What of a channel is asked for since it was approved. */
export type PlaceAdds = "read" | "history" | "post";
/** A place nobody approved as it is declared. `adds`: it was approved, and the app asks for these too since. */
export interface PlaceToApprove extends PlaceNeed {
  adds?: PlaceAdds[];
}
/**
 * One whose channel turned private is approved still: a person lets it read again (ADR 0409 §6). One whose channel or folder
 * is gone is bound to nothing. Whoever gave less than the history that was asked for is not asked for it again.
 */
export const placesToApprove = (declared: readonly PlaceNeed[], approved: readonly ApprovedPlace[]): PlaceToApprove[] =>
  declared.flatMap((one) => {
    const has = approved.find(({ need, kind, stopped }) => need === one.need && kind === one.is && stopped !== "gone");
    if (!has) return [one];
    const adds: PlaceAdds[] = [];
    if (one.reads !== false && !has.reads) adds.push("read");
    else if (one.history && !has.askedHistory) adds.push("history");
    if (one.posts && !has.posts) adds.push("post");
    return adds.length > 0 ? [{ ...one, adds }] : [];
  });
