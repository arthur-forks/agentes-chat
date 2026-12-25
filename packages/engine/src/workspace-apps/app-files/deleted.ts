/**
 * The files an app deleted in the last days, for whoever looks after it (ADR 0415 §10): nothing of the product backs up a
 * folder or a bucket, so this is the one way back from a bad `deletePrefix`. The app's own code finds none of them.
 */
import { APP_FILES, APP_FILES_DELETED_LISTED, APP_FILES_RESTORED } from "@agenteschat/adapters";
import { and, desc, eq, gt, lt, lte, or, type SQL, schema, sql } from "@agenteschat/db";
import { ConflictError, NotFoundError, ValidationError } from "../../errors";
import { assertStorageRoom, lockStorageRoom } from "../../limits";
import { requireActiveMembership } from "../../organizations";
import { closedRefusal } from "../../standing";
import { auditManaged } from "../managing";
import { type Asking, managedApp } from "../requests";
import { type AppFileDeps, changed, count, freePaths, lockTotals, nowOf } from "./records";

const { workspaceAppStoredFiles: files } = schema;

export interface DeletedAppFile {
  id: string;
  path: string;
  type: string;
  size: number;
  deletedAt: Date;
  /** From then on it can't be restored. */
  until: Date;
}
export interface DeletedAppFiles {
  app: { id: string; handle: string; name: string };
  /** When this was read: a restore of all that was found takes nothing deleted since. */
  asOf: Date;
  /** How many there are in all, of what was looked for. */
  count: number;
  /** The last deleted first, and what was deleted at once by path. */
  files: DeletedAppFile[];
  /** Where the next page goes on. Null: this is the last one. */
  next: string | null;
}

/** Still there to restore. `find`: any part of its path, letter by letter, whatever its case. */
const found = (appId: string, now: Date, find = "") =>
  and(
    eq(files.appId, appId),
    sql`${files.state} = 'deleted'`,
    gt(files.dropAfter, now),
    find ? sql`strpos(lower(${files.path}), lower(${find})) > 0` : undefined,
  );

type Place = Pick<DeletedAppFile, "deletedAt" | "path" | "id">;
const cursorOf = ({ deletedAt, path, id }: Place) =>
  Buffer.from(JSON.stringify([deletedAt.getTime(), path, id])).toString("base64url");
function placeOf(cursor: string): Place {
  try {
    const [at, path, id] = JSON.parse(Buffer.from(cursor, "base64url").toString()) as unknown[];
    const deletedAt = new Date(Number(at));
    if (typeof path === "string" && /^[0-9a-f-]{36}$/.test(String(id)) && deletedAt.getTime() > 0)
      return { deletedAt, path, id: String(id) };
  } catch {
    // Falls through to the refusal.
  }
  throw new ValidationError("Invalid cursor");
}
const after = ({ deletedAt, path, id }: Place): SQL | undefined =>
  or(
    lt(files.deletedAt, deletedAt),
    and(eq(files.deletedAt, deletedAt), or(gt(files.path, path), and(eq(files.path, path), gt(files.id, id)))),
  );
const inOrder = [desc(files.deletedAt), files.path, files.id];

export async function deletedAppFiles(
  deps: Pick<AppFileDeps, "db" | "now">,
  asking: Asking,
  { find, after: cursor }: { find?: string; after?: string } = {},
): Promise<DeletedAppFiles> {
  const { db } = deps;
  const asOf = nowOf(deps);
  const { id, handle, name } = await managedApp(
    db,
    asking,
    await requireActiveMembership(db, asking.userId, asking.orgId),
  );
  const all = found(id, asOf, find);
  const [many, rows] = await Promise.all([
    db.$count(files, all),
    db
      .select()
      .from(files)
      .where(and(all, cursor ? after(placeOf(cursor)) : undefined))
      .orderBy(...inOrder)
      .limit(APP_FILES_DELETED_LISTED + 1),
  ]);
  const page = rows.slice(0, APP_FILES_DELETED_LISTED).map(
    (row): DeletedAppFile => ({
      ...{ id: row.id, path: row.path, type: row.contentType, size: row.size },
      ...{ deletedAt: row.deletedAt as Date, until: row.dropAfter as Date },
    }),
  );
  const last = rows.length > page.length ? page.at(-1) : undefined;
  return { app: { id, handle, name }, asOf, count: many, files: page, next: last ? cursorOf(last) : null };
}

export interface RestoredAppFiles {
  restored: number;
  /** Of those, the ones that got a number to their name: another file is at their path by now. */
  numbered: number;
  /** Where the file is now, when it is one alone. */
  path: string | null;
  /** Still to be restored of what was asked for: one restore takes at most `APP_FILES_RESTORED`. */
  left: number;
}

/**
 * Puts one deleted file back, or all that `find` finds of those deleted until `before`. Nothing is written over. It is open
 * on a hold and for an Archived app, for their days go on meanwhile, and shut while the workspace waits to be deleted.
 */
export async function restoreAppFiles(
  deps: AppFileDeps,
  asking: Asking,
  which: { id: string } | { find: string; before: Date },
): Promise<RestoredAppFiles> {
  const now = nowOf(deps);
  const { app, ...done } = await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, asking.userId, asking.orgId);
    const closed = closedRefusal(membership.standing);
    if (closed) throw closed;
    const app = await managedApp(tx, asking, membership);
    // In the order a write takes them.
    await lockStorageRoom(tx, app.orgId);
    const { files: many } = await lockTotals(tx, app);
    const asked =
      "id" in which
        ? and(found(app.id, now), eq(files.id, which.id))
        : and(found(app.id, now, which.find), lte(files.deletedAt, which.before));
    const rows = await tx
      .select({ id: files.id, path: files.path, size: files.size, storageConfigId: files.storageConfigId })
      .from(files)
      .where(asked)
      .orderBy(...inOrder)
      .limit(APP_FILES_RESTORED);
    if (rows.length === 0) throw new NotFoundError("This file isn't here any more", "workspace_app.file_gone");
    if (many + rows.length > APP_FILES)
      throw new ConflictError("This app keeps as many files as it can", "workspace_app.full");
    const bytes = (isOwn: boolean) =>
      rows.reduce((sum, row) => sum + ((row.storageConfigId !== null) === isOwn ? row.size : 0), 0);
    const [platform, own] = [bytes(false), bytes(true)];
    // They come back rather than arrive, so no day of uploads counts them.
    if (platform > 0) await assertStorageRoom(tx, app.orgId, platform, { daily: false, recent: true });
    const paths = await freePaths(tx, app, rows);
    const places = rows.map(({ id }) => ({ id, path: paths.get(id) }));
    await tx.execute(sql`
      update ${files} set state = 'live', path = one.path, deleted_at = null, drop_after = null
      from jsonb_to_recordset(${JSON.stringify(places)}::jsonb) as one(id uuid, path text) where ${files.id} = one.id`);
    await count(tx, app, { files: rows.length, platform, own, deleted: -rows.length });
    await auditManaged(tx, asking, app, "files_restored", { count: rows.length });
    return {
      app,
      restored: rows.length,
      numbered: rows.filter(({ id, path }) => paths.get(id) !== path).length,
      path: "id" in which ? (places[0]?.path ?? null) : null,
      left: "id" in which ? 0 : await tx.$count(files, asked),
    };
  });
  changed(deps, app);
  return done;
}
