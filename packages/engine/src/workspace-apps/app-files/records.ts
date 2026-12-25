/**
 * What the database says of an app's files (ADR 0415 §1, §2, §13): which one is at a path, what they take and how much was
 * written, each changed in the transaction that changes the other. The bytes are `bytes.ts`'s.
 */
import {
  APP_FILE_BYTES,
  APP_FILE_DATABASE_BYTES,
  APP_FILE_DELETED_MS,
  APP_FILE_OLD_BYTES_MS,
  APP_FILES,
  APP_FILES_LISTED,
  APP_FILES_WRITTEN_A_DAY_BYTES,
  APP_PICKED_OPEN,
  type BlobStore,
  type BlobStoreResolver,
} from "@agenteschat/adapters";
import {
  and,
  asc,
  type Database,
  type Executor,
  eq,
  gt,
  gte,
  lt,
  rowsOf,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { UPLOAD_PART_BYTES } from "@agenteschat/tokens/files";
import { ConflictError, TooManyError, ValidationError } from "../../errors";
import { formatBytes } from "../../format";
import { assertStorageRoom, lockStorageRoom } from "../../limits";
import type { AppDatabases, AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { keepReceipt, receiptOf } from "../executions/state";
import { holdCopy } from "../listeners/holds";
import { afterPrefix, markedPath, NoSuchFile, nameOf } from "./path";

const { workspaceAppStoredFiles: files, workspaceAppStoredHours: hours, workspaceAppStoredTotals: totals } = schema;

export interface AppFileDeps {
  db: Database;
  blobs: BlobStoreResolver;
  /** Has the pages that show the app's files read them again (ADR 0410 §4). */
  appDatabases?: Partial<Pick<AppDatabases, "changed">> | null;
  now?: () => Date;
}

export type StoredFile = typeof files.$inferSelect;
/** Where the bytes of one are. Never its path: a file that takes another's place has bytes of its own. */
export const keyOf = (prefix: string, app: Pick<AppRef, "id">, id: string) =>
  `${prefix}workspace-apps/${app.id}/files/${id}`;
/** A file as code has it (ADR 0415 §2). */
export interface AppFileValue {
  path: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
  sha256: string;
}
export const fileValue = (row: Omit<StoredFile, "state">): AppFileValue => ({
  path: row.path,
  name: nameOf(row.path),
  type: row.contentType,
  size: row.size,
  ...(row.width && row.height ? { width: row.width, height: row.height } : {}),
  sha256: row.sha256,
});

/** The file a reference is of, as long as it is the one at its path. */
export async function fileNow(db: Executor, app: AppRef, id: string): Promise<StoredFile | null> {
  const [row] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, id), eq(files.appId, app.id), isLive));
  return row ?? null;
}

/** Keeps how long a sound is, once its bytes were read for it. Its row is of those bytes alone, so it never changes. */
export async function keepLength(db: Executor, id: string, ms: number | null): Promise<void> {
  await db
    .update(files)
    .set({ durationMs: ms ?? 0 })
    .where(eq(files.id, id));
}

/** What a page's Watch over an app's files reads: no table has a name like it. */
export const FILES_WATCH = "files kept";
export const changed = ({ appDatabases }: AppFileDeps, app: AppRef) => appDatabases?.changed?.(app, [FILES_WATCH]);

/** Written into the query: PostgreSQL uses an index that holds only these where it sees the word. */
export const isLive = sql`${files.state} = 'live'`;
const isWriting = sql`${files.state} = 'writing'`;
export const nowOf = ({ now }: Pick<AppFileDeps, "now">) => now?.() ?? new Date();

/** Small where the store is PostgreSQL, which takes a part as a text of its own. */
export const DATABASE_PART_BYTES = 1024 * 1024;

/** `cause`, here and below: the same for a person who sends the file, in words that are no code's. */
export const oneFileIsAtMost = (most: number) =>
  Object.assign(refusal("message_too_large", { what: `a file is at most ${formatBytes(most)} here` }), {
    cause: new ValidationError("This file is too large", "workspace_app.file_too_large", { limitBytes: most }),
  });
/** What one file may be in this store. */
export const mostIn = ({ kind }: Pick<BlobStore, "kind">) =>
  kind === "postgres" ? APP_FILE_DATABASE_BYTES : APP_FILE_BYTES;
/** A write that was given up meanwhile: by the call's end, or as one nobody was at any more. */
export const givenUp = () => refusal("unreachable", { reason: "server", retryable: true });

/** The app's row of totals, held until the transaction ends: whatever changes its files takes it first. */
export async function lockTotals(tx: Transaction, app: AppRef) {
  await tx.insert(totals).values({ appId: app.id, orgId: app.orgId }).onConflictDoNothing();
  const [row] = await tx.select().from(totals).where(eq(totals.appId, app.id)).for("update");
  if (!row) throw new Error("an app's totals went away");
  await holdCopy(tx, app);
  return row;
}

/** Bytes of one of an app's files that come, or go, by whose storage they are in. */
export const split = ({ storageConfigId }: Pick<StoredFile, "storageConfigId">, bytes: number) =>
  storageConfigId === null ? { platform: bytes, own: 0 } : { platform: 0, own: bytes };

/** `deleted`: ones that can be restored from now on, or no more. */
export async function count(
  tx: Transaction,
  app: AppRef,
  by: { files: number; platform: number; own: number; deleted?: number },
) {
  await tx
    .update(totals)
    .set({
      deletedFiles: sql`${totals.deletedFiles} + ${by.deleted ?? 0}`,
      files: sql`${totals.files} + ${by.files}`,
      platformBytes: sql`${totals.platformBytes} + ${by.platform}`,
      ownBytes: sql`${totals.ownBytes} + ${by.own}`,
    })
    .where(eq(totals.appId, app.id));
}

/** `platformBytes`: those of them that are the app's own files in this server's storage. */
async function countWritten(tx: Transaction, app: AppRef, bytes: number, platformBytes: number, now: Date) {
  if (bytes === 0) return;
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  await tx
    .insert(hours)
    .values({ appId: app.id, orgId: app.orgId, hour, bytes, platformBytes })
    .onConflictDoUpdate({
      target: [hours.appId, hours.hour],
      set: { bytes: sql`${hours.bytes} + ${bytes}`, platformBytes: sql`${hours.platformBytes} + ${platformBytes}` },
    });
}

const DAY_MS = 24 * 3_600_000;

/**
 * The room for a copy of the app's files that somebody else keeps, a post's (ADR 0415 §7): it counts among what the app
 * wrote today, and among the workspace's bytes only once, as whatever keeps it. The caller holds `lockStorageRoom`.
 */
export async function takeRoomForCopy(
  tx: Transaction,
  app: AppRef,
  storageConfigId: string | null,
  bytes: number,
  now: Date,
): Promise<void> {
  await assertRoom(tx, app, storageConfigId, bytes, now);
  await countWritten(tx, app, bytes, 0, now);
}

/** Refuses `incoming` more bytes where the app wrote too much today, or the workspace has no room (ADR 0415 §13). */
async function assertRoom(tx: Transaction, app: AppRef, storageConfigId: string | null, incoming: number, now: Date) {
  const today = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
  const [[written], [coming]] = await Promise.all([
    tx
      .select({ bytes: sql<string>`coalesce(sum(${hours.bytes}), 0)` })
      .from(hours)
      .where(and(eq(hours.appId, app.id), gte(hours.hour, today))),
    tx
      .select({ bytes: sql<string>`coalesce(sum(${files.size}), 0)` })
      .from(files)
      .where(and(eq(files.orgId, app.orgId), eq(files.appId, app.id), isWriting)),
  ]);
  if (Number(written?.bytes) + Number(coming?.bytes) + incoming > APP_FILES_WRITTEN_A_DAY_BYTES)
    throw refusal("rate_limited", {
      retryable: true,
      what: "files_a_day",
      seconds: Math.ceil((today.getTime() + DAY_MS - now.getTime()) / 1000),
    });
  if (storageConfigId !== null) return;
  try {
    await assertStorageRoom(tx, app.orgId, incoming, { recent: true });
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    const refused =
      error.code === "storage.full"
        ? refusal("store_full", { what: "workspace" })
        : refusal("limit_reached", { what: "uploads_a_day" });
    throw Object.assign(refused, { cause: error });
  }
}

/** A file on its way, as the process that takes it has it. */
export interface Reserved {
  row: StoredFile;
  /** The most it may come to. */
  most: number;
  /** Its size was said before: the room for all of it is kept. */
  isSized: boolean;
}

/**
 * Keeps the room for a file before any byte of it is taken. `size`: null where nobody can say. `most`: what it may be
 * where the store takes files that large. `pickedBy`: the person who sends it, and no code. `visit`: whose computer does.
 */
export async function reserve(
  deps: AppFileDeps,
  app: AppRef,
  {
    path,
    size,
    type,
    most,
    pickedBy,
    visit,
  }: { path: string; size: number | null; type: string; most: number; pickedBy?: string; visit?: string },
): Promise<Reserved> {
  const { store, prefix, storageConfigId } = await deps.blobs.forOrg(app.orgId);
  const inDatabase = store.kind === "postgres";
  // A zip of the app's files may be larger than one of them.
  const its = store.kind === "postgres" ? Math.min(most, APP_FILE_DATABASE_BYTES) : most;
  if ((size ?? 0) > its) throw oneFileIsAtMost(its);
  const now = nowOf(deps);
  const id = Bun.randomUUIDv7();
  const row = await deps.db.transaction(async (tx) => {
    // One at a time per workspace, so that no two take the last of its room.
    await lockStorageRoom(tx, app.orgId);
    const { files: many } = await lockTotals(tx, app);
    if (many >= APP_FILES && (pickedBy || !(await fileAt(tx, app, path)))) throw refusal("store_full", { what: "app" });
    if (pickedBy) {
      const theirs = and(eq(files.appId, app.id), eq(files.pickedByUserId, pickedBy), isWriting);
      if ((await tx.$count(files, theirs)) >= APP_PICKED_OPEN)
        throw new TooManyError("Too many uploads at once", "upload.too_many");
    }
    await assertRoom(tx, app, storageConfigId, size ?? 1, now);
    const [made] = await tx
      .insert(files)
      .values({
        ...{ id, orgId: app.orgId, appId: app.id, path, state: "writing" as const, size: size ?? 0, contentType: type },
        ...{ sha256: "", crc: 0, storageConfigId, blobKey: keyOf(prefix, app, id) },
        ...{ partSize: inDatabase ? DATABASE_PART_BYTES : UPLOAD_PART_BYTES, createdAt: now, beatAt: now },
        pickedByUserId: pickedBy ?? null,
        visitId: visit ?? null,
      })
      .returning();
    if (!made) throw new Error("a file's insert returned nothing");
    return made;
  });
  return { row, most: its, isSized: size !== null };
}

/** More of it came. Where nobody said its size, the room for that is taken now. */
export async function grow(deps: AppFileDeps, app: AppRef, { row, isSized }: Reserved, bytes: number): Promise<void> {
  const now = nowOf(deps);
  const beat = (tx: Executor) =>
    tx
      .update(files)
      .set({ beatAt: now, ...(isSized ? {} : { size: sql`${files.size} + ${bytes}` }) })
      .where(and(eq(files.id, row.id), isWriting))
      .returning({ id: files.id });
  const [still] = isSized
    ? await beat(deps.db)
    : await deps.db.transaction(async (tx) => {
        await lockStorageRoom(tx, app.orgId);
        await assertRoom(tx, app, row.storageConfigId, bytes, now);
        return beat(tx);
      });
  if (!still) throw givenUp();
}

export const inParts = (deps: AppFileDeps, { row }: Reserved, storeUploadId: string) =>
  deps.db.update(files).set({ storeUploadId }).where(eq(files.id, row.id));

/** What a Step did already, for the same thing asked again. Null: it is still to be done. */
export async function doneBefore(deps: AppFileDeps, once: StepWrite | undefined): Promise<string | null> {
  return once ? deps.db.transaction((tx) => receiptOf(tx, once)) : null;
}

/** Gone for good, but for its bytes: they stay for a while, for who had begun to read them. */
const replaced = (now: Date) => ({
  state: "dropped" as const,
  dropAfter: new Date(now.getTime() + APP_FILE_OLD_BYTES_MS),
});
/** Kept, so that whoever looks after the app may restore it (ADR 0415 §10). */
const deleted = (now: Date) => ({
  state: "deleted" as const,
  deletedAt: now,
  dropAfter: new Date(now.getTime() + APP_FILE_DELETED_MS),
});

/** Takes the file at a path out of sight. */
async function dropAt(tx: Transaction, app: AppRef, path: string, as: ReturnType<typeof replaced | typeof deleted>) {
  const [old] = await tx
    .update(files)
    .set({ ...as, words: null })
    .where(and(eq(files.appId, app.id), eq(files.path, path), isLive))
    .returning({ size: files.size, storageConfigId: files.storageConfigId });
  if (!old) return false;
  await count(tx, app, { files: -1, ...split(old, -old.size), deleted: as.state === "deleted" ? 1 : 0 });
  return true;
}

/** Under which of these numbers a name is still free: more than that many of one name are told apart by letters. */
const NAMES_TRIED = 100;
/** Paths looked at in one question. */
const PATHS_ASKED = 10_000;
/**
 * A path for each of these that no file is at, by its id: its own, or, where a file is there already, the same with a number
 * to its name, so what is there stays. Of two that want the same one the first gets it.
 */
export async function freePaths(
  tx: Transaction,
  app: AppRef,
  wanted: readonly { id: string; path: string }[],
): Promise<Map<string, string>> {
  const given = new Map<string, string>();
  const taken = new Set<string>();
  let left = wanted.map((one) => ({ ...one, tried: 0 }));
  while (left.length > 0) {
    const wide = Math.max(1, Math.floor(PATHS_ASKED / left.length));
    const tries = left.map(({ path, tried }) =>
      Array.from({ length: Math.min(wide, NAMES_TRIED - tried) }, (_, i) =>
        tried + i === 0 ? path : markedPath(path, tried + i + 1),
      ),
    );
    const there = new Set(
      (
        await tx
          .select({ path: files.path })
          .from(files)
          .where(
            isOneOf(
              app,
              tries.flat().filter((path) => path !== null),
            ),
          )
      ).map(({ path }) => path),
    );
    left = left.flatMap((one, i) => {
      const its = tries[i] ?? [];
      const free = its.find((path) => path !== null && !there.has(path) && !taken.has(path));
      const tried = one.tried + its.length;
      if (!free && tried < NAMES_TRIED) return [{ ...one, tried }];
      const path = free ?? markedPath(one.path, one.id.slice(-12)) ?? one.id;
      taken.add(path);
      given.set(one.id, path);
      return [];
    });
  }
  return given;
}

/** Everything of a file that is known once all of it came. */
export type Written = Pick<StoredFile, "size" | "sha256" | "crc" | "contentType" | "width" | "height">;

/**
 * Puts a file that is kept whole at its path, in the place of the one there: the one moment in which anybody finds it. A
 * Step that already did so gets what it did then, and this one goes. `isFresh`: it takes no file's place, but a free name.
 */
export async function putInPlace(
  deps: AppFileDeps,
  app: AppRef,
  { row }: Reserved,
  written: Written,
  { once, isFresh }: { once?: StepWrite; isFresh?: boolean } = {},
): Promise<AppFileValue | { before: string }> {
  const now = nowOf(deps);
  const kept = await deps.db.transaction(async (tx) => {
    const { files: many } = await lockTotals(tx, app);
    const before = once ? await receiptOf(tx, once) : null;
    if (before !== null) return { before };
    const path = (isFresh && (await freePaths(tx, app, [row])).get(row.id)) || row.path;
    const isAnother = await dropAt(tx, app, path, replaced(now));
    if (!isAnother && many >= APP_FILES) throw refusal("store_full", { what: "app" });
    const [live] = await tx
      .update(files)
      .set({ ...written, path, state: "live", createdAt: now, visitId: null })
      .where(and(eq(files.id, row.id), isWriting))
      .returning();
    if (!live) throw givenUp();
    await count(tx, app, { files: 1, ...split(row, written.size) });
    await countWritten(tx, app, written.size, split(row, written.size).platform, now);
    const value = fileValue(live);
    if (once) await keepReceipt(tx, app.orgId, once, JSON.stringify(value));
    return value;
  });
  if (!("before" in kept)) changed(deps, app);
  return kept;
}

/** Gives up a file on its way: the room goes back, and its bytes may go. `came`: how many of them did. */
export async function giveUp(
  deps: AppFileDeps,
  app: AppRef,
  { row }: Reserved,
  came: number,
): Promise<StoredFile | null> {
  const now = nowOf(deps);
  return deps.db.transaction(async (tx) => {
    const [dropped] = await tx
      .update(files)
      .set({ state: "dropped", dropAfter: now })
      .where(and(eq(files.id, row.id), isWriting))
      .returning();
    // An app that is gone has no days to count.
    if (dropped?.appId) await countWritten(tx, app, came, split(row, came).platform, now);
    return dropped ?? null;
  });
}

export async function fileAt(db: Executor, app: AppRef, path: string): Promise<StoredFile | null> {
  const [row] = await db
    .select()
    .from(files)
    .where(and(eq(files.appId, app.id), eq(files.path, path), isLive));
  return row ?? null;
}
export async function fileOrNone(db: Executor, app: AppRef, path: string): Promise<StoredFile> {
  const row = await fileAt(db, app, path);
  if (!row) throw new NoSuchFile(path);
  return row;
}

/** Every file whose path begins with `prefix`. */
export const under = (app: AppRef, prefix: string) => {
  const after = afterPrefix(prefix);
  return and(
    eq(files.appId, app.id),
    isLive,
    gte(files.path, prefix),
    after === null ? undefined : lt(files.path, after),
  );
};

/** By path. `after`: the last one of the page before. */
export async function listFiles(
  db: Executor,
  app: AppRef,
  { prefix, after, limit = APP_FILES_LISTED }: { prefix: string; after?: string; limit?: number },
): Promise<{ files: AppFileValue[]; cursor: string | null }> {
  const most = Math.min(limit, APP_FILES_LISTED);
  const rows = await db
    .select()
    .from(files)
    .where(and(under(app, prefix), after === undefined ? undefined : gt(files.path, after)))
    .orderBy(asc(files.path))
    .limit(most + 1);
  const page = rows.slice(0, most);
  return { files: page.map(fileValue), cursor: rows.length > most ? (page.at(-1)?.path ?? null) : null };
}

/** One change to which files there are, done once in a Step. */
async function change(
  deps: AppFileDeps,
  app: AppRef,
  once: StepWrite | undefined,
  make: (tx: Transaction, now: Date) => Promise<boolean>,
): Promise<void> {
  const now = nowOf(deps);
  const isChanged = await deps.db.transaction(async (tx) => {
    await lockTotals(tx, app);
    if (once && (await receiptOf(tx, once)) !== null) return false;
    const isChanged = await make(tx, now);
    if (once) await keepReceipt(tx, app.orgId, once, "null");
    return isChanged;
  });
  if (isChanged) changed(deps, app);
}

export const deleteFile = (deps: AppFileDeps, app: AppRef, path: string, once?: StepWrite) =>
  change(deps, app, once, (tx, now) => dropAt(tx, app, path, deleted(now)));

/** As a write does, it takes the place of a file that is at `to`. */
export const moveFile = (
  deps: AppFileDeps,
  app: AppRef,
  { from, to }: { from: string; to: string },
  once?: StepWrite,
) =>
  change(deps, app, once, async (tx, now) => {
    const moved = await fileOrNone(tx, app, from);
    if (from === to) return false;
    await dropAt(tx, app, to, replaced(now));
    await tx.update(files).set({ path: to }).where(eq(files.id, moved.id));
    return true;
  });

/** Files taken out of sight in one transaction. */
const DROPPED_AT_ONCE = 10_000;

/** Those that were there as it began: what is written meanwhile stays. */
export async function deleteUnder(deps: AppFileDeps, app: AppRef, prefix: string, once?: StepWrite): Promise<void> {
  const began = nowOf(deps);
  for (let left = true; left; )
    await deps.db.transaction(async (tx) => {
      await lockTotals(tx, app);
      if (once && (await receiptOf(tx, once)) !== null) {
        left = false;
        return;
      }
      const { deletedAt, dropAfter } = deleted(began);
      const [sum] = rowsOf<{ files: number; platform: string; own: string }>(
        await tx.execute(sql`
          with gone as (
            update ${files} set state = 'deleted', deleted_at = ${deletedAt.toISOString()}::timestamptz,
              drop_after = ${dropAfter.toISOString()}::timestamptz, words = null
            where id in (select ${files.id} from ${files}
              where ${under(app, prefix)} and ${files.createdAt} <= ${began.toISOString()}::timestamptz
              limit ${DROPPED_AT_ONCE})
            returning size, storage_config_id)
          select count(*)::int as files,
            coalesce(sum(size) filter (where storage_config_id is null), 0)::text as platform,
            coalesce(sum(size) filter (where storage_config_id is not null), 0)::text as own from gone`),
      );
      const many = sum?.files ?? 0;
      const [platform, own] = [-Number(sum?.platform), -Number(sum?.own)];
      if (many > 0) await count(tx, app, { files: -many, platform, own, deleted: many });
      left = many === DROPPED_AT_ONCE;
      if (!left && once) await keepReceipt(tx, app.orgId, once, "null");
    });
  changed(deps, app);
}

const isOneOf = (app: AppRef, paths: readonly string[]) =>
  and(
    eq(files.appId, app.id),
    isLive,
    sql`${files.path} in (select jsonb_array_elements_text(${JSON.stringify(paths)}::jsonb))`,
  );
/** Of these paths, the ones with a file, in no order. */
export const filesThere = (db: Executor, app: AppRef, paths: readonly string[]): Promise<StoredFile[]> =>
  db.select().from(files).where(isOneOf(app, paths));

/** The files a pack is made of, in the order asked for. */
export async function filesAt(db: Executor, app: AppRef, paths: readonly string[]): Promise<StoredFile[]> {
  const byPath = new Map((await filesThere(db, app, paths)).map((row) => [row.path, row]));
  return paths.map((path) => {
    const row = byPath.get(path);
    if (!row) throw new NoSuchFile(path);
    return row;
  });
}

/** How many files an app keeps, and what they take wherever they are. */
export async function filesKept(db: Executor, app: AppRef): Promise<{ count: number; bytes: number }> {
  const [row] = await db
    .select()
    .from(totals)
    .where(and(eq(totals.appId, app.id), eq(totals.orgId, app.orgId)));
  return { count: row?.files ?? 0, bytes: (row?.platformBytes ?? 0) + (row?.ownBytes ?? 0) };
}
