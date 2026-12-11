// Throwaway probe: the cost of N schemas (one role each) with ten tables each.
// Usage: bun probe-scale.ts <pglite|pg> <N>
import { rmSync } from "node:fs";
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import { type Db, median, openPg, openPglite, PG_URL, row, timed } from "./lib";

const engine = process.argv[2] ?? "pglite";
const N = Number(process.argv[3] ?? 1000);
const isPg = engine === "pg";
const dir = `${import.meta.dir}/data/pglite-${N}`;
const dbName = `scale_${N}`;
const url = (() => {
  const u = new URL(PG_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
})();
const role = (i: number) => `s${N}_app_${i}`;

async function fresh(): Promise<Db> {
  if (!isPg) {
    rmSync(dir, { recursive: true, force: true });
    return openPglite({}, dir);
  }
  const admin = await openPg();
  await admin.exec(`drop database if exists ${dbName}`);
  await admin.exec(`create database ${dbName}`);
  await admin.close();
  return openPg(url);
}
const reopen = () => (isPg ? openPg(url) : openPglite({}, dir));

let db = await fresh();
console.log(`engine: ${db.name}; schemas: ${N}; tables each: 10`);

const sizes = async (label: string) => {
  const [r] = await db.q(`select pg_database_size(current_database())::bigint as db,
    (select count(*) from pg_class)::int as classes, (select count(*) from pg_attribute)::int as attrs,
    (select count(*) from pg_namespace)::int as schemas, (select count(*) from pg_roles)::int as roles,
    pg_total_relation_size('pg_class')::bigint as c, pg_total_relation_size('pg_attribute')::bigint as a,
    pg_total_relation_size('pg_depend')::bigint as d, pg_total_relation_size('pg_type')::bigint as t`);
  const mb = (x: unknown) => `${(Number(x) / 1048576).toFixed(1)} MB`;
  row(label, `database ${mb(r.db)}`, `pg_class rows ${r.classes}`, `pg_attribute rows ${r.attrs}`, `schemas ${r.schemas}`, `roles ${r.roles}`);
  row(`${label}: catalog tables`, `pg_class ${mb(r.c)}`, `pg_attribute ${mb(r.a)}`, `pg_depend ${mb(r.d)}`, `pg_type ${mb(r.t)}`);
};
await sizes("before");

const schemaSql = (i: number) => {
  const r = role(i);
  const tables = Array.from(
    { length: 10 },
    (_, t) => `create table ${r}.t${t}(id uuid primary key, org_id uuid not null, data jsonb, created_at timestamptz default now());`,
  ).join("");
  return `do $$ begin create role ${r} nologin; exception when duplicate_object then null; end $$; create schema ${r} authorization ${r}; ${tables} create index on ${r}.t0 (created_at);`;
};
const BATCH = 25;
const marks: number[] = [];
const t0 = performance.now();
for (let i = 0; i < N; i += BATCH) {
  const b0 = performance.now();
  let text = "begin;";
  for (let j = i; j < Math.min(N, i + BATCH); j++) text += schemaSql(j);
  await db.exec(`${text}commit;`);
  marks.push((performance.now() - b0) / BATCH);
}
const total = performance.now() - t0;
row("creating them", `${(total / 1000).toFixed(1)} s in all`, `first batch ${marks[0].toFixed(1)} ms per schema`, `last batch ${marks[marks.length - 1].toFixed(1)} ms per schema`);
await sizes("after");

const ms = async (fn: () => Promise<unknown>) => (await timed(fn)).ms;
const report = async (label: string, fn: () => Promise<unknown>) => {
  const r = await timed(fn);
  row(label, r.error ? `failed after ${r.ms} ms: ${r.error}` : `${r.ms} ms`);
};
await report("one more schema with its ten tables", () => db.exec(`begin;${schemaSql(N)}commit;`));
{
  const xs: number[] = [];
  for (const i of [3, 97, 211, 499, 777].map((x) => x % N)) xs.push(await ms(() => db.q(`select count(*) from ${role(i)}.t0`)));
  row("first query on a table of a schema not touched yet (median of 5)", `${median(xs)} ms`);
  const ys: number[] = [];
  for (let k = 0; k < 5; k++) ys.push(await ms(() => db.q(`select count(*) from ${role(3 % N)}.t0`)));
  row("the same query again (median of 5)", `${median(ys)} ms`);
}
await report("insert one row", () => db.q(`insert into ${role(1 % N)}.t1(id, org_id, data) values (gen_random_uuid(), gen_random_uuid(), '{"a":1}')`));
await report("count information_schema.tables", () => db.q("select count(*) from information_schema.tables"));
await report("count pg_class", () => db.q("select count(*) from pg_class"));
await report("drop one schema with its tables", () => db.exec(`drop schema ${role(N)} cascade`));

if (isPg) {
  const xs: number[] = [];
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    const c = await openPg(url);
    await c.q(`select count(*) from ${role((k * 131) % N)}.t0`);
    xs.push(Math.round(performance.now() - t));
    await c.close();
  }
  row("a new connection and its first query (median of 5)", `${median(xs)} ms`);
} else {
  const rss0 = Math.round(process.memoryUsage().rss / 1048576);
  await report("close the database", () => db.close());
  const t = performance.now();
  db = await reopen();
  const opened = Math.round(performance.now() - t);
  const first = await ms(() => db.q(`select count(*) from ${role(131 % N)}.t0`));
  row("open the data directory again", `${opened} ms`, `first query ${first} ms`);
  row("process memory before closing", `${rss0} MB`, `after reopening ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  if (process.env.SKIP_PGDUMP) row("pg_dump, schema only", "skipped in this run");
  else {
    const r = await timed(async () => (await pgDump({ pg: db.raw, args: ["--schema-only"] })).size);
    row("pg_dump, schema only", r.error ? `failed after ${r.ms} ms: ${r.error}` : `${r.ms} ms; ${(Number(r.value) / 1048576).toFixed(1)} MB`);
  }
  {
    const r = await timed(async () => (await db.raw.dumpDataDir("none")).size);
    row("dump of the data directory", r.error ? `failed after ${r.ms} ms: ${r.error}` : `${r.ms} ms; ${(Number(r.value) / 1048576).toFixed(1)} MB`);
  }
}
await db.close();
console.log("done");
