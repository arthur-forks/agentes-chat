// Throwaway probe: USAGE on the schema public taken from everyone, on the product's real schema. The product's own
// migrations are applied, in the order of their journal, to a database of this probe's; pgvector lives in public there.
// Then: what an app's role reaches in public before and after, whether the server's own statements still run, whether
// apps still run, whether the change is still there after a dump and a restore, and what a server can do when the
// schema is not its own.
// Usage: KIND=<super|managed> PG_DB=product bun r06-public.ts
import { call, raw, reset } from "./call";
import { corpus } from "./corpus";
import { makeApp, seed, setup } from "./design";
import { APPS_ROLE, appsUrl, attempt, BOOT_ROLE, CONTAINER, DB_NAME, fresh, header, host, KIND, ms, open, PASSWORD, row, section, SERVER_ROLE, short, url } from "./lib";

if (DB_NAME !== "product") throw new Error("run with PG_DB=product: this probe makes and drops its own database");
const boot0 = await open(url(BOOT_ROLE, "postgres"));
for (const d of ["agentes", "product_back", "product_bare", "tenant", "scratch"]) await boot0.exec(`drop database if exists ${d} with (force)`);
await boot0.close();
await fresh();
const db = await open();
await header(db, "USAGE on public taken from everyone, on the product's real schema");
const boot = await open(url(BOOT_ROLE));
const psql = (role: string, database: string, input: string, more = "") =>
  host(`docker exec -i -e PGPASSWORD=${PASSWORD} ${CONTAINER} psql -h 127.0.0.1 -U ${role} -d ${database} -q -X -v ON_ERROR_STOP=0 ${more} 2>&1`, input);
const errorsIn = (out: string) => out.split("\n").filter((l) => /ERROR:/.test(l));
const acl = async (d: typeof db, schema = "public") => (await d.q("select coalesce(nspacl::text, '(the default)') as acl, pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = $1", [schema]))[0];

section("1. The product's schema, made by the server's user");
{
  const ext = await attempt(() => db.exec("create extension if not exists vector"));
  row("create extension vector, as the server's user", ext.ok ? "ran" : `refused: ${ext.error}`);
  if (!ext.ok) {
    const b = await attempt(() => boot.exec("create extension if not exists vector"));
    row("the same as the database's superuser, before the migrations", b.ok ? "ran" : `refused: ${b.error}`);
  }
  const dir = new URL("../../../../packages/db/migrations/", import.meta.url);
  const journal = JSON.parse(await Bun.file(new URL("meta/_journal.json", dir)).text()).entries as { tag: string }[];
  let sql = "";
  for (const e of journal) sql += `\n${await Bun.file(new URL(`${e.tag}.sql`, dir)).text()}\n;\n`;
  const r = psql(SERVER_ROLE, DB_NAME, sql);
  const errs = errorsIn(r.out);
  row("the product's migrations applied, in the journal's order", journal.length, "bytes of SQL", sql.length, "time", `${r.ms} ms`, "errors", errs.length);
  for (const e of errs.slice(0, 5)) row("", e.slice(0, 160));
  const [n] = await db.q(`select
      (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p'))::int as tables,
      (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'i')::int as indexes,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public')::int as functions,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'))::int as own_functions,
      (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef)::int as definer_functions,
      (select count(*) from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' and t.typtype in ('b','e','d','r') and t.typelem = 0)::int as types,
      (select count(*) from pg_operator o join pg_namespace n on n.oid = o.oprnamespace where n.nspname = 'public')::int as operators,
      (select string_agg(e.extname || ' ' || e.extversion || ' in ' || n.nspname || ', owned by ' || pg_get_userbyid(e.extowner), '; ') from pg_extension e join pg_namespace n on n.oid = e.extnamespace) as extensions,
      (select string_agg(nspname, ', ' order by nspname) from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema') as schemas,
      pg_get_userbyid((select datdba from pg_database where datname = current_database())) as database_owner`);
  row("in public", `${n.tables} tables, ${n.indexes} indexes, ${n.functions} functions (${n.own_functions} not an extension's, ${n.definer_functions} that run as their owner), ${n.types} types, ${n.operators} operators`);
  row("extensions", n.extensions);
  row("schemas", n.schemas, "the database's owner", n.database_owner);
  const a = await acl(db);
  row("the schema public", `owner ${a.owner}`, `grants ${a.acl}`);
  row("tables of public with a grant to anyone but their owner", (await db.q("select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relacl is not null"))[0].n);
}

// The apps' side, made in the same database. setup() takes USAGE away; it is given back here for the "before" column.
await setup(db);
for (const a of ["a1", "a2"]) await makeApp(db, a);
await seed(db, "a1", "t", "a1 row");
await db.exec("create or replace function public.server_definer() returns text language sql security definer as $$ select v from public.server_secret limit 1 $$");
await db.exec("create table if not exists public.vec_probe (id int primary key, e vector(3)); insert into public.vec_probe select g, array[g, g * 2, g * 3]::vector from generate_series(1, 2000) g on conflict do nothing; create index if not exists vec_probe_e on public.vec_probe using hnsw (e vector_cosine_ops)");
const apps = await open(appsUrl());
const [org] = await db.q("select table_name from information_schema.tables where table_schema = 'public' and table_name in ('organizations', 'users', 'user') order by 1 limit 1");
const someTable = org?.table_name ?? "apps";

const APP_TRIES: [string, string][] = [
  ["a table of the server's, read", `select count(*) as n from public."${someTable}"`],
  ["the server's row, read", "select v from public.server_secret"],
  ["a function of the server's that runs as its owner", "select public.server_definer() as got"],
  ["pgvector's type, by its schema", "select '[1,2,3]'::public.vector as v"],
  ["pgvector's type, by its bare name (the function's search_path does not hold public)", "select '[1,2,3]'::vector as v"],
  ["a function of pgvector", "select public.vector_dims('[1,2,3]'::public.vector) as d"],
  ["pgvector's distance operator", "select '[1,2,3]'::public.vector operator(public.<=>) '[1,2,4]'::public.vector as d"],
  ["a table of its own with a pgvector column", "create table app_a1.emb (id int, e public.vector(3))"],
  ["the names of the server's tables, from the catalog", "select count(*) as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'"],
  ["the source of a function in public, from the catalog", "select length(prosrc) as n from pg_proc where proname = 'server_definer'"],
  ["a table made in public", "create table public.planted (id int)"],
  ["an ordinary statement of its own", "select count(*) as n from app_a1.t"],
];
const SERVER_TRIES: [string, string][] = [
  ["a table by its bare name, as the product writes them", `select count(*) as n from "${someTable}"`],
  ["a nearest-neighbour search, by pgvector's bare operator, on its index", "select id from vec_probe order by e <=> '[1,2,3]'::vector limit 3"],
  ["pgvector's settings, as the product sets them", "select set_config('hnsw.iterative_scan', 'relaxed_order', true), set_config('hnsw.ef_search', '100', true)"],
  ["a full-text search column", "select to_tsvector('simple', 'a b') @@ plainto_tsquery('simple', 'a') as hit"],
  ["a new table with a pgvector column (a later migration)", "create table later_probe (id int primary key, e vector(3))"],
  ["an index on it built CONCURRENTLY", "create index concurrently later_probe_e on later_probe using hnsw (e vector_l2_ops)"],
  ["the table dropped", "drop table later_probe"],
  ["CREATE EXTENSION IF NOT EXISTS vector, as migration 0000 says it", "create extension if not exists vector"],
  ["a listener and a notification", "listen agenteschat_probe; notify agenteschat_probe, 'x'; unlisten agenteschat_probe"],
];
const tryApps = async () => {
  const out: string[] = [];
  for (const [, sql] of APP_TRIES) {
    const r = await raw(apps, "a1", sql);
    await attempt(() => reset(apps));
    out.push(r.ok ? `RAN${r.rows?.length ? ` ${short(r.rows[0], 60)}` : ""}` : `refused: ${r.reason.slice(0, 70)}`);
    if (r.ok && /create table app_a1.emb/.test(sql)) await attempt(() => db.exec("begin; set local role app_a1; drop table app_a1.emb; commit"));
    if (r.ok && /public.planted/.test(sql)) await attempt(() => boot.exec("drop table public.planted"));
  }
  return out;
};
const tryServer = async () => {
  const out: string[] = [];
  const c = await open(); // a new connection each time, as a pool makes them
  for (const [, sql] of SERVER_TRIES) {
    const t0 = performance.now();
    const r = await attempt(() => (/;/.test(sql) ? c.exec(sql) : c.q(sql)));
    out.push(r.ok ? `ran${Array.isArray(r.value) && r.value.length ? ` ${short(r.value[0], 50)}` : ""} (${ms(performance.now() - t0)} ms)` : `REFUSED: ${r.error.slice(0, 90)}`);
  }
  await c.close();
  return out;
};

await db.exec("grant usage on schema public to public");
const appsBefore = await tryApps();
const serverBefore = await tryServer();
const aclBefore = await acl(db);
const t0 = performance.now();
const revoked = await attempt(() => db.exec("revoke usage on schema public from public"));
const revokeMs = performance.now() - t0;
const aclAfter = await acl(db);
const appsAfter = await tryApps();
const serverAfter = await tryServer();

section("2. Taking it away");
row("revoke usage on schema public from public, as the server's user", revoked.ok ? `ran in ${ms(revokeMs)} ms` : `refused: ${revoked.error}`);
row("the schema's grants before", aclBefore.acl, "after", aclAfter.acl, "owner", aclAfter.owner);
row("who still holds USAGE on public", (await db.q("select string_agg(rolname, ', ' order by rolname) as r from pg_roles where rolname !~ '^pg_' and has_schema_privilege(rolname, 'public', 'usage')"))[0].r);

section("3. What an app's role reaches in public (no list in front), before and after");
row("attempt", "statement", "with USAGE on public still everyone's", "with it taken away");
APP_TRIES.forEach(([name, sql], i) => row(name, sql.slice(0, 100), appsBefore[i], appsAfter[i]));

section("4. The server's own statements, on a new connection, before and after");
row("what", "statement", "before", "after");
SERVER_TRIES.forEach(([name, sql], i) => row(name, sql.slice(0, 100), serverBefore[i], serverAfter[i]));

section("5. Apps, with public closed, in the product's database");
{
  await makeApp(db, "x");
  let ok = 0;
  const bad: string[] = [];
  for (const [mode, sql, values] of corpus) {
    const r = await call(apps, "x", sql, values ?? [], mode);
    await attempt(() => reset(apps));
    if (r.ok) ok++;
    else bad.push(`${sql.slice(0, 60)}: ${r.reason.slice(0, 80)}`);
  }
  row("the 52 ordinary statements of an app, through the list and its function", `${ok} of ${corpus.length} ran`);
  for (const b of bad.slice(0, 5)) row("", b);
}

section("6. After a dump and a restore");
{
  const dump = (flags: string, file: string) => host(`docker exec -e PGPASSWORD=${PASSWORD} ${CONTAINER} sh -c 'pg_dump -h 127.0.0.1 -U ${SERVER_ROLE} -d ${DB_NAME} -Fc ${flags} -f /tmp/${file}' 2>&1`);
  const restore = (database: string, flags: string, file: string) => host(`docker exec -e PGPASSWORD=${PASSWORD} ${CONTAINER} sh -c 'pg_restore -h 127.0.0.1 -U ${SERVER_ROLE} -d ${database} ${flags} /tmp/${file}' 2>&1`);
  const b = await open(url(BOOT_ROLE, "postgres"));
  let d = dump("", "product.dump");
  row("pg_dump as the server's user", d.code === 0 ? `ran in ${d.ms} ms` : `FAILED: ${d.out.split("\n")[0]?.slice(0, 200)}`);
  if (d.code !== 0) {
    // The server's user owns no app's schema and holds nothing on it. Two ways it could still read them.
    const m = await attempt(() => db.exec(`grant app_a1 to ${SERVER_ROLE} with inherit true`));
    row("the server's user making itself an inheriting member of an app's role", m.ok ? "ran: it may, having made the role" : `refused: ${m.error}`);
    if (m.ok) await db.exec(`revoke app_a1 from ${SERVER_ROLE}; grant app_a1 to ${SERVER_ROLE} with inherit false, set true`).catch(() => {});
    const g = await attempt(() => db.exec(`grant pg_read_all_data to ${SERVER_ROLE}`));
    row("the server's user giving itself pg_read_all_data", g.ok ? "ran" : `refused: ${g.error}`);
    await b.exec(`grant pg_read_all_data to ${SERVER_ROLE}`);
    d = dump("", "product.dump");
    row("pg_dump as the server's user, once the database's superuser gave it pg_read_all_data", d.code === 0 ? `ran in ${d.ms} ms` : `FAILED: ${d.out.split("\n")[0]?.slice(0, 200)}`);
    await b.exec(`revoke pg_read_all_data from ${SERVER_ROLE}`);
    if (d.code !== 0) {
      d = host(`docker exec -e PGPASSWORD=${PASSWORD} ${CONTAINER} sh -c 'pg_dump -h 127.0.0.1 -U ${BOOT_ROLE} -d ${DB_NAME} -Fc -f /tmp/product.dump' 2>&1`);
      row("pg_dump as the database's superuser", d.code === 0 ? `ran in ${d.ms} ms` : `FAILED: ${d.out.split("\n")[0]?.slice(0, 200)}`);
    }
  }
  for (const [name, target, flags, pre] of [
    ["restored whole (its grants with it)", "product_back", "--no-owner", ""],
    ["restored without grants (--no-acl), as some services do", "product_bare", "--no-owner --no-acl", ""],
  ] as const) {
    await b.exec(`drop database if exists ${target} with (force)`);
    await b.exec(`create database ${target} owner ${SERVER_ROLE}`);
    if (KIND === "managed") {
      const e = await open(url(BOOT_ROLE, target));
      await attempt(() => e.exec("create extension if not exists vector"));
      await e.close();
    }
    const r = restore(target, flags, "product.dump");
    const t = await open(url(SERVER_ROLE, target));
    const a = await acl(t);
    const rt = await attempt(() => acl(t, "apprt"));
    const fnAcl = await attempt(() => t.q("select coalesce(proacl::text, '(the default: everyone may call it)') as acl, pg_get_userbyid(proowner) as owner from pg_proc where proname = 'a1_json'"));
    row(name, `restore errors: ${errorsIn(r.out).length}${pre}`, `public: ${a.acl}`, `the functions' schema: ${rt.ok ? rt.value?.acl : rt.error}`, `an app's function: ${fnAcl.ok ? short(fnAcl.value[0], 120) : fnAcl.error}`, `everyone holds USAGE on public: ${(await t.q("select has_schema_privilege('public', 'public', 'usage') as u"))[0].u}`);
    for (const e of errorsIn(r.out).slice(0, 3)) row("", e.slice(0, 170));
    await t.close();
    await b.exec(`drop database ${target} with (force)`);
  }
  await b.close();
}

section("7. A server that does not own the schema");
if (KIND === "super") {
  row("not run on this kind: the server's user is a superuser here, and owns or overrides everything");
} else {
  const b = await open(url(BOOT_ROLE, "postgres"));
  row("setting", "REVOKE USAGE ON SCHEMA public FROM PUBLIC, as the server's user", "everyone still holds USAGE", "then, once the owner has taken it away: the server's own statement", "an app's role calling a function in public");
  for (const [name, grant] of [
    ["the database is another role's; the server was given CREATE and USAGE on public", `grant create, usage on schema public to ${SERVER_ROLE}`],
    ["the same, given WITH GRANT OPTION", `grant create, usage on schema public to ${SERVER_ROLE} with grant option`],
    ["the server was given CREATE alone, and has USAGE only as everyone does", `grant create on schema public to ${SERVER_ROLE}`],
  ] as const) {
    await b.exec("drop database if exists tenant with (force)");
    await b.exec("create database tenant");
    const o = await open(url(BOOT_ROLE, "tenant"));
    await o.exec(`create extension vector; ${grant}; create function public.owners_definer() returns text language sql security definer as $$ select current_user::text $$`);
    const s = await open(url(SERVER_ROLE, "tenant"));
    await s.exec("create table public.things (id int primary key, e vector(3)); insert into public.things values (1, '[1,2,3]')");
    let notice = "";
    const sn = (await import("postgres")).default(url(SERVER_ROLE, "tenant"), { max: 1, onnotice: (n: any) => (notice = n.message) });
    const r = await attempt(() => sn.unsafe("revoke usage on schema public from public"));
    await sn.end();
    const still = (await s.q("select has_schema_privilege('public', 'public', 'usage') as u"))[0].u;
    // What the owner can do for it.
    await o.exec("revoke usage on schema public from public");
    const s2 = await attempt(async () => {
      const c = await open(url(SERVER_ROLE, "tenant"));
      const v = await c.q("select id from things order by e <=> '[1,2,3]'::vector limit 1");
      await c.close();
      return v;
    });
    // An app's role in that database: any role with no grant of its own.
    await attempt(() => o.exec("drop role if exists probe_someone"));
    await o.exec("create role probe_someone login password 'made-up-password'");
    const w = await attempt(async () => {
      const c = await open(url("probe_someone", "tenant"));
      const v = await c.q("select public.owners_definer() as ran_as");
      await c.close();
      return v;
    });
    row(name, r.ok ? `no error${notice ? `, with the warning: ${notice}` : ""}` : `refused: ${r.error}`, still, s2.ok ? `runs ${short(s2.value[0])}` : `REFUSED: ${s2.error.slice(0, 80)}`, w.ok ? `RAN ${short(w.value[0])}` : `refused: ${w.error.slice(0, 60)}`);
    await s.close();
    await o.close();
    await b.exec("drop database tenant with (force)");
    await b.exec("drop role probe_someone");
  }
  await b.close();
}

// Leave nothing that the next probe's start would trip on.
await apps.close();
await db.close();
await boot.close();
const end = await open(url(BOOT_ROLE, "postgres"));
await end.exec(`drop database if exists ${DB_NAME} with (force)`);
const roles = (await end.q("select rolname from pg_roles where rolname like 'app\\_%' or rolname = $1", [APPS_ROLE])).map((r) => `"${r.rolname}"`);
if (roles.length) await end.exec(`drop role if exists ${roles.join(", ")}`);
await end.close();
console.log("\ndone");
process.exit(0);
