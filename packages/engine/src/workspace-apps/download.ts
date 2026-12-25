/**
 * A person takes an app's data out, in a zip that a job writes: every table of its database, one JSON-lines file each (ADR
 * 0404 §12), or its files, all of them or one folder's (ADR 0415 §11). For the app's owner and for whoever manages the
 * workspace's apps, also while the workspace is on hold or waits to be deleted (ADR 0414), and never for a suspended one.
 */
import type { BlobStore, BlobStoreResolver, PartedUpload } from "@agenteschat/adapters";
import {
  APP_DOWNLOAD_KEPT_MS,
  APP_DOWNLOAD_WRITING_MS,
  APP_FILE_PATH_BYTES,
  APP_FILES_DOWNLOAD_WRITING_MS,
} from "@agenteschat/adapters/app-guards";
import { and, type Database, eq, isNull, rowsOf, schema, sql, type Transaction } from "@agenteschat/db";
import { UPLOAD_PART_BYTES, uploadPartBytes } from "@agenteschat/tokens/files";
import type { StoredDownload } from "../artifacts";
import { recordAudit } from "../audit";
import { NotFoundError, ValidationError } from "../errors";
import { can, getMembership, type Membership, requireActiveMembership } from "../organizations";
import { enqueue, PermanentJobError } from "../outbox";
import { readRefusal } from "../standing";
import { zipStream } from "../zip";
import { filesUnder, hasFilesUnder, zipFiles } from "./app-files/archive";
import { noSuchApp } from "./builds";
import { readingApp } from "./database/read";
import { namesOf, quoted, schemaNameOf } from "./database/shape";
import { isThereSql } from "./seen";
import { keepLooking } from "./while-allowed";

const { workspaceAppDatabases, workspaceAppDownloads, workspaceApps, workspaceAppStoredTotals } = schema;

export const APP_DOWNLOAD_JOB = "workspace_app.download";
export const APP_DOWNLOAD_DROP_JOB = "workspace_app.download_drop";

/** Rows leave the database in pieces of this size, so that no row is ever whole in memory, however wide. */
const PIECE_BYTES = 64 * 1024;
const PIECES_AT_ONCE = 500;
/** How long the read may stand still while a part goes to the storage. */
const IDLE = "10min";

type What = schema.WorkspaceAppDownloadWhat;

export interface AppDownload {
  id: string;
  state: "making" | "ready" | "failed";
  /** Of files, the one folder asked for. Null: all there is. */
  folder: string | null;
  /** Files the storage had lost, which aren't in it. */
  leftOut: number;
  /** Bytes of the zip, once ready. */
  size: number | null;
  createdAt: Date;
  expiresAt: Date;
}

/** An app whose data a person may take out. */
export interface AppData {
  id: string;
  name: string;
  handle: string;
  ownerUserId: string | null;
  /** Null: it has none. `bytes`: what they take, as last read. `download`: the last this person asked for, until it goes. */
  tables: { bytes: number; download: AppDownload | null } | null;
  files: { count: number; bytes: number; download: AppDownload | null } | null;
}

type Row = typeof workspaceAppDownloads.$inferSelect;
export interface AppDownloadDeps {
  db: Database;
  blobs: BlobStoreResolver;
}

const viewOf = (row: Row): AppDownload => ({
  id: row.id,
  state: row.readyAt ? "ready" : row.failedAt || new Date() > writtenBy(row) ? "failed" : "making",
  folder: row.folder,
  leftOut: row.leftOut,
  size: row.size,
  createdAt: row.createdAt,
  expiresAt: expiryOf(row),
});
const expiryOf = (row: Row) => new Date(row.createdAt.getTime() + APP_DOWNLOAD_KEPT_MS);

const writtenBy = (row: Row) =>
  new Date(row.createdAt.getTime() + (row.what === "files" ? APP_FILES_DOWNLOAD_WRITING_MS : APP_DOWNLOAD_WRITING_MS));

const reachesAll = (membership: Membership) => can(membership, "manage_apps");

/** The apps that have tables or files and whose data the person may take out, by name. */
export async function appsWithData(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
): Promise<AppData[]> {
  const membership = await requireActiveMembership(db, userId, orgId);
  const [apps, downloads] = await Promise.all([
    db
      .select({ app: workspaceApps, bytes: workspaceAppDatabases.bytes, kept: workspaceAppStoredTotals })
      .from(workspaceApps)
      .leftJoin(
        workspaceAppDatabases,
        and(
          eq(workspaceAppDatabases.appId, workspaceApps.id),
          sql`exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where c.relkind = 'r' and n.nspname = ${schemaNameOf(sql`${workspaceAppDatabases.id}`)})`,
        ),
      )
      .leftJoin(workspaceAppStoredTotals, eq(workspaceAppStoredTotals.appId, workspaceApps.id))
      .where(
        and(
          eq(workspaceApps.orgId, orgId),
          reachesAll(membership) ? undefined : eq(workspaceApps.ownerUserId, userId),
          isThereSql,
        ),
      )
      .orderBy(workspaceApps.name, workspaceApps.handle),
    db
      .select()
      .from(workspaceAppDownloads)
      .where(and(eq(workspaceAppDownloads.orgId, orgId), eq(workspaceAppDownloads.userId, userId))),
  ]);
  const now = new Date();
  const downloadOf = (appId: string, what: What) => {
    const row = downloads.find((one) => one.appId === appId && one.what === what && expiryOf(one) > now);
    return row ? viewOf(row) : null;
  };
  return apps.flatMap(({ app: { id, name, handle, ownerUserId }, bytes, kept }): AppData[] => {
    const ofFiles = downloadOf(id, "files");
    const tables = bytes === null ? null : { bytes, download: downloadOf(id, "tables") };
    // A zip of files that were all deleted since is there to be fetched still.
    const files =
      kept?.files || ofFiles
        ? { count: kept?.files ?? 0, bytes: (kept?.platformBytes ?? 0) + (kept?.ownBytes ?? 0), download: ofFiles }
        : null;
    return tables || files ? [{ id, name, handle, ownerUserId, tables, files }] : [];
  });
}

/** One person's zip of one app: of its tables, or of its files. */
export interface AskedDownload {
  orgId: string;
  userId: string;
  appId: string;
  what?: What;
}
/**
 * Asks for the zip of all of an app's tables, or of its files. `folder`: only that one's, which ends in a slash. While one
 * is being written, that one, whatever its folder; else a new one in the last one's place.
 */
export async function askAppDownload(
  { db, blobs }: AppDownloadDeps,
  { orgId, userId, appId, what = "tables", folder = null }: AskedDownload & { folder?: string | null },
): Promise<AppDownload> {
  const app = (await appsWithData(db, { orgId, userId })).find(({ id }) => id === appId);
  if (!app?.[what]) throw noSuchApp();
  if (what === "files") {
    if (folder !== null && !folder.endsWith("/")) throw new ValidationError("A folder ends in a slash");
    if (!(await hasFilesUnder(db, { id: appId, orgId }, folder)))
      throw new NotFoundError("There is no file here any more", "workspace_app.file_gone");
  }
  const { prefix, storageConfigId } = await blobs.forOrg(orgId);
  return db.transaction(async (tx) => {
    const [there] = await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), isThereSql))
      .for("update");
    if (!there) throw noSuchApp();
    const mine = and(
      eq(workspaceAppDownloads.appId, appId),
      eq(workspaceAppDownloads.userId, userId),
      eq(workspaceAppDownloads.what, what),
    );
    const [last] = await tx.select().from(workspaceAppDownloads).where(mine);
    if (last && viewOf(last).state === "making") return viewOf(last);
    if (last) {
      await tx.delete(workspaceAppDownloads).where(eq(workspaceAppDownloads.id, last.id));
      await enqueue(tx, dropOf(last));
    }
    const id = Bun.randomUUIDv7();
    const blobKey = `${prefix}workspace-apps/${appId}/downloads/${id}.zip`;
    const [row] = await tx
      .insert(workspaceAppDownloads)
      .values({ id, orgId, appId, userId, what, folder, storageConfigId, blobKey })
      .returning();
    const made = row as Row;
    await enqueue(tx, { orgId, kind: APP_DOWNLOAD_JOB, payload: { downloadId: id }, maxAttempts: 4 });
    await enqueue(tx, { ...dropOf(made), runAt: expiryOf(made) });
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: what === "files" ? "workspace_app.files_downloaded" : "workspace_app.data_downloaded",
      target: { type: "workspace_app", id: appId },
      // Never the folder's name, which is the app's own data.
      details: { app: app.name, handle: app.handle, ...(folder === null ? {} : { oneFolder: true }) },
    });
    return viewOf(made);
  });
}

/** The zip's file goes whether or not its row is still there: the row goes with its app, and with its person. */
const dropOf = ({ id, orgId, storageConfigId, blobKey }: Row) => ({
  orgId,
  kind: APP_DOWNLOAD_DROP_JOB,
  payload: { downloadId: id, storageConfigId, blobKey },
});

/** Job `workspace_app.download_drop`: a download past its day, or one another took the place of. */
export async function dropAppDownload(
  { db, blobs }: AppDownloadDeps,
  {
    orgId,
    downloadId,
    storageConfigId,
    blobKey,
  }: Record<"orgId" | "downloadId" | "blobKey", string> & {
    storageConfigId: string | null;
  },
) {
  await db
    .delete(workspaceAppDownloads)
    .where(and(eq(workspaceAppDownloads.id, downloadId), eq(workspaceAppDownloads.orgId, orgId)));
  await (await blobs.forConfig(orgId, storageConfigId)).delete(blobKey);
}

/** The person's own zip, ready to be sent, and the name to save it by. */
export async function appDownloadFile(
  { db, blobs }: AppDownloadDeps,
  { orgId, userId, appId, what = "tables" }: AskedDownload,
): Promise<StoredDownload> {
  const download = (await appsWithData(db, { orgId, userId })).find(({ id }) => id === appId)?.[what]?.download;
  const [row] =
    download?.state === "ready"
      ? await db.select().from(workspaceAppDownloads).where(eq(workspaceAppDownloads.id, download.id))
      : [];
  if (!row) throw new NotFoundError("There is no download of this app's data", "workspace_app.no_download");
  const [app] = await db
    .select({ handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, appId));
  return {
    store: await blobs.forConfig(orgId, row.storageConfigId),
    key: row.blobKey,
    size: row.size ?? 0,
    // It never changes once written, so its own id tells it from any other.
    sha256: row.id,
    filename: `${app?.handle ?? "app"}${what === "files" ? "-files" : ""}-${row.createdAt.toISOString().slice(0, 10)}.zip`,
    contentType: "application/zip",
  };
}

/** Job `workspace_app.download`: writes the zip, never whole in memory nor on the disk. */
export async function writeAppDownload(
  { db, blobs }: AppDownloadDeps,
  downloadId: string,
  { finalAttempt }: { finalAttempt: boolean },
): Promise<void> {
  const [row] = await db.select().from(workspaceAppDownloads).where(eq(workspaceAppDownloads.id, downloadId));
  if (!row || row.readyAt || row.failedAt) return;
  const fail = () =>
    db.update(workspaceAppDownloads).set({ failedAt: new Date() }).where(eq(workspaceAppDownloads.id, row.id));
  const app = { id: row.appId, orgId: row.orgId };
  // Asked again as it is written: they may have left since, or the workspace been suspended.
  const databaseId = await mayStillRead(db, row);
  if (databaseId === null) return void (await fail());

  const store = await blobs.forConfig(row.orgId, row.storageConfigId);
  if (row.storeUploadId)
    await store.parts.abort({ key: row.blobKey, id: row.storeUploadId, partSize: UPLOAD_PART_BYTES }).catch(() => {});
  const partSize = row.what === "files" ? await partSizeFor(db, app, row.folder) : UPLOAD_PART_BYTES;
  const id = await store.parts.start(row.blobKey, { contentType: "application/zip" });
  const upload = { key: row.blobKey, id, partSize };
  try {
    await db.update(workspaceAppDownloads).set({ storeUploadId: id }).where(eq(workspaceAppDownloads.id, row.id));
    let leftOut = 0;
    const size = await zipInParts(store, upload, async (zip) => {
      const refused = async () =>
        (await mayStillRead(db, row)) === null ? new PermanentJobError("nobody may read this any more") : null;
      if (row.what === "tables") return writeTables(db, namesOf(databaseId).schema, zip, refused);
      const mayGoOn = async () => {
        if (new Date() > writtenBy(row)) throw new PermanentJobError("an app's files took too long to zip");
        const why = await refused();
        if (why) throw why;
      };
      leftOut = await zipFiles({ db, blobs }, app, zip, { folder: row.folder, mayGoOn });
    });
    const [kept] = await db
      .update(workspaceAppDownloads)
      .set({ readyAt: new Date(), size, leftOut, storeUploadId: null })
      .where(and(eq(workspaceAppDownloads.id, row.id), isNull(workspaceAppDownloads.failedAt)))
      .returning({ id: workspaceAppDownloads.id });
    // Its app went meanwhile, or its person.
    if (!kept) await store.delete(row.blobKey);
  } catch (error) {
    await store.parts.abort(upload).catch(() => {});
    if (finalAttempt || error instanceof PermanentJobError) await fail();
    throw error;
  }
}

/**
 * Whether who asked for it may read this of the app now: null where they may not, or the app or the request is gone. Else
 * the id of the app's database, empty where only its files are read.
 */
async function mayStillRead(db: Database, row: Row): Promise<string | null> {
  const membership = await getMembership(db, row.userId, row.orgId);
  const [app] = await db
    .select({
      ownerUserId: workspaceApps.ownerUserId,
      databaseId: workspaceAppDatabases.id,
      broken: workspaceAppDatabases.broken,
    })
    .from(workspaceAppDownloads)
    .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppDownloads.appId))
    .leftJoin(workspaceAppDatabases, eq(workspaceAppDatabases.appId, workspaceApps.id))
    .where(and(eq(workspaceAppDownloads.id, row.id), eq(workspaceApps.orgId, row.orgId), isThereSql));
  if (!app || !membership || readRefusal(membership.standing)) return null;
  if (!reachesAll(membership) && app.ownerUserId !== row.userId) return null;
  if (row.what === "files") return "";
  // Nobody reads the tables of an app the standing check found a fault with (ADR 0404 §5).
  return app.broken === null ? app.databaseId : null;
}

/** For all of the files and what the zip says of each, with room for what the app writes meanwhile: a bucket takes 10,000 parts. */
async function partSizeFor(db: Database, app: { id: string; orgId: string }, folder: string | null): Promise<number> {
  const { count, bytes } = await filesUnder(db, app, folder);
  return uploadPartBytes(1.25 * (bytes + count * (2 * APP_FILE_PATH_BYTES + 128)));
}

/** A zip that goes to the store as `fill` fills it. Answers its size. */
async function zipInParts(
  store: BlobStore,
  upload: PartedUpload,
  fill: (zip: ReturnType<typeof zipStream>) => Promise<void>,
): Promise<number> {
  const parts = partsOf(store, upload);
  const zip = zipStream(parts.write);
  await fill(zip);
  const size = await zip.end();
  await parts.end();
  return size;
}

/**
 * All the tables as they stood at one moment. `refused` is asked meanwhile, beside the read, which sees the server as it was
 * when it began and holds the tables: the deletion of the app waits for it to end.
 */
async function writeTables(
  db: Database,
  name: string,
  zip: ReturnType<typeof zipStream>,
  refused: () => Promise<Error | null>,
): Promise<void> {
  const settings = { statement_timeout: "0", idle_in_transaction_session_timeout: IDLE, timezone: "UTC" };
  let stops: Error | null = null;
  const end = keepLooking(async () => {
    stops ??= await refused();
  });
  const mayGoOn = () => {
    if (stops) throw stops;
  };
  try {
    await readingApp(db, name, settings, async (tx, tables) => {
      const taken = new Set<string>();
      for (const table of tables)
        await zip.file(fileNameOf(table, taken), linesOf(tx, `${quoted(name)}.${quoted(table)}`, mayGoOn));
    });
  } finally {
    end();
  }
}

/** A table's rows, each a line of JSON, in pieces: `r.*` is the row whatever its columns are called. */
async function* linesOf(tx: Transaction, table: string, mayGoOn: () => void): AsyncGenerator<Uint8Array> {
  await tx.execute(
    // `offset 0`: the row is made into text once, not again for each of its pieces.
    sql.raw(`declare app_rows no scroll cursor for
      select substr(line, at, ${PIECE_BYTES}) as piece
      from (select convert_to(row_to_json(r.*)::text || chr(10), 'UTF8') as line from ${table} r offset 0) lines,
        generate_series(1, octet_length(line), ${PIECE_BYTES}) at`),
  );
  for (;;) {
    mayGoOn();
    const pieces = rowsOf<{ piece: Uint8Array }>(
      await tx.execute(sql.raw(`fetch forward ${PIECES_AT_ONCE} from app_rows`)),
    );
    if (pieces.length > 0) yield Buffer.concat(pieces.map(({ piece }) => piece));
    if (pieces.length < PIECES_AT_ONCE) break;
  }
  await tx.execute(sql`close app_rows`);
}

/** A table's name as a file every system takes, and never one of two that differ in case alone. */
function fileNameOf(table: string, taken: Set<string>): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: what no file name may hold.
  const plain = table.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "_").replace(/^\.+/, "_");
  let name = plain;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${plain}_${n}`;
  taken.add(name.toLowerCase());
  return `${name}.jsonl`;
}

/** Bytes as they come, to the store in parts of one size. */
function partsOf(store: BlobStore, upload: PartedUpload) {
  const part = new Uint8Array(upload.partSize);
  let held = 0;
  let number = 0;
  const send = async () => {
    await store.parts.put(upload, ++number, part.subarray(0, held));
    held = 0;
  };
  return {
    async write(bytes: Uint8Array) {
      for (let at = 0; at < bytes.length; ) {
        const taken = Math.min(bytes.length - at, part.length - held);
        part.set(bytes.subarray(at, at + taken), held);
        held += taken;
        at += taken;
        if (held === part.length) await send();
      }
    },
    async end() {
      if (held > 0) await send();
      await store.parts.complete(upload, await store.parts.list(upload));
    },
  };
}
