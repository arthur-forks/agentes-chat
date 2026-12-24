import { type BlobStore, type PartedUpload, StorageError } from "@agenteschat/adapters";
import { ValidationError } from "./errors";

/**
 * A file on its way in parts (ADR 0328), whatever keeps its row: a Drive upload (`file-uploads.ts`) and a file a person
 * gives an app (`workspace-apps/app-files/picked.ts`).
 */
export interface InParts {
  size: number;
  partSize: number;
  blobKey: string;
  /** Null: there is nothing of it to put together. */
  storeUploadId: string | null;
}

/** A signed link's life: a part's time on a slow connection. */
export const PART_LINK_TTL_SECONDS = 60 * 60;

type Sized = Pick<InParts, "size" | "partSize">;
export const partCount = ({ size, partSize }: Sized) => Math.ceil(size / partSize);
/** How many bytes a part is: the last one is what is left. */
export const partLength = ({ size, partSize }: Sized, number: number) =>
  Math.min(partSize, size - (number - 1) * partSize);
export function checkPart(row: Sized, number: number): void {
  if (!Number.isInteger(number) || number < 1 || number > partCount(row))
    throw new ValidationError(`this file has parts 1 to ${partCount(row)}`, "upload.no_such_part");
}

/** Where the store puts it together. */
export const atStore = ({ blobKey, storeUploadId, partSize }: InParts): PartedUpload => ({
  key: blobKey,
  id: storeUploadId ?? "",
  partSize,
});
/** The store has nothing of it any more, or put it together already. */
export const storeGone = (error: unknown) => error instanceof StorageError && error.code === "not_found";

/** Links that take these parts straight to the bucket. Null: the store signs none, and they come through this server. */
export async function partLinks(
  store: BlobStore,
  row: InParts,
  numbers: number[],
): Promise<{ number: number; url: string }[] | null> {
  const links: { number: number; url: string }[] = [];
  for (const number of numbers) {
    const url = await store.parts.signedUrl(atStore(row), number, { expiresInSeconds: PART_LINK_TTL_SECONDS });
    if (!url) return null;
    links.push({ number, url });
  }
  return links;
}
/** Whether it signs any. */
export const isDirect = async (store: BlobStore, row: InParts) =>
  (await store.parts.signedUrl(atStore(row), 1, { expiresInSeconds: 60 })) !== null;

/** Whether the store has the object. One that can't say now throws: `false` is what gives an upload up for good. */
export async function isStored(store: BlobStore, key: string): Promise<boolean> {
  if (!store.stream) return (await store.get(key)) !== null;
  const first = await store.stream(key, { start: 0, end: 0 });
  await first?.cancel();
  return first !== null;
}
