// A zip written as a stream, its entries stored as they are or deflated. Throwaway.
//   large: "auto"  the large-archive form (zip64) wherever a number does not fit; "never"  a writer that has none
//   An entry whose checksum is known goes with it in front; otherwise it follows the entry (a data descriptor).
import { crc32, createDeflateRaw } from "node:zlib";
import { Readable } from "node:stream";
export type Entry = { name: string; size: number; crc?: number; open: () => Promise<AsyncIterable<Uint8Array>> };
const M32 = 0xffffffff, M16 = 0xffff;
const rec = (parts: [number, number | bigint][]) => { const b = Buffer.alloc(parts.reduce((n, [w]) => n + w, 0)); let at = 0; for (const [w, v] of parts) { if (w === 8) b.writeBigUInt64LE(BigInt(v), at); else if (w === 4) b.writeUInt32LE(Number(v) >>> 0, at); else b.writeUInt16LE(Number(v) & M16, at); at += w; } return b; };
export async function* zip(entries: Iterable<Entry>, o: { large?: "auto" | "never"; deflate?: number } = {}): AsyncGenerator<Uint8Array> {
  const large = o.large !== "never", central: Buffer[] = []; let at = 0, n = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name), start = at, known = e.crc !== undefined && !o.deflate, method = o.deflate ? 8 : 0, flags = 0x800 | (known ? 0 : 8);
    // one entry is at most 256 MiB here, so an entry's own sizes always fit; its place in the archive may not
    const h = rec([[4, 0x04034b50], [2, 20], [2, flags], [2, method], [2, 0], [2, 0x5b99], [4, known ? e.crc! : 0], [4, known ? e.size : 0], [4, known ? e.size : 0], [2, name.length], [2, 0]]);
    yield h; yield name; at += h.length + name.length;
    let crc = 0, raw = 0, packed = 0; const src = await e.open();
    if (o.deflate) { const z = createDeflateRaw({ level: o.deflate, chunkSize: 256 * 1024 }); const from = Readable.from((async function* () { for await (const c of src) { crc = crc32(c, crc); raw += c.length; yield c; } })()); from.on("error", (x) => z.destroy(x)); for await (const c of from.pipe(z)) { packed += c.length; yield c; } }
    else { for await (const c of src) { if (!known) crc = crc32(c, crc); raw += c.length; yield c; } packed = raw; if (known) crc = e.crc!; }
    if (raw !== e.size) throw new Error(`${e.name}: ${raw} bytes came where ${e.size} were promised`);
    at += packed; if (!known) { const d = rec([[4, 0x08074b50], [4, crc], [4, packed], [4, raw]]); yield d; at += d.length; }
    const far = large && start >= M32, extra = far ? rec([[2, 1], [2, 8], [8, start]]) : Buffer.alloc(0);
    central.push(Buffer.concat([rec([[4, 0x02014b50], [2, far ? 45 : 20], [2, far ? 45 : 20], [2, flags], [2, method], [2, 0], [2, 0x5b99], [4, crc], [4, packed], [4, raw], [2, name.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? M32 : start]]), name, extra])); n++;
  }
  const dir = at; let len = 0; for (let i = 0; i < central.length; i += 1000) { const b = Buffer.concat(central.slice(i, i + 1000)); len += b.length; yield b; } at += len;
  if (large && (n >= M16 || dir >= M32 || len >= M32)) yield rec([[4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, n], [8, n], [8, len], [8, dir], [4, 0x07064b50], [4, 0], [8, at], [4, 1]]);
  yield rec([[4, 0x06054b50], [2, 0], [2, 0], [2, large ? Math.min(n, M16) : n], [2, large ? Math.min(n, M16) : n], [4, large ? Math.min(len, M32) : len], [4, large ? Math.min(dir, M32) : dir], [2, 0]]);
}
