/**
 * A file of an app's that comes in parts, each by a request of its own and in any order, whichever server takes it: one that
 * a person picks (`picked.ts`), or that a page has a Visit's browser make (`visits/files.ts`). It is the uploads of ADR 0328
 * over a row of the app's files. Whoever calls has seen whose it is.
 */
import { crc32 } from "node:zlib";
import type { BlobStore, StoredPart } from "@agenteschat/adapters";
import { APP_FILE_PATH_BYTES } from "@agenteschat/adapters/app-guards";
import { cleanFileName } from "../../artifacts";
import { ConflictError, NotFoundError, ValidationError } from "../../errors";
import { atStore, checkPart, isStored, partCount, partLength, storeGone } from "../../upload-parts";
import type { AppRef } from "../database";
import { bytesOf, factsOf, filmSize, HEAD_BYTES, isFilm, withPlace } from "./bytes";
import { nameOf, weighPath } from "./path";
import {
  type AppFileDeps,
  giveUp,
  grow,
  inParts,
  type Reserved,
  reserve,
  type StoredFile,
  type Written,
} from "./records";
import { dropBytes } from "./sweep";

/** Room in a path for the number that tells one name from another. */
const MARK_BYTES = 20;

/** A file by the name somebody else gave it, in the app's folder: no longer than a path may be, and with its ending whole. */
export function pathIn(folder: string, given: string): string {
  // Half of a letter's pair comes out as a mark that says so.
  const name = cleanFileName(Buffer.from(given).toString());
  const dot = name.lastIndexOf(".") > 0 ? name.lastIndexOf(".") : name.length;
  const letters = [...name.slice(0, dot)];
  const path = () => `${folder}${letters.join("")}${name.slice(dot)}`;
  while (letters.length > 1 && Buffer.byteLength(path()) > APP_FILE_PATH_BYTES - MARK_BYTES) letters.pop();
  return weighPath(path());
}

export const reservedOf = (row: StoredFile): Reserved => ({ row, most: row.size, isSized: true });
export const closed = () => new ConflictError("This upload no longer takes parts", "upload.closed");

/** Everything that could refuse it is asked here, before a byte of it is sent. */
export async function startParts(
  deps: AppFileDeps,
  app: AppRef,
  file: Parameters<typeof reserve>[2] & { size: number },
): Promise<StoredFile> {
  const { row } = await reserve(deps, app, file);
  if (file.size === 0) return row;
  try {
    const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
    const { contentType } = factsOf(nameOf(row.path), row.contentType, new Uint8Array());
    const storeUploadId = await store.parts.start(row.blobKey, { contentType });
    await inParts(deps, reservedOf(row), storeUploadId);
    return { ...row, storeUploadId };
  } catch (error) {
    await drop(deps, app, row, 0);
    throw error;
  }
}

export async function drop(deps: AppFileDeps, app: AppRef, row: StoredFile, came: number) {
  // What isn't gone by itself now is swept.
  const dropped = await giveUp(deps, app, reservedOf(row), came).catch(() => null);
  if (dropped) await dropBytes(deps, dropped).catch(() => {});
}

/** `read` takes its body, of so many bytes and no more, once it has its turn. */
export async function takePart(
  deps: AppFileDeps,
  app: AppRef,
  row: StoredFile,
  number: number,
  read: (bytes: number) => Promise<Uint8Array>,
): Promise<void> {
  checkPart(row, number);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  await withPlace(app.id, async () => {
    const bytes = await read(partLength(row, number));
    if (bytes.byteLength !== partLength(row, number))
      throw new ValidationError(`part ${number} is ${partLength(row, number)} bytes`, "upload.part_size");
    await grow(deps, app, reservedOf(row), 0);
    try {
      await store.parts.put(atStore(row), number, bytes);
    } catch (error) {
      throw storeGone(error) ? closed() : error;
    }
  });
}

const whole = (row: StoredFile, parts: StoredPart[]) => parts.filter((one) => one.size === partLength(row, one.number));
/** Null: they were put together already, by a finish whose process ended before it said so. */
export async function arrived(store: BlobStore, row: StoredFile): Promise<StoredPart[] | null> {
  try {
    return whole(row, await store.parts.list(atStore(row)));
  } catch (error) {
    if (!storeGone(error)) throw error;
    if (await isStored(store, row.blobKey)) return null;
    throw new NotFoundError("Upload not found", "upload.not_found");
  }
}

/** Bytes of it that came, for the day's count of one that is given up. All of it, where the store can't say. */
export async function whatCame(deps: AppFileDeps, app: AppRef, row: StoredFile): Promise<number> {
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  const parts = row.size > 0 ? await arrived(store, row).catch(() => null) : null;
  return parts?.reduce((sum, { size }) => sum + size, 0) ?? row.size;
}

/** Puts it together, once all of it came, and answers what its bytes say it is. */
export async function joinParts(deps: AppFileDeps, app: AppRef, row: StoredFile): Promise<Written> {
  await grow(deps, app, reservedOf(row), 0);
  const store = await deps.blobs.forConfig(app.orgId, row.storageConfigId);
  if (row.size > 0) {
    const parts = await arrived(store, row);
    const missing = parts ? partCount(row) - parts.length : 0;
    if (missing > 0) throw new ConflictError("Some parts of this file didn't arrive", "upload.incomplete", { missing });
    if (parts) await store.parts.complete(atStore(row), parts);
  } else await store.put(row.blobKey, new Uint8Array(), { contentType: row.contentType });
  const said = await saidByItsBytes(deps, row);
  const { width, height } = isFilm(said.contentType) ? await filmSize(store, row.blobKey, row.size) : said;
  return { ...said, size: row.size, width, height };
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
