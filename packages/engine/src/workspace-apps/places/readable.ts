/**
 * What of the workspace an app may read (ADR 0409 §6): the one rule, as SQL, that every way to read asks: lists, what
 * changed, one file or page, a copy, a search, `canSee`. What never reaches an app (direct conversations, confidential
 * threads, cards of approvals and the like) is said in `never.ts`. Limited files, pages and tasks are left out here, and in
 * `view.ts`, which is what a person's Lent view covers, they are read as far as that person may see them.
 *
 * The conditions of a row are functions of the database (the migration `workspace_apps`), which its triggers ask too.
 */
import { and, type Executor, eq, type SQL, schema, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { type AppPlaceKind, type PlaceNeed, postsThereSql, readsThereSql } from "./approved";
import { isFileSql, isMessageSql } from "./never";
import { channelOfViewSql, fileOfViewSql, messageSeenSql, pageOfViewSql, taskOfViewSql, type ViewPlace } from "./view";

const { artifacts, channels, driveFolders, issues, messages, wikiPages } = schema;
const { workspaceAppBoundPlaces: places, workspaceAppSharedFiles: sharedFiles } = schema;

/** One place of an app's, as it is bound now. */
export interface BoundPlace {
  id: string;
  need: string;
  kind: AppPlaceKind;
  channelId: string | null;
  folderId: string | null;
  everywhere: boolean;
  /** False for a channel it only posts in: every rule below says no there, for it is read from `infinity` on. */
  reads: boolean;
  /** Of a channel: the app posts there (ADR 0409 §10). */
  posts: boolean;
}
/** Where an app reads: as itself in a place it was given, or in the name of a person who lent it their view. */
export type AppPlace = BoundPlace | ViewPlace;
export type ItemKind = "message" | "task" | "file" | "page";

const col = (name: string) => sql.raw(name);

/**
 * Over a row `p` of the bound places: whether it stands. Asked in every statement that reads, and not once before: a
 * place that is taken back, or whose channel turns private, gives nothing from then on.
 */
export const standsSql = sql`p.stopped is null and (p.kind <> 'channel' or exists (
  select 1 from ${channels} pc where pc.id = p.channel_id and pc.kind = 'channel' and pc.dm_key is null
    and pc.archived_at is null and pc.deleted_at is null and (pc.visibility = 'public' or p.as_private)))
  and (p.kind <> 'folder' or p.everywhere or p.folder_id is not null)`;
const standing = (place: BoundPlace) =>
  sql`exists (select 1 from ${places} p where p.id = ${place.id}::uuid and ${standsSql})`;
/** Whether something made at `at` is within what was approved: from then on, or whenever. */
const inTime = (
  place: BoundPlace,
  at: SQL,
) => sql`(${at} >= (select case when p.with_history then '-infinity'::timestamptz
  else p.reads_from end from ${places} p where p.id = ${place.id}::uuid))`;

/** Over `artifacts` as `a`: one that everyone in the workspace sees. */
const isOpenSql = sql`workspace_app_open_file(a.share, a.channel_id)`;

/** Over `messages` as `m`. */
const messageSql = (app: AppRef, place: BoundPlace) => sql`(m.org_id = ${app.orgId}::uuid
  and m.channel_id = ${place.channelId}::uuid and ${inTime(place, sql`m.created_at`)} and ${standing(place)}
  and ${isMessageSql})`;
/** Over `issues` as `t`. */
const taskSql = (app: AppRef, place: BoundPlace) => sql`(t.org_id = ${app.orgId}::uuid
  and t.channel_id = ${place.channelId}::uuid and not t.restricted and ${inTime(place, sql`t.created_at`)}
  and ${standing(place)})`;
/** Over `wiki_pages` as `w`. */
const pageSql = (app: AppRef, place: BoundPlace) =>
  sql`(w.org_id = ${app.orgId}::uuid and not w.restricted and w.deleted_at is null and ${standing(place)})`;

/** Over `artifacts` as `a`: a person shared this very file with the app. */
export const sharedSql = (app: AppRef) =>
  sql`exists (select 1 from ${sharedFiles} s where s.app_id = ${app.id}::uuid and s.artifact_id = a.id)`;
/**
 * Over `artifacts` as `a`, of a place in the Drive. In a folder a person named, whatever everyone sees; and of the whole
 * Drive only what was shared with everyone, so that no public channel's files come with it: those are the channel's to give.
 */
const folderFileSql = (app: AppRef, place: BoundPlace) => sql`(a.org_id = ${app.orgId}::uuid and ${isFileSql}
  and ${standing(place)} and (${
    place.everywhere ? sql`a.share = 'everyone'` : sql`(${isOpenSql} and a.folder_id in (${treeSql(place)}))`
  } or ${sharedSql(app)}))`;
/** The folders a place holds, itself among them. */
const treeSql = ({ folderId }: BoundPlace) => sql`with recursive tree(id) as (
  select ${folderId}::uuid union select f.id from ${driveFolders} f join tree on f.parent_id = tree.id
) select id from tree`;
/**
 * Over `artifacts` as `a`: a file on a message the app reads, that lives in the message's channel or that everyone sees. A
 * message may name a file of a direct conversation, whose card nobody else could open either.
 */
const attachedFileSql = (app: AppRef, place: BoundPlace) => sql`(${attachableSql(app, place)} and exists (
  select 1 from ${messages} m where ${messageSql(app, place)}
    and m.meta->'artifacts' @> jsonb_build_array(jsonb_build_object('id', a.id::text))))`;
/** The same, for the files of messages the app is reading already. */
export const attachableSql = (app: AppRef, place: Pick<BoundPlace, "channelId">) =>
  sql`(a.org_id = ${app.orgId}::uuid and ${isFileSql} and (a.channel_id = ${place.channelId}::uuid or ${isOpenSql}))`;

interface Kind {
  table: SQL;
  /** What the statements call the table. */
  as: SQL;
  /** Over a row of it: the app reads it through this place. */
  reads: (app: AppRef, place: AppPlace) => SQL;
}
export const KINDS: Record<ItemKind, Kind> = {
  message: {
    table: sql`${messages} m`,
    as: col("m"),
    reads: (app, place) => (place.kind === "view" ? messageSeenSql(app, place) : messageSql(app, place)),
  },
  task: {
    table: sql`${issues} t`,
    as: col("t"),
    reads: (app, place) => (place.kind === "view" ? taskOfViewSql(app, place) : taskSql(app, place)),
  },
  page: {
    table: sql`${wikiPages} w`,
    as: col("w"),
    reads: (app, place) => (place.kind === "view" ? pageOfViewSql(app, place) : pageSql(app, place)),
  },
  file: {
    table: sql`${artifacts} a`,
    as: col("a"),
    reads(app, place) {
      if (place.kind === "view") return fileOfViewSql(app, place);
      return place.kind === "folder" ? folderFileSql(app, place) : attachedFileSql(app, place);
    },
  },
};

/** Over `channels` as `c`: the app reads what is said there through this place. */
export const channelReadSql = (app: AppRef, place: AppPlace): SQL => {
  if (place.kind === "view") return channelOfViewSql(app, place);
  return sql`(c.org_id = ${app.orgId}::uuid and c.id = ${place.channelId}::uuid and ${inTime(place, sql`now()`)}
    and ${standing(place)})`;
};

/** What each kind of place holds. */
export const HOLDS: Record<AppPlace["kind"], readonly ItemKind[]> = {
  channel: ["message", "file", "task"],
  folder: ["file"],
  wiki: ["page"],
  view: ["message", "file", "task", "page"],
};

const boundRows = (db: Executor, app: AppRef, more?: SQL) =>
  db
    .select({
      id: places.id,
      need: places.need,
      kind: places.kind,
      channelId: places.channelId,
      folderId: places.folderId,
      everywhere: places.everywhere,
      reads: readsThereSql,
      posts: postsThereSql,
      stopped: places.stopped,
      stands: sql<boolean>`exists (select 1 from ${places} p where p.id = ${places}.id and ${standsSql})`,
    })
    .from(places)
    .where(and(eq(places.appId, app.id), eq(places.orgId, app.orgId), more))
    .orderBy(places.need);

/** The place a Need is bound to. Refused where it is bound to nothing, or to what the app may not read now. */
export async function placeFor(db: Executor, app: AppRef, declared: PlaceNeed): Promise<BoundPlace> {
  const [found] = await boundRows(db, app, eq(places.need, declared.need));
  if (!found || found.kind !== declared.is) throw refusal("not_bound", { what: declared.need });
  const { stopped, stands, ...place } = found;
  if (!stands) throw refusal("not_bound", { what: declared.need, reason: stopped ?? "gone" });
  return place;
}

/** Whether the app posts in this channel now, by whichever of its Needs. */
export const postsIn = async (db: Executor, app: AppRef, channelId: string): Promise<boolean> =>
  (await boundRows(db, app, eq(places.channelId, channelId))).some(({ posts, stands }) => posts && stands);

/** Every place an app reads now, of those the Version that runs declares. */
export async function placesNow(db: Executor, app: AppRef, declared: readonly PlaceNeed[]): Promise<BoundPlace[]> {
  const rows = await boundRows(db, app);
  return rows.flatMap(({ stopped: _, stands, ...place }) =>
    stands && place.reads && declared.some(({ need, is }) => need === place.need && is === place.kind) ? [place] : [],
  );
}
