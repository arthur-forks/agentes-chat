/**
 * The bytes of an app's files on their way to the store and back (ADR 0415 §3): never the whole of one in memory. A write
 * holds one part of it at a time, and a read what its reader hasn't taken yet.
 */
import { crc32 } from "node:zlib";
import {
  APP_FILE_PARTS_AT_ONCE,
  AppRefusal,
  type BlobStore,
  type PartedUpload,
  StorageError,
} from "@agenteschat/adapters";
import { UPLOAD_PART_BYTES } from "@agenteschat/tokens/files";
import { imageSize, videoSizeIn } from "../../image-size";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import { NotTaken, nameOf } from "./path";
import {
  type AppFileDeps,
  type AppFileValue,
  DATABASE_PART_BYTES,
  givenUp,
  giveUp,
  grow,
  inParts,
  oneFileIsAtMost,
  putInPlace,
  type Reserved,
  reserve,
  type StoredFile,
} from "./records";
import { dropBytes } from "./sweep";
import { typeOf } from "./type";

/** What says what a file is. */
export const HEAD_BYTES = 512 * 1024;
/** A film's own table of contents, read for its size on a screen: that of an hour is under it. */
const MOOV_BYTES = 1024 * 1024;

interface Facts {
  contentType: string;
  width: number | null;
  height: number | null;
}
/** What its first bytes say it is, and how large on a screen where it is a picture. */
export function factsOf(name: string, said: string | null, head: Uint8Array): Facts {
  const contentType = typeOf(name, said, head);
  const pixels = contentType.startsWith("image/") ? imageSize(head) : null;
  return { contentType, width: pixels?.width ?? null, height: pixels?.height ?? null };
}
export const isFilm = (contentType: string) => /^video\/(mp4|quicktime)$/.test(contentType);
/** A film says how large it is anywhere in it. */
export async function filmSize(store: BlobStore, key: string, size: number) {
  const pixels = await videoSizeIn((start, end) => readWhole(store, key, start, end), size, MOOV_BYTES).catch(
    () => null,
  );
  return { width: pixels?.width ?? null, height: pixels?.height ?? null };
}

/** So many places for each app, and a line for whoever finds none free. */
export function places(most: number) {
  const byApp = new Map<string, { held: number; line: (() => void)[] }>();
  return async <T>(appId: string, work: () => Promise<T>): Promise<T> => {
    const its = byApp.get(appId) ?? { held: 0, line: [] };
    byApp.set(appId, its);
    if (its.held >= most) await new Promise<void>((go) => its.line.push(go));
    else its.held++;
    try {
      return await work();
    } finally {
      const next = its.line.shift();
      // Its place goes to the next in line, or away.
      if (next) next();
      else if (--its.held === 0) byApp.delete(appId);
    }
  };
}
/** For the parts of an app's files that are held now. */
export const withPlace = places(APP_FILE_PARTS_AT_ONCE);

/** The bytes of one part, gathered from pieces of any size. */
class Part {
  private bytes: Uint8Array;
  length = 0;
  /** `most`: how large it may come to be. */
  constructor(
    private readonly most: number,
    isWhole: boolean,
  ) {
    this.bytes = new Uint8Array(isWhole ? most : Math.min(most, 64 * 1024));
  }
  /** Takes what fits, and answers how much that was. */
  take(piece: Uint8Array): number {
    const taken = Math.min(piece.byteLength, this.most - this.length);
    if (this.length + taken > this.bytes.byteLength) {
      const larger = new Uint8Array(Math.min(this.most, Math.max(this.bytes.byteLength * 2, this.length + taken)));
      larger.set(this.bytes.subarray(0, this.length));
      this.bytes = larger;
    }
    this.bytes.set(taken === piece.byteLength ? piece : piece.subarray(0, taken), this.length);
    this.length += taken;
    return taken;
  }
  get isFull() {
    return this.length === this.most;
  }
  get whole(): Uint8Array {
    return this.bytes.subarray(0, this.length);
  }
  empty() {
    this.length = 0;
  }
}

type Pieces = AsyncIterable<Uint8Array>;

/** One file being written, by one process: from when its room is kept until it is at its path or given up. */
export class FileWrite {
  private came = 0;
  private parts = 0;
  private upload: PartedUpload | null = null;
  private readonly sha256 = new Bun.CryptoHasher("sha256");
  private crc = 0;
  private facts: Facts | null = null;
  private isOver = false;
  private isCancelled = false;
  /** The part that comes now. */
  private taking: Promise<unknown> | null = null;

  private constructor(
    private readonly deps: AppFileDeps,
    private readonly app: AppRef,
    private readonly reserved: Reserved,
    private readonly store: BlobStore,
    private readonly said: string | null,
  ) {}

  static async begin(
    deps: AppFileDeps,
    app: AppRef,
    { path, size, type, most }: { path: string; size: number | null; type: string | null; most: number },
  ): Promise<FileWrite> {
    const reserved = await reserve(deps, app, { path, size, type: typeOf(nameOf(path), type, new Uint8Array()), most });
    const store = await deps.blobs.forConfig(app.orgId, reserved.row.storageConfigId);
    return new FileWrite(deps, app, reserved, store, type);
  }

  get id() {
    return this.reserved.row.id;
  }
  get partSize() {
    return this.reserved.row.partSize;
  }
  get arrived() {
    return this.came;
  }
  /** The most that may still come, by the size it was said to have or by what a file may be. */
  private get room() {
    const { row, most, isSized } = this.reserved;
    return (isSized ? row.size : most) - this.came;
  }

  /** The next part of it, all of one request. Answers how many bytes came. */
  async takePart(pieces: Pieces): Promise<number> {
    if (this.isOver || this.taking) throw new NotTaken("this write takes no part now");
    // The store puts the parts together by their numbers: only the last one may be short.
    if (this.came % this.partSize !== 0) throw new NotTaken("a part came after one that wasn't full");
    this.taking = withPlace(this.app.id, () => this.receive(pieces));
    try {
      return (await this.taking) as number;
    } finally {
      this.taking = null;
    }
  }

  private async receive(pieces: Pieces): Promise<number> {
    const { isSized, most } = this.reserved;
    const part = new Part(Math.min(this.partSize, Math.max(this.room, 0)), isSized);
    let more = 0;
    for await (const piece of pieces) {
      if (more === 0) this.read(piece);
      more += piece.byteLength - (more === 0 ? part.take(piece) : 0);
      // Read to its end where that is near: who still sends may never see an answer.
      if (more > this.partSize) break;
    }
    if (more > 0) {
      // What nobody said the size of is too large, or somebody sends what `write` never does.
      if (isSized || part.length < this.room) throw new NotTaken("more came than a part holds");
      throw oneFileIsAtMost(most);
    }
    if (part.length > 0) await this.keep(part.whole);
    return part.length;
  }

  /** All of it, from this server's own hands: a copy, or a zip. */
  async takeAll(pieces: Pieces): Promise<void> {
    await withPlace(this.app.id, async () => {
      const part = new Part(Math.min(this.partSize, Math.max(this.room, 0)), true);
      for await (const piece of pieces) {
        this.read(piece);
        for (let at = 0; at < piece.byteLength; ) {
          at += part.take(piece.subarray(at));
          if (!part.isFull) continue;
          await this.keep(part.whole);
          part.empty();
          if (this.room === 0 && at < piece.byteLength) throw new Error("a file came longer than it was");
        }
      }
      if (part.length > 0) await this.keep(part.whole);
    });
  }

  private read(piece: Uint8Array) {
    this.sha256.update(piece);
    this.crc = crc32(piece, this.crc);
  }

  private async keep(bytes: Uint8Array) {
    if (this.isOver) throw new NotTaken("this write is over");
    const { row, isSized } = this.reserved;
    await grow(this.deps, this.app, this.reserved, bytes.byteLength);
    if (!this.facts) {
      this.facts = factsOf(nameOf(row.path), this.said, bytes.subarray(0, HEAD_BYTES));
    }
    const { contentType } = this.facts;
    if (isSized && row.size <= this.partSize) await this.store.put(row.blobKey, bytes, { contentType });
    else {
      if (!this.upload) {
        const id = await this.store.parts.start(row.blobKey, { contentType });
        this.upload = { key: row.blobKey, id, partSize: this.partSize };
        await inParts(this.deps, this.reserved, id);
      }
      await this.store.parts.put(this.upload, ++this.parts, bytes);
    }
    this.came += bytes.byteLength;
  }

  /**
   * All of it came, says who sent it, `size` bytes: only now is it the file at its path. `before`: a Step did this already,
   * and what it answered then.
   */
  async end(size: number, once?: StepWrite): Promise<AppFileValue | { before: string }> {
    if (this.isOver || this.taking) throw new NotTaken("this write is over");
    const { row, isSized } = this.reserved;
    this.isOver = true;
    try {
      if (size !== this.came || (isSized && row.size !== size))
        throw new NotTaken(
          `its body came to ${this.came} bytes, and not to the ${isSized ? row.size : size} it was to have`,
        );
      let { contentType, width, height } = this.facts ?? { contentType: row.contentType, width: null, height: null };
      if (this.came === 0) await this.store.put(row.blobKey, new Uint8Array(), { contentType });
      if (this.upload) await this.store.parts.complete(this.upload, await this.store.parts.list(this.upload));
      if (isFilm(contentType)) ({ width, height } = await filmSize(this.store, row.blobKey, size));
      if (this.isCancelled) throw givenUp();
      const written = { size, contentType, width, height, sha256: this.sha256.digest("hex"), crc: this.crc };
      const kept = await putInPlace(this.deps, this.app, this.reserved, written, { once });
      if ("before" in kept) await this.drop();
      return kept;
    } catch (error) {
      await this.drop();
      throw error;
    }
  }

  /** Nothing of it is kept, and what is at its path stays. */
  async cancel(): Promise<void> {
    this.isCancelled = true;
    if (this.isOver) return;
    this.isOver = true;
    // What the store is taking now would be there after its place was cleared.
    await this.taking?.catch(() => {});
    await this.drop();
  }

  private async drop() {
    // What isn't gone by itself now is swept.
    const dropped = await giveUp(this.deps, this.app, this.reserved, this.came).catch(() => null);
    if (dropped) await dropBytes(this.deps, dropped).catch(() => {});
  }
}

/** One write from beginning to end by this server's own hands. */
export async function writeWhole(
  deps: AppFileDeps,
  app: AppRef,
  file: { path: string; size: number; type: string; most: number },
  pieces: Pieces,
  once?: StepWrite,
): Promise<AppFileValue | { before: string }> {
  const write = await FileWrite.begin(deps, app, file);
  try {
    await write.takeAll(pieces);
  } catch (error) {
    await write.cancel();
    throw error;
  }
  return write.end(file.size, once);
}

/**
 * Copies one of an app's files to a place that is no longer the app's (ADR 0415 §7), a part at a time. `parted`: the copy's
 * upload in parts began, so that whoever sweeps what was left half done finds them.
 */
export async function copyOut(
  deps: Pick<AppFileDeps, "blobs">,
  row: StoredFile,
  to: { store: BlobStore; key: string },
  { parted, over }: { parted: (storeUploadId: string) => Promise<unknown>; over?: AbortSignal },
): Promise<void> {
  const { store, key } = to;
  const { contentType, size } = row;
  await withPlace(row.appId ?? row.id, async () => {
    const partSize = store.kind === "postgres" ? DATABASE_PART_BYTES : UPLOAD_PART_BYTES;
    let upload: PartedUpload | null = null;
    if (size > partSize) {
      upload = { key, id: await store.parts.start(key, { contentType }), partSize };
      await parted(upload.id);
    }
    const part = new Part(Math.min(partSize, size), true);
    let parts = 0;
    for await (const piece of bytesOf(deps, row)) {
      over?.throwIfAborted();
      for (let at = 0; at < piece.byteLength; ) {
        at += part.take(piece.subarray(at));
        if (!upload || !part.isFull) continue;
        await store.parts.put(upload, ++parts, part.whole);
        part.empty();
      }
    }
    over?.throwIfAborted();
    if (!upload) return void (await store.put(key, part.whole, { contentType }));
    if (part.length > 0) await store.parts.put(upload, ++parts, part.whole);
    await store.parts.complete(upload, await store.parts.list(upload));
  });
}

/** Its bytes aren't where the database says, as after a restore of the one without the other. */
const lost = () => refusal("unreachable", { reason: "storage" });
/** Whether that is why it can't be read: no bucket that is away for a moment, which is an error of its own. */
export const isLost = (error: unknown) =>
  (error instanceof AppRefusal && error.failure.reason === "storage") ||
  // A bucket's object that is shorter than its row says.
  (error instanceof StorageError && error.status === 416);

/** Bytes `start` to `end` of a stored object, both included. */
async function rangeOf(store: BlobStore, key: string, start: number, end: number): Promise<ReadableStream<Uint8Array>> {
  const stream = await store.stream?.(key, { start, end });
  if (stream) return stream;
  const whole = store.stream ? null : await store.get(key);
  if (!whole) throw lost();
  return new Blob([whole.body.subarray(start, end + 1) as Uint8Array<ArrayBuffer>]).stream();
}
export const readWhole = async (store: BlobStore, key: string, start: number, end: number) =>
  new Uint8Array(await new Response(await rangeOf(store, key, start, end)).arrayBuffer());

/**
 * A file's bytes, or those from `start` up to `end`, as they are taken. Asked of the store a range at a time: who takes
 * them slowly keeps no connection of its open for the whole file.
 */
export async function* bytesOf(
  deps: Pick<AppFileDeps, "blobs">,
  row: Pick<StoredFile, "orgId" | "storageConfigId" | "blobKey" | "size">,
  { start = 0, end = row.size }: { start?: number; end?: number } = {},
): AsyncGenerator<Uint8Array> {
  if (start === end) return;
  const store = await deps.blobs.forConfig(row.orgId, row.storageConfigId);
  let came = 0;
  for (let at = start; at < end; at += UPLOAD_PART_BYTES) {
    const range = await rangeOf(store, row.blobKey, at, Math.min(at + UPLOAD_PART_BYTES, end) - 1);
    for await (const piece of range) {
      came += piece.byteLength;
      yield piece;
    }
  }
  if (came !== end - start) throw lost();
}

/** The same as a stream, begun: what the store doesn't have is refused before anything of it is answered. */
export async function streamOf(pieces: AsyncGenerator<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  let next: Promise<IteratorResult<Uint8Array>> | null = Promise.resolve(await pieces.next());
  return new ReadableStream<Uint8Array>(
    {
      async pull(stream) {
        const { done, value } = await (next ?? pieces.next());
        next = null;
        if (done) stream.close();
        else stream.enqueue(value);
      },
      async cancel() {
        await pieces.return(undefined);
      },
    },
    { highWaterMark: 0 },
  );
}
