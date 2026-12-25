/**
 * All of an app's files, or one folder's, into a zip that is written as it goes (ADR 0415 §11). It holds up nothing: no
 * lock, no transaction and none of the app's own places for parts, so the app writes on. What the zip has of a file is
 * what was at its path when its turn came: a file that is replaced or deleted meanwhile keeps its bytes long enough.
 */
import {
  APP_FILE_OLD_BYTES_MS,
  APP_FILES_LISTED,
  APP_FILES_ZIPPED_AT_ONCE,
  APP_FILES_ZIPPED_AT_ONCE_BYTES,
  APP_FOLDERS_LISTED,
} from "@agenteschat/adapters/app-guards";
import { and, type Database, type Executor, gt, rowsOf, schema, sql } from "@agenteschat/db";
import type { zipStream } from "../../zip";
import type { AppRef } from "../database";
import { bytesOf, isLost } from "./bytes";
import { archiveNames } from "./names";
import { type AppFileDeps, under } from "./records";

const { workspaceAppStoredFiles: files } = schema;

type Zip = ReturnType<typeof zipStream>;
type ZippedFile = Pick<
  typeof files.$inferSelect,
  "path" | "size" | "crc" | "createdAt" | "orgId" | "storageConfigId" | "blobKey"
>;

/** How many files are there now under a folder, null all, and what they take. */
export async function filesUnder(db: Database, app: AppRef, folder: string | null) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int`, bytes: sql<string>`coalesce(sum(${files.size}), 0)` })
    .from(files)
    .where(under(app, folder ?? ""));
  return { count: row?.count ?? 0, bytes: Number(row?.bytes ?? 0) };
}

export async function hasFilesUnder(db: Database, app: AppRef, folder: string | null): Promise<boolean> {
  const [one] = await db
    .select({ id: files.id })
    .from(files)
    .where(under(app, folder ?? ""))
    .limit(1);
  return one !== undefined;
}

export interface AppFolders {
  /** Each by its whole path, which ends in a slash. */
  folders: string[];
  /** Where the next page goes on. Null: this is the last one. */
  next: string | null;
}
/** The folders right inside of another, null none, that have a file somewhere under them. `after`: the last one that is known. */
export async function foldersIn(
  db: Executor,
  app: AppRef,
  { inside, after, limit = APP_FOLDERS_LISTED }: { inside: string | null; after?: string; limit?: number },
): Promise<AppFolders> {
  const folder = inside ?? "";
  // A slash and a zero follow each other, so this is the first path past all of a folder's own: none of them is read.
  const past = (one: ReturnType<typeof sql>) => sql`(left(${one}, -1) || '0') collate "C"`;
  const rest = sql`substr(${files.path}, ${[...folder].length + 1}::int)`;
  const first = (from: ReturnType<typeof sql>) => sql`
    select left(${files.path}, ${[...folder].length}::int + strpos(${rest}, '/')) collate "C" from ${files}
    where ${under(app, folder)} and strpos(${rest}, '/') > 0 and ${files.path} >= ${from}
    order by ${files.path} limit 1`;
  const rows = rowsOf<{ folder: string }>(
    await db.execute(sql`
      with recursive found(folder) as (
        select (${first(after === undefined ? sql`${folder}` : past(sql`${after}::text`))})
        union all
        select (${first(past(sql`found.folder`))}) from found where found.folder is not null)
      select folder from found where folder is not null limit ${limit + 1}`),
  ).map((row) => row.folder);
  const page = rows.slice(0, limit);
  return { folders: page, next: rows.length > limit ? (page.at(-1) ?? null) : null };
}

/** A page of them is read again after this long: what one that was replaced since had is still there by then. */
const PAGE_MS = APP_FILE_OLD_BYTES_MS / 4;
/** A store that breaks off is asked again from where it did, after so long: anything longer is the job's to wait for. */
const AGAIN_MS = [250, 1000, 4000];

/** A file's bytes from `start` on, over a store that breaks off now and then. */
async function* steadily(deps: Pick<AppFileDeps, "blobs">, file: ZippedFile, start = 0): AsyncGenerator<Uint8Array> {
  let came = start;
  for (let tries = 0; ; tries++)
    try {
      for await (const piece of bytesOf(deps, file, { start: came })) {
        came += piece.byteLength;
        tries = 0;
        yield piece;
      }
      return;
    } catch (error) {
      const wait = AGAIN_MS[tries];
      if (isLost(error) || wait === undefined) throw error;
      await Bun.sleep(wait);
    }
}
/** What `read` answers, and null where the store has lost the file's bytes. */
async function orLost<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isLost(error)) return null;
    throw error;
  }
}

/** Files that follow each other and are small enough to be held together, or one that isn't. */
function* handfuls(page: readonly ZippedFile[], most: number): Generator<ZippedFile[]> {
  let hand: ZippedFile[] = [];
  let bytes = 0;
  for (const file of page) {
    if (hand.length > 0 && (hand.length >= most || bytes + file.size > APP_FILES_ZIPPED_AT_ONCE_BYTES)) {
      yield hand;
      [hand, bytes] = [[], 0];
    }
    hand.push(file);
    bytes += file.size;
  }
  if (hand.length > 0) yield hand;
}

/**
 * Puts them in, by path. `mayGoOn` is asked now and then, and throws where nobody may read them any more. Answers how many
 * aren't in it, for the storage has lost their bytes.
 */
export async function zipFiles(
  deps: Pick<AppFileDeps, "db" | "blobs">,
  app: AppRef,
  zip: Zip,
  { folder, mayGoOn }: { folder: string | null; mayGoOn: () => Promise<void> },
): Promise<number> {
  const nameFor = archiveNames();
  // A folder's zip begins with the folder itself.
  const above = folder ? folder.lastIndexOf("/", folder.length - 2) + 1 : 0;
  let last: string | null = null;
  let leftOut = 0;
  for (;;) {
    await mayGoOn();
    const page: ZippedFile[] = await deps.db
      .select()
      .from(files)
      .where(last === null ? under(app, folder ?? "") : and(under(app, folder ?? ""), gt(files.path, last)))
      .orderBy(files.path)
      .limit(APP_FILES_LISTED);
    if (page.length === 0) return leftOut;
    const readAt = Date.now();
    // In the server's own database they come one by one: its connections are everybody's.
    const inDatabase = (await deps.blobs.forConfig(app.orgId, page[0]?.storageConfigId ?? null)).kind === "postgres";
    for (const hand of handfuls(page, inDatabase ? 1 : APP_FILES_ZIPPED_AT_ONCE)) {
      if (Date.now() - readAt > PAGE_MS) break;
      const held = hand.length > 1 || (hand[0]?.size ?? 0) <= APP_FILES_ZIPPED_AT_ONCE_BYTES;
      const each = await Promise.all(
        hand.map((file) =>
          orLost(() =>
            // One too large to hold is asked for its last byte first: a zip can't take back a file it began.
            Array.fromAsync(steadily(deps, file, held ? 0 : file.size - 1)),
          ),
        ),
      );
      for (const [i, file] of hand.entries()) {
        const pieces = each[i];
        const name = nameFor(file.path.slice(above));
        if (pieces) {
          const its = { path: name, size: file.size, crc: file.crc, at: file.createdAt };
          await zip.stored(its, held ? inTurn(pieces) : steadily(deps, file));
        } else leftOut++;
        last = file.path;
      }
    }
  }
}
async function* inTurn(pieces: Uint8Array[]) {
  yield* pieces;
}
