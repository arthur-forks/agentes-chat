// More the server is asked for by the scripts outside: the record of an app's files in PostgreSQL (a row per path that
// names where the bytes are), the 7 days, and the product's own PostgreSQL file store. Throwaway.
import { SQL } from "bun";
import type { s3 } from "./s3";
import { zip } from "./zip";
import type { Store } from "./store";
const URL_ = "postgres://postgres:local-only@pg:5432/postgres"; let db: SQL | undefined; const sql = () => (db ??= new SQL(URL_, { max: 8 }));
const lanes = async <T>(xs: T[], n: number, f: (x: T) => Promise<unknown>) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < xs.length) await f(xs[i++]); })); };
const timed = async (f: () => Promise<unknown>) => { const t = performance.now(); const v = await f(); return { ms: performance.now() - t, v }; };
type D = { stores: Record<string, Store>; c: ReturnType<typeof s3>; now: () => Store };
export const ops = ({ stores, c, now }: D): Record<string, (q: URLSearchParams, r: Request) => Promise<unknown>> => ({
  // ---- a row per file
  tables: async () => { const s = sql(); await s`drop table if exists app_files`; await s`create table app_files (id bigint generated always as identity primary key, app int not null, path text collate "C" not null, key text not null, size bigint not null, sha256 text not null, deleted_at timestamptz)`; await s`create unique index app_files_path on app_files (app, path) where deleted_at is null`; await s`create index app_files_kept on app_files (deleted_at) where deleted_at is not null`; return "ok"; },
  // n rows with no bytes behind them, for what the record itself costs
  rows: async (q) => timed(async () => { await sql()`insert into app_files (app, path, key, size, sha256) select 1, 'clients/' || (i % 1000) || '/doc-' || i || '.pdf', 'apps/1/' || gen_random_uuid(), 100000 + i, encode(sha256(i::text::bytea), 'hex') from generate_series(1, ${+q.get("n")!}) i`; await sql()`vacuum analyze app_files`; }),
  analyze: async () => { await sql()`analyze app_files`; return "ok"; },
  rowsize: async () => (await sql()`select pg_total_relation_size('app_files')::float8 total, pg_relation_size('app_files')::float8 heap, count(*)::int n from app_files`)[0],
  // n small files, bytes and rows
  fill: async (q) => { const n = +q.get("n")!, size = +q.get("size")!, b = new Uint8Array(size).fill(9), st = now(), xs = Array.from({ length: n }, (_, i) => i); return timed(async () => { await lanes(xs, 16, (i) => st.write(`apps/2/${i % 100}/${i}`, (async function* () { yield b; })())); await sql()`insert into app_files (app, path, key, size, sha256) select 2, 'x/' || i, 'apps/2/' || (i % 100) || '/' || i, ${size}, '' from generate_series(0, ${n - 1}) i`; }); },
  mark: async (q) => timed(async () => (await sql()`update app_files set deleted_at = now() where app = ${+q.get("app")!} and deleted_at is null and path >= ${q.get("prefix")!} and path < ${q.get("prefix")! + "\uffff"}`).count),
  unmark: async (q) => timed(async () => (await sql()`update app_files f set deleted_at = null where app = ${+q.get("app")!} and deleted_at is not null and path >= ${q.get("prefix")!} and path < ${q.get("prefix")! + "\uffff"} and not exists (select 1 from app_files g where g.app = f.app and g.path = f.path and g.deleted_at is null)`).count),
  used: async (q) => timed(async () => (await sql()`select coalesce(sum(size), 0)::float8 used, count(*)::int n from app_files where app = ${+q.get("app")!} and deleted_at is null`)[0]),
  page: async (q) => timed(async () => (await sql()`select path, size from app_files where app = ${+q.get("app")!} and deleted_at is null and path > ${q.get("after")!} and path < ${q.get("prefix")! + "\uffff"} order by path limit 1000`).length),
  kept: async () => (await sql()`select count(*)::int n, coalesce(sum(size), 0)::float8 bytes from app_files where deleted_at is not null`)[0],
  // the 7 days are over: the bytes go, then the rows; how = one (a request a file) or many (1,000 a request, buckets only)
  purge: async (q) => { const keys = (await sql()`select key from app_files where deleted_at is not null and app = 2`).map((r: { key: string }) => r.key); const t = await timed(async () => { if (q.get("how") === "many") { for (let i = 0; i < keys.length; i += 1000) await c.delMany(keys.slice(i, i + 1000)); } else await lanes(keys, 16, (k) => now().del(k)); await sql()`delete from app_files where deleted_at is not null and app = 2`; }); return { ...t, n: keys.length }; },
  // the other way to keep a delete: the bytes moved to a place of their own, and back
  shift: async (q) => { const back = q.get("back") === "1", one = q.get("path"), n = +(q.get("n") ?? 0), st = now(), xs = one ? [one] : Array.from({ length: n }, (_, i) => `apps/2/${i % 100}/${i}`); return timed(() => lanes(xs, 16, async (k) => { const from = back ? "kept/" + k : k, to = back ? k : "kept/" + k; if (st.kind === "folder") { const { mkdir, rename } = await import("node:fs/promises"); await mkdir(`/data/files/${to.slice(0, to.lastIndexOf("/"))}`, { recursive: true }); await rename("/data/files/" + from, "/data/files/" + to); } else { await st.copy(from, to); await st.del(from); } })); },

  // ---- a zip of many tiny files, for the count of entries alone
  many: async (q) => { const n = +q.get("n")!, b = new Uint8Array(10).fill(65); return now().write(q.get("to")!, zip((function* () { for (let i = 0; i < n; i++) yield { name: `f/${i}.txt`, size: 10, open: async () => (async function* () { yield b; })() }; })(), { large: q.get("large") as "auto" }), { limit: 2 ** 30 }); },

  // ---- PostgreSQL as the store: the product's own, then pieces of 1 MiB in rows
  pgtables: async () => { const s = sql(); await s`create table if not exists blobs (key text primary key, org_id uuid, content_type text not null, size integer not null, content text not null, created_at timestamptz not null default now())`; await s`create table if not exists pieces (key text, n int, data bytea, primary key (key, n))`; await s`alter table pieces alter column data set storage external`; await s`truncate blobs, pieces`; await s`checkpoint`; return (await s`show server_version`)[0]; },
  pgput: async (q) => { const st = await product(), b = random(+q.get("mb")!); return timed(() => st.put(key(q.get("path")!), b, { contentType: "application/octet-stream" })); },
  pgget: async (q) => { const st = await product(); return timed(async () => (await st.get(key(q.get("path")!)))?.body.length ?? null); },
  pgstate: async () => (await sql()`select pg_total_relation_size('blobs')::float8 blobs, pg_total_relation_size('pieces')::float8 pieces, (select count(*)::int from blobs) blobs_n, (select count(distinct key)::int from pieces) pieces_n, (pg_current_wal_lsn() - '0/0'::pg_lsn)::float8 wal`)[0],
  pgbig: async (q) => { const n = +q.get("mb")!, b = random(1); return timed(async () => { await sql().begin(async (t: SQL) => { await t`delete from pieces where key = ${q.get("path")!}`; for (let i = 0; i < n; i++) await t`insert into pieces values (${q.get("path")!}, ${i}, ${b})`; }); }); },
  pgbigget: async (q) => timed(async () => { let n = 0; for (let i = 0; ; i++) { const [r] = await sql()`select data from pieces where key = ${q.get("path")!} and n = ${i}`; if (!r) return n; n += r.data.length; } }),
});
const key = (p: string) => `orgs/00000000-0000-4000-8000-000000000001/${p}`;
const random = (mb: number) => { const b = new Uint8Array(mb * 2 ** 20); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536)); return b; };
let own: Promise<{ put(k: string, b: Uint8Array, o: { contentType: string }): Promise<void>; get(k: string): Promise<{ body: Uint8Array } | null> }> | undefined;
const product = () => (own ??= (async () => { const { createDatabase } = await import("/app/packages/db/src/index.ts"), { createPostgresBlobStore } = await import("/app/packages/adapters/src/blob-postgres.ts"); return createPostgresBlobStore(createDatabase({ url: URL_, poolMax: 10 }).db); })());
