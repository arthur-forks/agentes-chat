// The streaming write the file store does not have, tried on a folder and on a bucket. Throwaway.
//   folder: the bytes go to a file beside the target and are renamed over it once they are all there
//   bucket: one part of PART bytes at a time, and the object exists only once the parts are joined
// A write answers with the file's size and checksums, counted as the bytes pass.
import { createHash } from "node:crypto";
import { mkdir, open, rename, rm, stat, copyFile, link, constants } from "node:fs/promises";
import { readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";
import type { s3 } from "./s3";
export const LIMIT = 256 * 2 ** 20, PART = 8 * 2 ** 20;
export class TooLarge extends Error { constructor() { super("over the limit"); } }
export type Facts = { size: number; sha256: string; crc: number };
export type Opts = { limit?: number; fsync?: boolean; pace?: number; atOnce?: number; part?: number; facts?: boolean };
type Source = AsyncIterable<Uint8Array>;
// pace: a slow store, in bytes a second
const waiter = (pace?: number) => { const t0 = performance.now(); let n = 0; return async (k: number) => { if (!pace) return; n += k; const due = (n / pace) * 1000 - (performance.now() - t0); if (due > 1) await Bun.sleep(due); }; };
export interface Store { kind: string; write(key: string, body: Source, o?: Opts): Promise<Facts>; read(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>; size(key: string): Promise<number | null>; del(key: string): Promise<void>; copy(from: string, to: string, how?: string): Promise<void>; left(): Promise<string[]>; sweep(): Promise<number> }

export function folder(root: string): Store {
  const at = (k: string) => join(root, k), walk = () => (existsSync(root) ? (readdirSync(root, { recursive: true }) as string[]) : []);
  return {
    kind: "folder",
    async write(key, body, o = {}) {
      const to = at(key), tmp = `${to}.part-${crypto.randomUUID()}`, sha = createHash("sha256"), slow = waiter(o.pace); let size = 0, crc = 0;
      await mkdir(dirname(to), { recursive: true, mode: 0o700 });
      const f = await open(tmp, "wx", 0o600);
      try {
        for await (const c of body) { size += c.length; if (size > (o.limit ?? LIMIT)) throw new TooLarge(); if (o.facts !== false) { sha.update(c); crc = crc32(c, crc); } let n = 0; while (n < c.length) n += (await f.write(c, n, c.length - n)).bytesWritten; await slow(c.length); }
        if (o.fsync) await f.sync(); await f.close(); await rename(tmp, to);
      } catch (e) { await f.close().catch(() => {}); await rm(tmp, { force: true }); throw e; }
      return { size, sha256: sha.digest("hex"), crc };
    },
    async read(key) { const f = Bun.file(at(key)); return (await f.exists()) ? { body: f.stream(), size: f.size } : null; },
    async size(key) { return stat(at(key)).then((s) => s.size, () => null); },
    async del(key) { await rm(at(key), { force: true }); },
    async copy(from, to, how = "bytes") { await mkdir(dirname(at(to)), { recursive: true }); await rm(at(to), { force: true }); if (how === "link") await link(at(from), at(to)); else await copyFile(at(from), at(to), how === "reflink" ? constants.COPYFILE_FICLONE_FORCE : how === "ask" ? constants.COPYFILE_FICLONE : 0); },
    async left() { return walk().filter((n) => n.includes(".part-")).map((n) => `${n} (${statSync(at(n)).size} bytes)`); },
    async sweep() { let n = 0; for (const x of walk()) if (x.includes(".part-")) { await rm(at(x)); n++; } return n; },
  };
}

export function bucket(c: ReturnType<typeof s3>): Store {
  const unfinished = async () => { const x = await (await c.send("GET", "", { query: { uploads: "" } })).text(); return [...x.matchAll(/<Upload><Key>([^<]*)<\/Key><UploadId>([^<]*)/g)].map((m) => [m[1], m[2]]); };
  return {
    kind: "bucket",
    async write(key, body, o = {}) {
      const PARTS = o.part ?? PART, lanes = o.atOnce ?? 1, sha = createHash("sha256"), slow = waiter(o.pace); let size = 0, crc = 0, fill = 0, buf = new Uint8Array(PARTS), id = ""; const tags: string[] = [], open = new Set<Promise<void>>(), spare: Uint8Array[] = []; let bad: unknown;
      const flush = async (last: boolean) => {
        if (last && !id) { await c.put(key, buf.subarray(0, fill)); return; }
        id ||= await c.begin(key); const n = tags.push("") - 1, mine = buf, len = fill;
        const p = c.part(key, id, n + 1, mine.subarray(0, len)).then((t) => { tags[n] = t; spare.push(mine); }, (e) => { bad ??= e; }).finally(() => open.delete(p)); open.add(p);
        if (!last) { while (open.size >= lanes) await Promise.race(open); if (bad) throw bad; buf = spare.pop() ?? new Uint8Array(PARTS); fill = 0; }
      };
      try {
        for await (const x of body) { size += x.length; if (size > (o.limit ?? LIMIT)) throw new TooLarge(); if (o.facts !== false) { sha.update(x); crc = crc32(x, crc); } for (let n = 0; n < x.length; ) { const k = Math.min(PARTS - fill, x.length - n); buf.set(x.subarray(n, n + k), fill); fill += k; n += k; if (fill === PARTS) await flush(false); } await slow(x.length); }
        if (fill || !id) await flush(true); await Promise.all(open); if (bad) throw bad; if (id) await c.finish(key, id, tags);
      } catch (e) { await Promise.all(open); if (id) await c.abort(key, id).catch(() => {}); throw e; }
      return { size, sha256: sha.digest("hex"), crc };
    },
    async read(key) { const r = await c.get(key); return r ? { body: r.body!, size: +r.headers.get("content-length")! } : null; },
    size: (key) => c.head(key), del: (key) => c.del(key), copy: (from, to) => c.copy(from, to),
    async left() { return (await unfinished()).map(([k, id]) => `unfinished upload of ${k} (${id.slice(0, 8)}…)`); },
    async sweep() { const u = await unfinished(); for (const [k, id] of u) await c.abort(k, id); return u.length; },
  };
}
