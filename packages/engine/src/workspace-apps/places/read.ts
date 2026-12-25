/** What an app reads of its places, a page at a time (ADR 0409 §6): who may read what is `readable.ts`'s to say. */
import { APP_READ_ITEMS } from "@agenteschat/adapters";
import { type Executor, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { z } from "zod";
import { asQuote, forwardedOf } from "../../forwarded";
import { appAuthorOf } from "../../integrations/author";
import { voiceOf } from "../../message-preview";
import { NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { isSealedSql } from "./never";
import { type AppPlace, attachableSql, type BoundPlace, type ItemKind, KINDS, sharedSql } from "./readable";
import type { LentView } from "./view";

const { agents, artifacts, artifactVersions, driveFolders, issueAssignees, users } = schema;

export interface PlaceAuthor {
  type: "person" | "agent" | "app";
  id: string | null;
  name: string;
}
export interface PlaceFile {
  id: string;
  name: string;
  type: string;
  size: number | null;
  version: number;
  at: string;
}
export interface FolderFile extends PlaceFile {
  folder: string;
  shared: boolean;
}
export interface PlaceMessage {
  id: string;
  thread: string | null;
  text: string;
  at: string;
  editedAt: string | null;
  author: PlaceAuthor;
  files: PlaceFile[];
}
export interface PlaceTask {
  id: string;
  number: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  due: string | null;
  labels: string[];
  criteria: { text: string; done: boolean }[];
  assignees: PlaceAuthor[];
  at: string;
}
export interface PlacePage {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  version: number;
  at: string;
}
export interface Items {
  message: PlaceMessage;
  task: PlaceTask;
  file: FolderFile;
  page: PlacePage;
}

const iso = (at: Date | string) => new Date(at).toISOString();
export const uuidsSql = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

/** What the files that aren't kept as they are come out as. */
const MADE_TYPES: Record<string, string> = {
  document: "text/markdown",
  spreadsheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  slides: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  canvas: "application/json",
};
export const isMade = (kind: string) => Object.hasOwn(MADE_TYPES, kind);

interface FileRow {
  id: string;
  kind: string;
  title: string;
  version: number;
  updated_at: string;
  content_type: string | null;
  size: string | number | null;
}
const fileColumns = sql`a.id, a.kind::text as kind, a.title, a.current_version as version, a.updated_at,
  v.content_type, v.size`;
const fileTables = sql`${artifacts} a left join ${artifactVersions} v on v.artifact_id = a.id and v.version = a.current_version`;
const fileOf = (row: FileRow): PlaceFile => ({
  id: row.id,
  name: row.title,
  type: MADE_TYPES[row.kind] ?? row.content_type ?? "application/octet-stream",
  size: isMade(row.kind) || row.size === null ? null : Number(row.size),
  version: row.version,
  at: iso(row.updated_at),
});

type Which = { where: SQL; order: SQL; limit: number };

/** The rows of a kind that the app reads through this place, of those `which` picks. */
async function rowsFor<R>(db: Executor, app: AppRef, place: AppPlace, kind: ItemKind, columns: SQL, which: Which) {
  const { table, reads } = KINDS[kind];
  const from = kind === "file" ? fileTables : table;
  return rowsOf<R>(
    await db.execute(sql`select ${columns} from ${from} where ${reads(app, place)} and ${which.where}
      order by ${which.order} limit ${which.limit}`),
  );
}

interface MessageRow {
  id: string;
  thread_id: string | null;
  body: string;
  meta: Record<string, unknown>;
  created_at: string;
  edited_at: string | null;
  author_type: "person" | "agent" | "app";
  author_user_id: string | null;
  author_agent_id: string | null;
  person: string | null;
  agent: string | null;
}
const namesOf = (type: "person" | "agent", ids: SQL) =>
  type === "person"
    ? sql`(select u.name from ${users} u where u.id = ${ids})`
    : sql`(select g.name from ${agents} g where g.id = ${ids})`;

const attachedIds = ({ artifacts: files }: Record<string, unknown>): string[] =>
  Array.isArray(files) ? files.flatMap((one) => (z.uuid().safeParse(one?.id).success ? [one.id as string] : [])) : [];

/**
 * A voice message is its words, and none of ours in their place where nothing was heard. One that passes another on (ADR
 * 0337) has that one's quoted under its own, as everyone in the channel sees them.
 */
const textOf = ({ body, meta }: MessageRow) => {
  const voice = voiceOf(meta);
  const words = voice?.noWords ? (voice.text ?? "") : body;
  const passed = forwardedOf(meta);
  return passed?.body ? [words, asQuote(passed)].filter(Boolean).join("\n\n") : words;
};

const messageColumns = sql`m.id, m.thread_id, m.body, m.meta, m.created_at, m.edited_at, m.author_type, m.author_user_id,
  m.author_agent_id, ${namesOf("person", sql`m.author_user_id`)} as person,
  ${namesOf("agent", sql`m.author_agent_id`)} as agent`;

const messages = async (db: Executor, app: AppRef, place: AppPlace, which: Which): Promise<PlaceMessage[]> =>
  shownMessages(
    db,
    // In a person's name, only a file that is read by that name too: none is told of that can't be read.
    place.kind === "view" ? KINDS.file.reads(app, place) : attachableSql(app, place),
    await rowsFor<MessageRow>(db, app, place, "message", messageColumns, which),
  );

/** What an app is told that was said, whatever else of the channel it reads. */
export interface SaidMessage extends PlaceMessage {
  /** The message it quotes. */
  replyTo: string | null;
  /** It may be read by an app still: neither deleted nor a card. */
  stands: boolean;
  /** Its thread turned confidential: no app is told of it any more. */
  sealed: boolean;
}
/**
 * One message of a channel, by its id. Whether the app is to be told of it, its caller asked (`waysOf` in
 * `messages/state.ts`). `views`: whose views it came through. `isNeeds`: a channel the app was given itself brought it too,
 * and then all of its files go with it; else the ones that one of those people has it read.
 */
export async function saidMessage(
  db: Executor,
  app: AppRef,
  place: Pick<BoundPlace, "channelId">,
  id: string,
  { isNeeds, views }: { isNeeds: boolean; views: readonly LentView[] },
): Promise<SaidMessage | null> {
  const [row] = rowsOf<MessageRow & Pick<SaidMessage, "stands" | "sealed">>(
    await db.execute(sql`select ${messageColumns}, workspace_app_reads_message(m.body, m.meta, m.deleted_at) as stands,
        ${isSealedSql} as sealed
      from ${schema.messages} m where m.org_id = ${app.orgId}::uuid and m.channel_id = ${place.channelId}::uuid
        and m.id = ${id}::uuid`),
  );
  const isOurs = isNeeds
    ? attachableSql(app, place)
    : sql`(${sql.join(
        views.map((view) => KINDS.file.reads(app, { kind: "view", view, channelId: null })),
        sql` or `,
      )})`;
  const [shown] = row ? await shownMessages(db, isOurs, [row]) : [];
  if (!row || !shown) return null;
  const quoted = z.object({ messageId: z.uuid() }).safeParse(row.meta.replyTo);
  return { ...shown, replyTo: quoted.data?.messageId ?? null, stands: row.stands, sealed: row.sealed };
}

/** `isOurs`: over `artifacts` as `a`, which of the files on them the app is told of. */
async function shownMessages(db: Executor, isOurs: SQL, rows: MessageRow[]): Promise<PlaceMessage[]> {
  const ids = [...new Set(rows.flatMap(({ meta }) => attachedIds(meta)))];
  const files = ids.length
    ? rowsOf<FileRow>(
        await db.execute(sql`select ${fileColumns} from ${fileTables}
          where a.id = any(${uuidsSql(ids)}) and ${isOurs}`),
      )
    : [];
  const byId = new Map(files.map((row) => [row.id, fileOf(row)]));
  return rows.map((row) => ({
    id: row.id,
    thread: row.thread_id,
    text: textOf(row),
    at: iso(row.created_at),
    editedAt: row.edited_at && iso(row.edited_at),
    author: authorOf(row),
    files: attachedIds(row.meta).flatMap((id) => byId.get(id) ?? []),
  }));
}
function authorOf(row: MessageRow): PlaceAuthor {
  const { author_type: type } = row;
  if (type === "app") {
    const app = appAuthorOf(row.meta);
    return { type, id: app?.id ?? null, name: app?.sender ?? app?.name ?? "" };
  }
  return type === "person"
    ? { type, id: row.author_user_id, name: row.person ?? "" }
    : { type, id: row.author_agent_id, name: row.agent ?? "" };
}

async function tasks(db: Executor, app: AppRef, place: AppPlace, which: Which): Promise<PlaceTask[]> {
  type Row = Omit<PlaceTask, "due" | "at"> & { due: string | null; at: string };
  const columns = sql`t.id, t.number, t.title, t.description, t.status::text as status, t.priority::text as priority,
    t.due_date::text as due, t.labels, t.criteria, t.created_at as at,
    coalesce((select jsonb_agg(jsonb_build_object('type', ia.assignee_type, 'id', ia.assignee_id, 'name', coalesce(
        case when ia.assignee_type = 'agent' then (select g.name from ${agents} g where g.id::text = ia.assignee_id)
          else (select u.name from ${users} u where u.id = ia.assignee_id) end, '')) order by ia.position, ia.created_at)
      from ${issueAssignees} ia where ia.issue_id = t.id), '[]'::jsonb) as assignees`;
  const rows = await rowsFor<Row>(db, app, place, "task", columns, which);
  return rows.map(({ criteria, at, ...row }) => ({
    ...row,
    criteria: criteria.map(({ text, done }) => ({ text, done })),
    at: iso(at),
  }));
}

async function folderFiles(db: Executor, app: AppRef, place: AppPlace, which: Which): Promise<FolderFile[]> {
  // From the folder that was approved down: the names above it are none of the app's. A view has the whole Drive.
  const top = place.kind === "folder" ? place.folderId : null;
  const folder = sql`coalesce((with recursive up(id, parent, path) as (
      select f.id, f.parent_id, f.name from ${driveFolders} f where f.id = a.folder_id
        and f.id is distinct from ${top}::uuid
      union all select f.id, f.parent_id, f.name || '/' || up.path from ${driveFolders} f join up on f.id = up.parent
        where f.id is distinct from ${top}::uuid
    ) select up.path from up where up.parent is not distinct from ${top}::uuid limit 1), '')`;
  const shared = place.kind === "view" ? sql`false` : sharedSql(app);
  const columns = sql`${fileColumns}, ${shared} as shared, ${folder} as folder`;
  const rows = await rowsFor<FileRow & { shared: boolean; folder: string }>(db, app, place, "file", columns, which);
  return rows.map((row) => ({ ...fileOf(row), folder: row.folder, shared: row.shared }));
}

async function pages(db: Executor, app: AppRef, place: AppPlace, which: Which): Promise<PlacePage[]> {
  const columns = sql`w.id, w.title, w.folder, w.tags, w.version, w.updated_at as at`;
  const rows = await rowsFor<PlacePage>(db, app, place, "page", columns, which);
  return rows.map(({ at, ...row }) => ({ ...row, at: iso(at) }));
}

const READ: { [K in ItemKind]: (db: Executor, app: AppRef, place: AppPlace, which: Which) => Promise<Items[K][]> } = {
  message: messages,
  task: tasks,
  file: folderFiles,
  page: pages,
};

/** These, of the ones the app reads through this place. */
export const itemsNamed = <K extends ItemKind>(
  db: Executor,
  app: AppRef,
  place: AppPlace,
  kind: K,
  ids: readonly string[],
): Promise<Items[K][]> => {
  const { as } = KINDS[kind];
  const which = { where: sql`${as}.id = any(${uuidsSql(ids)})`, order: sql`${as}.id`, limit: ids.length };
  return ids.length === 0 ? Promise.resolve([]) : READ[kind](db, app, place, which);
};

/** What a page says of a file: null where its bytes are made as it is opened. */
export interface ShownFacts {
  name: string;
  type: string;
  size: number | null;
  width?: number;
  height?: number;
}
/** Of these files, the ones the app reads through this place, as its page shows them. */
export async function shownIn(
  db: Executor,
  app: AppRef,
  place: AppPlace,
  ids: readonly string[],
): Promise<Map<string, ShownFacts>> {
  if (ids.length === 0) return new Map();
  type Row = FileRow & { file_name: string | null; width: number | null; height: number | null };
  const which = { where: sql`a.id = any(${uuidsSql(ids)})`, order: sql`a.id`, limit: ids.length };
  const columns = sql`${fileColumns}, v.file_name, v.width, v.height`;
  const rows = await rowsFor<Row>(db, app, place, "file", columns, which);
  return new Map(
    rows.map((row) => {
      const { name, type, size } = fileOf(row);
      const pixels = row.width && row.height ? { width: row.width, height: row.height } : {};
      return [row.id, { name: isMade(row.kind) ? name : (row.file_name ?? name), type, size, ...pixels }];
    }),
  );
}

/** Where a page of a list ended. The list's `since` goes along, so that every page answers the first one's. */
const nextOf = z.tuple([
  z
    .string()
    .regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?\+00$/)
    .or(z.literal("")),
  z.uuid(),
  z.string(),
]);
export const packed = (parts: readonly unknown[]) => Buffer.from(JSON.stringify(parts)).toString("base64url");
export function unpacked<T>(given: string, shape: z.ZodType<T>, what: string): T {
  try {
    return shape.parse(JSON.parse(Buffer.from(given, "base64url").toString()));
  } catch {
    throw new NotTaken(`${what} is what an earlier answer gave, as it was`);
  }
}

/**
 * A page of what a place holds of a kind: messages from the newest back, and the rest in the order they were made, which no
 * change of theirs moves. `sinceNow`: the moment `changes` goes on from, taken before the first page is read.
 */
export async function listItems<K extends ItemKind>(
  db: Executor,
  app: AppRef,
  place: AppPlace,
  kind: K,
  { after, limit = APP_READ_ITEMS }: { after?: string; limit?: number },
  sinceNow: () => Promise<string>,
): Promise<{ items: Items[K][]; next: string | null; since: string }> {
  const [at, id, given] = after === undefined ? [] : unpacked(after, nextOf, "after");
  const since = given ?? (await sinceNow());
  const { as } = KINDS[kind];
  const byTime = kind === "message";
  if (byTime && id !== undefined && !at) throw new NotTaken("after is what an earlier answer gave, as it was");
  const where =
    id === undefined
      ? sql`true`
      : byTime
        ? sql`(m.created_at, m.id) < (${at}::timestamptz, ${id}::uuid)`
        : sql`${as}.id > ${id}::uuid`;
  const order = byTime ? sql`m.created_at desc, m.id desc` : sql`${as}.id`;
  const found = await READ[kind](db, app, place, { where, order, limit: limit + 1 });
  const items = found.slice(0, limit);
  const last = found.length > limit ? items.at(-1) : undefined;
  if (!last) return { items, next: null, since };
  // To the microsecond, which no `Date` holds.
  const [row] = byTime
    ? rowsOf<{ at: string }>(
        await db.execute(sql`select to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00' as at
          from ${schema.messages} m where m.id = ${last.id}::uuid and m.channel_id = ${place.channelId}::uuid`),
      )
    : [];
  return { items, next: packed([row?.at ?? "", last.id, since]), since };
}

/** Whether the app reads this very thing through the place. */
export async function readsItem(db: Executor, app: AppRef, place: AppPlace, kind: ItemKind, id: string) {
  const { table, as, reads } = KINDS[kind];
  const [found] = rowsOf(
    await db.execute(sql`select 1 from ${table} where ${as}.id = ${id}::uuid and ${reads(app, place)}`),
  );
  return found !== undefined;
}

/** A page of the wiki with its text. Null: none that the app reads. */
export async function readPage(db: Executor, app: AppRef, place: AppPlace, id: string) {
  const [row] = rowsOf<PlacePage & { text: string }>(
    await db.execute(sql`select w.id, w.title, w.folder, w.tags, w.version, w.updated_at as at, w.body as text
      from ${KINDS.page.table} where w.id = ${id}::uuid and ${KINDS.page.reads(app, place)}`),
  );
  return row ? { ...row, at: iso(row.at) } : null;
}
