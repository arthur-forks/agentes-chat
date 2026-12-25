/**
 * What a person adds to an app's files with a File picker (ADR 0415 §5): a file sent in parts, each by a request of its own
 * and in any order, through this server or straight to the bucket. It is the uploads of ADR 0328 over a row of the app's
 * files, so an app takes a file as the Drive does. Whoever calls has seen that the person may use the app now.
 */
import { APP_FILE_BYTES, AppRefusal, type BlobStore } from "@agenteschat/adapters";
import { and, eq, schema, sql } from "@agenteschat/db";
import { NotFoundError } from "../../errors";
import type { FileUploadView } from "../../file-uploads";
import { checkPart, isDirect, partCount, partLinks } from "../../upload-parts";
import type { AppRef } from "../database";
import { arrived, closed, drop, joinParts, pathIn, reservedOf, startParts, takePart } from "./in-parts";
import { type AppFileDeps, type AppFileValue, fileValue, grow, putInPlace, type StoredFile } from "./records";

const { workspaceAppStoredFiles: files } = schema;

const viewOf = async (store: BlobStore, row: StoredFile, received: number[]): Promise<FileUploadView> => ({
  ...{ id: row.id, size: row.size, partSize: row.partSize, parts: partCount(row), received },
  direct: row.size > 0 && (await isDirect(store, row)),
});

/** Everything that could refuse the file is asked here, before a byte of it is sent. */
export async function startPicked(
  deps: AppFileDeps,
  app: AppRef,
  { userId, folder, name, size, type }: { userId: string; folder: string; name: string; size: number; type?: string },
): Promise<FileUploadView> {
  // What it is called by its sender is kept as it came until its bytes say what it is: nobody finds the row before.
  const file = { path: pathIn(folder, name), size, type: type ?? "", most: APP_FILE_BYTES, pickedBy: userId };
  const row = await startParts(deps, app, file);
  return viewOf(await deps.blobs.forConfig(app.orgId, row.storageConfigId), row, []);
}

/** The person's own, on its way or arrived; nothing about it for anyone else. */
async function theirs(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<StoredFile> {
  const [row] = await deps.db
    .select()
    .from(files)
    .where(
      and(
        eq(files.id, id),
        eq(files.appId, app.id),
        eq(files.pickedByUserId, userId),
        sql`${files.state} in ('writing', 'live')`,
      ),
    );
  if (!row) throw new NotFoundError("Upload not found", "upload.not_found");
  return row;
}
async function onItsWay(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<StoredFile> {
  const row = await theirs(deps, app, userId, id);
  if (row.state !== "writing") throw closed();
  return row;
}

/** What came of it so far, to go on after the connection was cut. */
export async function pickedSoFar(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<FileUploadView> {
  const row = await theirs(deps, app, userId, id);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const came = row.state === "writing" && row.size > 0 ? await arrived(store, row) : null;
  const all = () => Array.from({ length: partCount(row) }, (_, i) => i + 1);
  return viewOf(store, row, came ? came.map(({ number }) => number) : all());
}

/** Links that take these parts straight to the bucket. Null: the store signs none, and they come through this server. */
export async function signPicked(deps: AppFileDeps, app: AppRef, userId: string, id: string, numbers: number[]) {
  const row = await onItsWay(deps, app, userId, id);
  for (const number of numbers) checkPart(row, number);
  await grow(deps, app, reservedOf(row), 0);
  return partLinks(await deps.blobs.forConfig(app.orgId, row.storageConfigId), row, numbers);
}

/** A part through this server. `read` takes its body, of so many bytes and no more, once it has its turn. */
export async function takePicked(
  deps: AppFileDeps,
  app: AppRef,
  userId: string,
  { id, number, read }: { id: string; number: number; read: (bytes: number) => Promise<Uint8Array> },
): Promise<void> {
  return takePart(deps, app, await onItsWay(deps, app, userId, id), number, read);
}

/** One finish at a time of each here: another request for the same gets the same answer. */
const finishing = new Map<string, Promise<AppFileValue>>();

/** Puts it together and makes it the app's, under a name that was free. Asked again after that, the same file. */
export async function finishPicked(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<AppFileValue> {
  const row = await theirs(deps, app, userId, id);
  if (row.state === "live") return fileValue(row);
  const under = finishing.get(id) ?? finish(deps, app, row).finally(() => finishing.delete(id));
  finishing.set(id, under);
  return under;
}

async function finish(deps: AppFileDeps, app: AppRef, row: StoredFile): Promise<AppFileValue> {
  const written = await joinParts(deps, app, row);
  try {
    // No Step asks, so there is nothing it did before.
    return (await putInPlace(deps, app, reservedOf(row), written, { isFresh: true })) as AppFileValue;
  } catch (error) {
    const now = await theirs(deps, app, row.pickedByUserId ?? "", row.id).catch(() => null);
    // Another process put it there meanwhile.
    if (now?.state === "live") return fileValue(now);
    // It is refused, as where the workspace is full by now. Whatever else went wrong, it may be asked again.
    if (now && error instanceof AppRefusal) await drop(deps, app, row, row.size);
    throw error;
  }
}

/** Gives it up. One that is the app's already stays. */
export async function cancelPicked(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<void> {
  const row = await theirs(deps, app, userId, id);
  if (row.state !== "writing") return;
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const parts = row.size > 0 ? await arrived(store, row).catch(() => null) : null;
  await drop(deps, app, row, parts?.reduce((sum, { size }) => sum + size, 0) ?? row.size);
}
