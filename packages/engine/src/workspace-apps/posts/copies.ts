/**
 * A post's files (ADR 0415 §7), and one an app puts in the Drive (ADR 0409 §9): each is copied out of what the app keeps
 * into the workspace's store, before anything says so and with its room taken first, as a file on its way (ADR 0328). What a
 * server that ended leaves of one is swept with those.
 */
import { type Database, eq, inArray, schema, type Transaction } from "@agenteschat/db";
import { cleanFileName, type WrittenBlob } from "../../artifacts";
import { FILE_UPLOAD_TTL_MS } from "../../file-uploads";
import { lockStorageRoom } from "../../limits";
import { copyOut } from "../app-files/bytes";
import { nameOf } from "../app-files/path";
import { type AppFileDeps, type StoredFile, takeRoomForCopy } from "../app-files/records";
import type { AppRef } from "../database";

const { fileUploads } = schema;

/** One that is copied, and no file yet. */
export interface Copy {
  /** The file it becomes. */
  id: string;
  path: string;
  name: string;
  blob: WrittenBlob;
  upload: string;
}

export interface CopyInto {
  /** Null: the Drive itself. */
  channelId: string | null;
  /** The file of the Drive it is a new version of. */
  into?: string;
  over?: AbortSignal;
}
async function copyFiles(
  deps: AppFileDeps,
  app: AppRef,
  files: readonly StoredFile[],
  { channelId, into, over }: CopyInto,
): Promise<Copy[]> {
  if (files.length === 0) return [];
  const { db } = deps;
  const { store, prefix, storageConfigId } = await deps.blobs.forOrg(app.orgId);
  const copies = files.map((file): Copy => {
    const id = into ?? Bun.randomUUIDv7();
    const { path, contentType, size, sha256: sha, width, height } = file;
    const key = `${prefix}artifacts/${id}/p-${Bun.randomUUIDv7()}`;
    const blob = { storageConfigId, key, contentType, size, sha, width, height };
    return { id, path, name: cleanFileName(nameOf(path)), blob, upload: Bun.randomUUIDv7() };
  });
  await db.transaction(async (tx) => {
    // One at a time per workspace, so that no two take the last of its room.
    await lockStorageRoom(tx, app.orgId);
    const now = deps.now?.() ?? new Date();
    const bytes = files.reduce((sum, { size }) => sum + size, 0);
    await takeRoomForCopy(tx, app, storageConfigId, bytes, now);
    await tx.insert(fileUploads).values(
      copies.map(({ id, name, blob, upload }) => ({
        ...{ id: upload, orgId: app.orgId, artifactId: id, name, contentType: blob.contentType, size: blob.size },
        ...{ partSize: 0, target: { title: name, channelId }, storageConfigId, blobKey: blob.key, storeUploadId: "" },
        // In one piece until it is known to go in parts, and then the store's to end as well.
        ...{ status: "stored" as const, expiresAt: new Date(now.getTime() + FILE_UPLOAD_TTL_MS) },
      })),
    );
  });
  try {
    for (const [i, file] of files.entries()) {
      const { upload, blob } = copies[i] as Copy;
      const parted = (storeUploadId: string) =>
        db.update(fileUploads).set({ storeUploadId, status: "open" }).where(eq(fileUploads.id, upload));
      await copyOut(deps, file, { store, key: blob.key }, { parted, over });
    }
  } catch (error) {
    await dropCopies(deps, app, copies);
    throw error;
  }
  return copies;
}

/** They are files from now on: their room is counted as any other's. */
export const keepCopies = async (tx: Transaction, copies: readonly Copy[]) => {
  if (copies.length === 0) return;
  await tx.delete(fileUploads).where(
    inArray(
      fileUploads.id,
      copies.map(({ upload }) => upload),
    ),
  );
};

/** Runs `write` with the copies of these files, and leaves nothing of them where it fails or did so before. */
export async function withCopies<T extends object>(
  deps: AppFileDeps,
  app: AppRef,
  files: readonly StoredFile[],
  asked: CopyInto,
  write: (copies: Copy[]) => Promise<T>,
): Promise<T> {
  const copies = await copyFiles(deps, app, files, asked);
  try {
    const written = await write(copies);
    if ("before" in written) await dropCopies(deps, app, copies);
    return written;
  } catch (error) {
    await dropCopies(deps, app, copies);
    throw error;
  }
}

/** Nothing of them is kept. What can't go now is swept once it is past its time. */
async function dropCopies(deps: { db: Database } & Pick<AppFileDeps, "blobs">, app: AppRef, copies: readonly Copy[]) {
  for (const { upload, blob } of copies)
    try {
      const store = await deps.blobs.forConfig(app.orgId, blob.storageConfigId);
      const [row] = await deps.db.select().from(fileUploads).where(eq(fileUploads.id, upload));
      if (!row) continue;
      if (row.status === "open")
        await store.parts.abort({ key: row.blobKey, id: row.storeUploadId, partSize: row.partSize }).catch(() => {});
      await store.delete(blob.key);
      await deps.db.delete(fileUploads).where(eq(fileUploads.id, upload));
    } catch {
      // Its row stays, and with it what the sweep needs.
    }
}
