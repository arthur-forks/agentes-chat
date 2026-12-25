/**
 * The files of an app's Versions in the storage, and what follows where it lost one: a database restored alone names files
 * that went since, or whose bucket this server can't open without the key it had (ADR 0404 §13).
 */
import { createHash } from "node:crypto";
import type { AppSandbox, BlobStoreResolver, RateLimiter } from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  schema,
  sql,
} from "@agenteschat/db";
import { mapInBatches } from "../batches";
import { SealedValueError } from "../crypto";
import { ConflictError, NotFoundError, TooManyError, UnavailableError } from "../errors";
import { BusyJobError, enqueue, enqueueBatch } from "../outbox";
import { ensureBuilt } from "./builds";
import type { AppRef } from "./database/records";
import { isAppSql } from "./seen";
import { notePauses } from "./standing";
import { versionOf } from "./versions";

const { workspaceAppExecutions, workspaceAppFiles, workspaceApps, workspaceAppVersionFiles, workspaceAppVersions } =
  schema;

/** A file of a Version, where the storage keeps it. */
export interface StoredAppFile {
  id: string;
  path: string;
  size: number;
  sha256: string;
  blobKey: string;
  storageConfigId: string | null;
}
type Place = Pick<StoredAppFile, "id" | "sha256" | "blobKey" | "storageConfigId">;

/** The storage has no such file, or another in its place. One that only doesn't answer throws its own error. */
export class AppFilesLostError extends ConflictError {
  constructor(readonly fileId: string) {
    super(
      "The server's storage no longer has this app's files as they were kept. They come back with a backup of the files, or with the key of the bucket they are in.",
      "workspace_app.files_lost",
    );
  }
}

const isIt = (data: Uint8Array, { sha256 }: Place) => createHash("sha256").update(data).digest("hex") === sha256;

/**
 * What the server kept, byte for byte: whoever may write to the storage writes no app's code. Throws `AppFilesLostError`,
 * which whatever runs the app writes down (`appVersionFiles`, `noteLostFile`) and a person who only looks at a file doesn't.
 */
export async function readAppFile(
  { blobs }: { blobs: BlobStoreResolver },
  orgId: string,
  file: Place,
): Promise<Uint8Array> {
  const store = await blobs.forConfig(orgId, file.storageConfigId).catch((error) => {
    // The bucket's key was sealed by another server secret, or nobody has it any more.
    if (error instanceof SealedValueError || error instanceof NotFoundError) throw new AppFilesLostError(file.id);
    throw error;
  });
  const found = await store.get(file.blobKey);
  if (!found || !isIt(found.body, file)) throw new AppFilesLostError(file.id);
  return found.body;
}

/** Looks at an app's files again: builds what is lost and can be built, and has the app Paused or going on. */
export const APP_FILES_JOB = "workspace_app.files";
const filesJob = ({ id, orgId }: AppRef) => ({ orgId, kind: APP_FILES_JOB, payload: { appId: id } });

/** Somebody met a lost file: the app is Paused if it runs on it, and what can be done about it begins. */
export async function noteLostFile(db: Executor, fileId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [lost] = await tx
      .update(workspaceAppFiles)
      .set({ lostAt: new Date() })
      .where(and(eq(workspaceAppFiles.id, fileId), isNull(workspaceAppFiles.lostAt)))
      .returning({ id: workspaceAppFiles.appId, orgId: workspaceAppFiles.orgId });
    if (!lost) return;
    await enqueue(tx, filesJob(lost));
    await notePauses(tx, eq(workspaceApps.id, lost.id));
  });
}

/** Has every live app's files looked at, once a restored database was put right. */
export async function checkFilesOfAll(db: Database): Promise<void> {
  const apps = await db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(isNotNull(workspaceApps.liveVersionId), isAppSql, isNull(workspaceApps.archivedAt)));
  await enqueueBatch(
    db,
    apps.map((app) => filesJob(app)),
  );
}

/** Every hour: whether the files that are lost are back, or can be built by now. Answers how many apps it looks at. */
export async function sweepLostAppFiles(db: Database): Promise<number> {
  const apps = await db
    .selectDistinct({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceAppFiles)
    .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppFiles.appId))
    .where(
      and(
        isNotNull(workspaceAppFiles.lostAt),
        isAppSql,
        isNull(workspaceApps.archivedAt),
        // One look waits while there is no App sandbox to build on.
        sql`not exists (select 1 from outbox waits where waits.kind = ${APP_FILES_JOB}
          and waits.status in ('pending', 'processing') and waits.payload->>'appId' = ${workspaceApps.id}::text)`,
      ),
    );
  return enqueueBatch(
    db,
    apps.map((app) => filesJob(app)),
  );
}

export interface AppFilesDeps {
  db: Database;
  blobs: BlobStoreResolver;
  appSandbox: Pick<AppSandbox, "build">;
  rateLimiter: RateLimiter;
  /** Halts what runs on a Version that can't run any more (`AppExecutions.haltOn`). */
  haltOn(versionId: string): Promise<void>;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}

/** Whole files are in memory while they are looked at. */
const AT_A_TIME = 4;
const BUILDS_AWAY_MS = 10 * 60_000;

/**
 * Job `APP_FILES_JOB`: reads what the app's live Version is made of, and the Versions its Durable executions are on, but for
 * npm packages, which nothing reads again. What is lost is built again where the source is there. Where it can't be, the app
 * is Paused if its live Version is the one, and the executions on another Version are Halted.
 */
export async function checkAppFiles(deps: AppFilesDeps, app: AppRef): Promise<void> {
  const { db } = deps;
  const inUse = await db
    .selectDistinct({ version: workspaceAppVersions, liveVersionId: workspaceApps.liveVersionId })
    .from(workspaceAppVersions)
    .innerJoin(workspaceApps, eq(workspaceApps.id, workspaceAppVersions.appId))
    .where(
      and(
        eq(workspaceApps.id, app.id),
        eq(workspaceApps.orgId, app.orgId),
        isNull(workspaceApps.archivedAt),
        or(
          eq(workspaceApps.liveVersionId, workspaceAppVersions.id),
          sql`exists (select 1 from ${workspaceAppExecutions} going
            where going.version_id = ${workspaceAppVersions.id} and going.ended_at is null)`,
        ),
      ),
    );
  if (inUse.length === 0) return;
  const held = await db
    .select({
      versionId: workspaceAppVersionFiles.versionId,
      role: workspaceAppVersionFiles.role,
      file: workspaceAppFiles,
    })
    .from(workspaceAppVersionFiles)
    .innerJoin(workspaceAppFiles, eq(workspaceAppFiles.id, workspaceAppVersionFiles.fileId))
    .where(
      and(
        inArray(
          workspaceAppVersionFiles.versionId,
          inUse.map(({ version }) => version.id),
        ),
        ne(workspaceAppVersionFiles.role, "package"),
      ),
    );
  const files = [...new Map(held.map(({ file }) => [file.id, file])).values()];
  const looked = await mapInBatches(files, AT_A_TIME, async (file) => ({
    file,
    at: await placeOf(deps, app.orgId, file),
  }));
  const lost = new Set(looked.flatMap(({ file, at }) => (at ? [] : [file.id])));
  const changed = looked.filter(
    ({ file, at }) => (at === null) !== (file.lostAt !== null) || (at && at.storageConfigId !== file.storageConfigId),
  );
  if (changed.length > 0)
    await db.transaction(async (tx) => {
      for (const { file, at } of changed)
        await tx
          .update(workspaceAppFiles)
          .set(at ? { lostAt: null, storageConfigId: at.storageConfigId } : { lostAt: new Date() })
          // Not one that was stored again meanwhile.
          .where(and(eq(workspaceAppFiles.id, file.id), eq(workspaceAppFiles.blobKey, file.blobKey)));
      await notePauses(tx, eq(workspaceApps.id, app.id));
    });
  if (lost.size === 0) return;
  for (const { version, liveVersionId } of inUse) {
    const gone = held.flatMap(({ versionId, role, file }) =>
      versionId === version.id && lost.has(file.id) ? [role] : [],
    );
    if (gone.length === 0) continue;
    const stays = gone.includes("source") || (await buildAgain(deps, version));
    // The live one's executions wait with the app, which is Paused.
    if (stays && version.id !== liveVersionId && gone.includes("program")) await deps.haltOn(version.id);
  }
  await db.transaction((tx) => notePauses(tx, eq(workspaceApps.id, app.id)));
}

/** Answers whether the Version can't be built any more. One the workspace has no room for now is tried with the next look. */
async function buildAgain(deps: AppFilesDeps, version: typeof workspaceAppVersions.$inferSelect): Promise<boolean> {
  try {
    await ensureBuilt(deps, versionOf(version), { byPlatform: true });
    return false;
  } catch (error) {
    if (error instanceof UnavailableError) throw new BusyJobError(error.message, BUILDS_AWAY_MS);
    if (error instanceof TooManyError) throw new BusyJobError(error.message, retryMs(error));
    if (!(error instanceof ConflictError)) throw error;
    deps.log?.warn("an app whose files are lost can't be built again from its source", {
      appId: version.appId,
      version: version.number,
      error: error.message,
    });
    return error.code === "workspace_app.not_rebuilt" || error.code === "workspace_app.files_lost";
  }
}

const retryMs = ({ params }: TooManyError) => (Number(params?.retryAfter) || BUILDS_AWAY_MS / 1000) * 1000;

/**
 * Where a file is: as the database says, or under the same name in the storage the workspace has now, whose bucket may have
 * been connected again. Null: it is lost.
 */
async function placeOf(
  { blobs }: AppFilesDeps,
  orgId: string,
  file: Place,
): Promise<Pick<StoredAppFile, "storageConfigId"> | null> {
  try {
    await readAppFile({ blobs }, orgId, file);
    return { storageConfigId: file.storageConfigId };
  } catch (error) {
    if (!(error instanceof AppFilesLostError)) throw error;
  }
  const now = await blobs.forOrg(orgId).catch((error) => {
    if (error instanceof SealedValueError) return null;
    throw error;
  });
  if (!now || now.storageConfigId === file.storageConfigId) return null;
  const found = await now.store.get(file.blobKey);
  return found && isIt(found.body, file) ? { storageConfigId: now.storageConfigId } : null;
}
