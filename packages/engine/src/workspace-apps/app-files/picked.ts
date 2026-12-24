/**
 * What a person adds to an app's files with a File picker (ADR 0415 §5): a file sent in parts, each by a request of its own
 * and in any order, through this server or straight to the bucket. It is the uploads of ADR 0328 over a row of the app's
 * files, so an app takes a file as the Drive does. Whoever calls has seen that the person may use the app now.
 */
import { crc32 } from "node:zlib";
import {
  APP_FILE_BYTES,
  AppRefusal,
  type BlobStore,
  type PartedUpload,
  StorageError,
  type StoredPart,
} from "@agenteschat/adapters";
import { APP_FILE_PATH_BYTES } from "@agenteschat/adapters/app-guards";
import { and, eq, schema, sql } from "@agenteschat/db";
import { cleanFileName } from "../../artifacts";
import { ConflictError, NotFoundError, ValidationError } from "../../errors";
import { type FileUploadView, PART_LINK_TTL_SECONDS } from "../../file-uploads";
import type { AppRef } from "../database";
import { bytesOf, factsOf, filmSize, HEAD_BYTES, isFilm, withPlace } from "./bytes";
import { nameOf, weighPath } from "./path";
import {
  type AppFileDeps,
  type AppFileValue,
  fileValue,
  giveUp,
  grow,
  inParts,
  putInPlace,
  type Reserved,
  reserve,
  type StoredFile,
} from "./records";
import { dropBytes } from "./sweep";

const { workspaceAppStoredFiles: files } = schema;

/** Room in a path for the number that tells one name from another. */
const MARK_BYTES = 20;

/** The person's own name for it, in the app's folder: no longer than a path may be, and with its ending whole. */
function pathIn(folder: string, given: string): string {
  // Half of a letter's pair comes out as a mark that says so.
  const name = cleanFileName(Buffer.from(given).toString());
  const dot = name.lastIndexOf(".") > 0 ? name.lastIndexOf(".") : name.length;
  const letters = [...name.slice(0, dot)];
  const path = () => `${folder}${letters.join("")}${name.slice(dot)}`;
  while (letters.length > 1 && Buffer.byteLength(path()) > APP_FILE_PATH_BYTES - MARK_BYTES) letters.pop();
  return weighPath(path());
}

const partsIn = ({ size, partSize }: StoredFile) => Math.ceil(size / partSize);
const partBytes = ({ size, partSize }: StoredFile, number: number) =>
  Math.min(partSize, size - (number - 1) * partSize);
/** Where the store puts it together. One with no byte in it isn't. */
const atStore = ({ blobKey, storeUploadId, partSize }: StoredFile): PartedUpload => ({
  key: blobKey,
  id: storeUploadId ?? "",
  partSize,
});
const reservedOf = (row: StoredFile): Reserved => ({ row, most: row.size, isSized: true });
const isGone = (error: unknown) => error instanceof StorageError && error.code === "not_found";
const closed = () => new ConflictError("This upload no longer takes parts", "upload.closed");

const viewOf = async (store: BlobStore, row: StoredFile, received: number[]): Promise<FileUploadView> => ({
  ...{ id: row.id, size: row.size, partSize: row.partSize, parts: partsIn(row), received },
  direct: row.size > 0 && (await store.parts.signedUrl(atStore(row), 1, { expiresInSeconds: 60 })) !== null,
});

/** Everything that could refuse the file is asked here, before a byte of it is sent. */
export async function startPicked(
  deps: AppFileDeps,
  app: AppRef,
  { userId, folder, name, size, type }: { userId: string; folder: string; name: string; size: number; type?: string },
): Promise<FileUploadView> {
  // What it is called by its sender is kept as it came until its bytes say what it is: nobody finds the row before.
  const file = { path: pathIn(folder, name), size, type: type ?? "", most: APP_FILE_BYTES, pickedBy: userId };
  const { row } = await reserve(deps, app, file);
  try {
    const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
    if (size === 0) return await viewOf(store, row, []);
    const { contentType } = factsOf(nameOf(row.path), row.contentType, new Uint8Array());
    const storeUploadId = await store.parts.start(row.blobKey, { contentType });
    await inParts(deps, reservedOf(row), storeUploadId);
    return await viewOf(store, { ...row, storeUploadId }, []);
  } catch (error) {
    await drop(deps, app, row, 0);
    throw error;
  }
}

async function drop(deps: AppFileDeps, app: AppRef, row: StoredFile, came: number) {
  // What isn't gone by itself now is swept.
  const dropped = await giveUp(deps, app, reservedOf(row), came).catch(() => null);
  if (dropped) await dropBytes(deps, dropped).catch(() => {});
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

const whole = (row: StoredFile, parts: StoredPart[]) => parts.filter((one) => one.size === partBytes(row, one.number));
/** Null: they were put together already, by a finish whose process ended before it said so. */
async function arrived(store: BlobStore, row: StoredFile): Promise<StoredPart[] | null> {
  try {
    return whole(row, await store.parts.list(atStore(row)));
  } catch (error) {
    if (!isGone(error)) throw error;
    if (await isStored(store, row.blobKey)) return null;
    throw new NotFoundError("Upload not found", "upload.not_found");
  }
}
async function isStored(store: BlobStore, key: string): Promise<boolean> {
  if (!store.stream) return (await store.get(key)) !== null;
  const first = await store.stream(key, { start: 0, end: 0 });
  await first?.cancel();
  return first !== null;
}

/** What came of it so far, to go on after the connection was cut. */
export async function pickedSoFar(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<FileUploadView> {
  const row = await theirs(deps, app, userId, id);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const came = row.state === "writing" && row.size > 0 ? await arrived(store, row) : null;
  const all = () => Array.from({ length: partsIn(row) }, (_, i) => i + 1);
  return viewOf(store, row, came ? came.map(({ number }) => number) : all());
}

const checkPart = (row: StoredFile, number: number) => {
  if (!Number.isInteger(number) || number < 1 || number > partsIn(row))
    throw new ValidationError(`this file has parts 1 to ${partsIn(row)}`, "upload.no_such_part");
};

/** Links that take these parts straight to the bucket. Null: the store signs none, and they come through this server. */
export async function signPicked(deps: AppFileDeps, app: AppRef, userId: string, id: string, numbers: number[]) {
  const row = await onItsWay(deps, app, userId, id);
  for (const number of numbers) checkPart(row, number);
  await grow(deps, app, reservedOf(row), 0);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const links: { number: number; url: string }[] = [];
  for (const number of numbers) {
    const url = await store.parts.signedUrl(atStore(row), number, { expiresInSeconds: PART_LINK_TTL_SECONDS });
    if (!url) return null;
    links.push({ number, url });
  }
  return links;
}

/** A part through this server. `read` takes its body, of so many bytes and no more, once it has its turn. */
export async function takePicked(
  deps: AppFileDeps,
  app: AppRef,
  userId: string,
  { id, number, read }: { id: string; number: number; read: (bytes: number) => Promise<Uint8Array> },
): Promise<void> {
  const row = await onItsWay(deps, app, userId, id);
  checkPart(row, number);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  await withPlace(app.id, async () => {
    const bytes = await read(partBytes(row, number));
    if (bytes.byteLength !== partBytes(row, number))
      throw new ValidationError(`part ${number} is ${partBytes(row, number)} bytes`, "upload.part_size");
    await grow(deps, app, reservedOf(row), 0);
    try {
      await store.parts.put(atStore(row), number, bytes);
    } catch (error) {
      throw isGone(error) ? closed() : error;
    }
  });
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
  await grow(deps, app, reservedOf(row), 0);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  if (row.size > 0) {
    const parts = await arrived(store, row);
    const missing = parts ? partsIn(row) - parts.length : 0;
    if (missing > 0) throw new ConflictError("Some parts of this file didn't arrive", "upload.incomplete", { missing });
    if (parts) await store.parts.complete(atStore(row), parts);
  } else await store.put(row.blobKey, new Uint8Array(), { contentType: row.contentType });
  const said = await saidByItsBytes(deps, row);
  const { width, height } = isFilm(said.contentType) ? await filmSize(store, row.blobKey, row.size) : said;
  try {
    const written = { ...said, size: row.size, width, height };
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

/** Read once from the store, for parts may have come to it past this server. */
async function saidByItsBytes(deps: AppFileDeps, row: StoredFile) {
  const sha256 = new Bun.CryptoHasher("sha256");
  const head: Uint8Array[] = [];
  let [crc, held] = [0, 0];
  for await (const piece of bytesOf(deps, row)) {
    sha256.update(piece);
    crc = crc32(piece, crc);
    if (held < HEAD_BYTES) head.push(piece.slice(0, HEAD_BYTES - held));
    held += piece.byteLength;
  }
  const facts = factsOf(nameOf(row.path), row.contentType || null, Buffer.concat(head));
  return { ...facts, sha256: sha256.digest("hex"), crc };
}

/** Gives it up. One that is the app's already stays. */
export async function cancelPicked(deps: AppFileDeps, app: AppRef, userId: string, id: string): Promise<void> {
  const row = await theirs(deps, app, userId, id);
  if (row.state !== "writing") return;
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const parts = row.size > 0 ? await arrived(store, row).catch(() => null) : null;
  await drop(deps, app, row, parts?.reduce((sum, { size }) => sum + size, 0) ?? row.size);
}
