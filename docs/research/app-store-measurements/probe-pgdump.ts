// Throwaway probe: how long PGlite's WASM pg_dump takes as schemas are added. Usage: bun probe-pgdump.ts <N> [disk]
import { rmSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
const N = Number(process.argv[2] ?? 2);
const dir = `${import.meta.dir}/data/pgdump-${N}`;
rmSync(dir, { recursive: true, force: true });
const pg = process.argv[3] === "disk" ? await PGlite.create(dir) : await PGlite.create();
for (let i = 0; i < N; i++) {
  let t = `create role d_${i} nologin; create schema d_${i} authorization d_${i};`;
  for (let k = 0; k < 10; k++) t += `create table d_${i}.t${k}(id uuid primary key, org_id uuid not null, data jsonb, created_at timestamptz default now());`;
  await pg.exec(t);
}
const t0 = performance.now();
const f = await pgDump({ pg, args: ["--schema-only"] });
console.log(`${N} schemas (${process.argv[3] ?? "memory"}) | pg_dump schema only | ${Math.round(performance.now() - t0)} ms | ${(f.size / 1024).toFixed(0)} KB | rss ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
await pg.close();
rmSync(dir, { recursive: true, force: true });
