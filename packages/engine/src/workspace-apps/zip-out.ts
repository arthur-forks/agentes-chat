/**
 * The zips of a Workspace app: its tables and its files. Their list is packed as it grows and a file whose size and CRC-32
 * are known goes in as it is, which `zipStream` (`zip.ts`), a download made as it is read, has no need of.
 */
import { createDeflateRaw, deflateRawSync, inflateRawSync, crc32 as runningCrc32 } from "node:zlib";

/** A file whose size and CRC-32 are known before its bytes are read. */
export interface ZipStored {
  path: string;
  size: number;
  crc: number;
  at: Date;
}
const nameBytes = (path: string) => Buffer.byteLength(path);
/** When a file was last changed, as the format has it: in two numbers, to the other second. */
function setTime(view: DataView, from: number, at: Date) {
  view.setUint16(from, (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1), true);
  const year = Math.max(at.getUTCFullYear() - 1980, 0);
  view.setUint16(from + 2, (year << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(), true);
}
/** How large `storedZip` comes to be. */
export const storedZipBytes = (files: readonly Pick<ZipStored, "path" | "size">[]) =>
  files.reduce((sum, { path, size }) => sum + 30 + 46 + 2 * nameBytes(path) + size, 22);

/**
 * A zip of files kept as they are, a piece at a time: `bytes` gives each one's own as its turn comes. No zip64: at most
 * 65,535 files and 4 GiB, which its caller has seen to (`storedZipBytes`).
 */
export async function* storedZip<T extends ZipStored>(
  files: readonly T[],
  bytes: (file: T) => AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  /** What the entry says of the file, the same before its bytes and in the list at the end. */
  const facts = (view: DataView, from: number, { path, size, crc, at }: T) => {
    view.setUint16(from, 20, true);
    view.setUint16(from + 2, 0x0800, true); // UTF-8 names
    setTime(view, from + 6, at);
    view.setUint32(from + 10, crc, true);
    view.setUint32(from + 14, size, true);
    view.setUint32(from + 18, size, true);
    view.setUint16(from + 22, nameBytes(path), true);
  };
  let offset = 0;
  const offsets: number[] = [];
  for (const file of files) {
    const local = Buffer.alloc(30 + nameBytes(file.path));
    const view = new DataView(local.buffer, local.byteOffset, local.byteLength);
    view.setUint32(0, 0x04034b50, true);
    facts(view, 4, file);
    local.write(file.path, 30);
    offsets.push(offset);
    offset += local.length + file.size;
    yield local;
    yield* bytes(file);
  }
  let listed = 0;
  for (const [i, file] of files.entries()) {
    const central = Buffer.alloc(46 + nameBytes(file.path));
    const view = new DataView(central.buffer, central.byteOffset, central.byteLength);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    facts(view, 6, file);
    view.setUint32(42, offsets[i] ?? 0, true);
    central.write(file.path, 46);
    listed += central.length;
    yield central;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(listed, 12);
  end.writeUInt32LE(offset, 16);
  yield end;
}

/** The largest number a field of the classic format holds; past it the entry says so, and zip64 holds it. */
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
/** The list of an archive's files is packed as it grows: of a million files it would be a hundred megabytes. */
const LIST_BYTES = 256 * 1024;

/**
 * A zip written as it goes, none of its files held: `write` gets each piece in order, and is waited for. A file past 4 GiB,
 * an archive past it and one of more than 65,534 files are written as zip64. `max32`: for tests, a size to call past the
 * classic format.
 */
export function zipOut(write: (piece: Uint8Array) => Promise<void>, { max32 = MAX32 } = {}) {
  const packed: Uint8Array[] = [];
  let list: Uint8Array[] = [];
  let [held, listed, count, offset] = [0, 0, 0, 0];
  const put = async (piece: Uint8Array) => {
    offset += piece.length;
    await write(piece);
  };
  const record = (length: number, fill: (view: DataView) => void) => {
    const bytes = new Uint8Array(length);
    fill(new DataView(bytes.buffer));
    return bytes;
  };
  const long = (view: DataView, at: number, value: number) => view.setBigUint64(at, BigInt(value), true);
  const pack = () => {
    packed.push(new Uint8Array(deflateRawSync(Buffer.concat(list))));
    [list, held] = [[], 0];
  };

  interface Entry {
    name: Uint8Array;
    flags: number;
    method: number;
    crc: number;
    compressed: number;
    size: number;
    /** Where it begins in the archive. */
    from: number;
    at?: Date;
  }
  /** Keeps what the list at the end says of a file. */
  const listEntry = ({ name, flags, method, crc, compressed, size, from, at }: Entry) => {
    const zip64 = size >= max32 || compressed >= max32 || from >= max32;
    const central = record(46 + name.length + (zip64 ? 28 : 0), (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, zip64 ? 45 : 20, true);
      v.setUint16(6, zip64 ? 45 : 20, true);
      v.setUint16(8, flags, true);
      v.setUint16(10, method, true);
      if (at) setTime(v, 12, at);
      v.setUint32(16, crc, true);
      v.setUint32(20, zip64 ? MAX32 : compressed, true);
      v.setUint32(24, zip64 ? MAX32 : size, true);
      v.setUint16(28, name.length, true);
      v.setUint16(30, zip64 ? 28 : 0, true);
      v.setUint32(42, zip64 ? MAX32 : from, true);
      if (zip64) {
        const extra = 46 + name.length;
        v.setUint16(extra, 1, true);
        v.setUint16(extra + 2, 24, true);
        long(v, extra + 4, size);
        long(v, extra + 12, compressed);
        long(v, extra + 20, from);
      }
    });
    central.set(name, 46);
    list.push(central);
    count++;
    held += central.length;
    listed += central.length;
    if (held >= LIST_BYTES) pack();
  };

  return {
    /** One file, deflated as its pieces come. Its size is known only as it ends, so that follows its bytes. */
    async file(path: string, pieces: AsyncIterable<Uint8Array>) {
      const name = new TextEncoder().encode(path);
      const from = offset;
      const flags = 0x0808; // UTF-8 names; the sizes come after the bytes.
      await put(
        record(30, (v) => {
          v.setUint32(0, 0x04034b50, true);
          v.setUint16(4, 20, true);
          v.setUint16(6, flags, true);
          v.setUint16(8, 8, true);
          v.setUint16(26, name.length, true);
        }),
      );
      await put(name);
      let crc = 0;
      let size = 0;
      const start = offset;
      const deflate = createDeflateRaw();
      const feed = async () => {
        for await (const bytes of pieces) {
          crc = runningCrc32(bytes, crc);
          size += bytes.length;
          if (!deflate.write(bytes)) await new Promise((drained) => deflate.once("drain", drained));
        }
        deflate.end();
      };
      const fed = feed().catch((error) => void deflate.destroy(error));
      for await (const piece of deflate) await put(piece);
      await fed;
      const compressed = offset - start;
      const big = size >= max32 || compressed >= max32;
      await put(
        record(big ? 24 : 16, (v) => {
          v.setUint32(0, 0x08074b50, true);
          v.setUint32(4, crc, true);
          if (big) {
            long(v, 8, compressed);
            long(v, 16, size);
          } else {
            v.setUint32(8, compressed, true);
            v.setUint32(12, size, true);
          }
        }),
      );
      listEntry({ name, flags, method: 8, crc, compressed, size, from });
    },

    /** One file as it is, whose size and CRC-32 are known. */
    async stored({ path, size, crc, at }: ZipStored, pieces: AsyncIterable<Uint8Array>) {
      const name = new TextEncoder().encode(path);
      const from = offset;
      const flags = 0x0800; // UTF-8 names
      const big = size >= max32;
      await put(
        record(30, (v) => {
          v.setUint32(0, 0x04034b50, true);
          v.setUint16(4, big ? 45 : 20, true);
          v.setUint16(6, flags, true);
          setTime(v, 10, at);
          v.setUint32(14, crc, true);
          v.setUint32(18, big ? MAX32 : size, true);
          v.setUint32(22, big ? MAX32 : size, true);
          v.setUint16(26, name.length, true);
          v.setUint16(28, big ? 20 : 0, true);
        }),
      );
      await put(name);
      if (big)
        await put(
          record(20, (v) => {
            v.setUint16(0, 1, true);
            v.setUint16(2, 16, true);
            long(v, 4, size);
            long(v, 12, size);
          }),
        );
      const start = offset;
      for await (const piece of pieces) await put(piece);
      if (offset - start !== size) throw new Error("a file of a zip came to another size than it was said to have");
      listEntry({ name, flags, method: 0, crc, compressed: size, size, from, at });
    },

    /** The list of its files, which ends it. Answers the whole archive's size. */
    async end(): Promise<number> {
      const at = offset;
      for (const piece of packed) await put(new Uint8Array(inflateRawSync(piece)));
      for (const central of list) await put(central);
      // `0xffff` is no number of files but the word for "zip64 has it".
      const zip64 = at >= max32 || listed >= max32 || count >= MAX16;
      if (zip64) {
        const where = offset;
        await put(
          record(76, (v) => {
            v.setUint32(0, 0x06064b50, true);
            long(v, 4, 44);
            v.setUint16(12, 45, true);
            v.setUint16(14, 45, true);
            long(v, 24, count);
            long(v, 32, count);
            long(v, 40, listed);
            long(v, 48, at);
            v.setUint32(56, 0x07064b50, true);
            long(v, 64, where);
            v.setUint32(72, 1, true);
          }),
        );
      }
      await put(
        record(22, (v) => {
          v.setUint32(0, 0x06054b50, true);
          v.setUint16(8, Math.min(count, MAX16), true);
          v.setUint16(10, Math.min(count, MAX16), true);
          v.setUint32(12, zip64 ? MAX32 : listed, true);
          v.setUint32(16, zip64 ? MAX32 : at, true);
        }),
      );
      return offset;
    },
  };
}
