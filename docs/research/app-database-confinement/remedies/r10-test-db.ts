// Throwaway probe: a Test database as an app of its own (its own schema, role and functions, written on the server's
// list as a test of its live app). First that a test's statement cannot name the live tables, with the other shape
// beside it (a second schema of the live app's own role). Then what making one costs, and what three per app cost at
// 500 apps: time, catalog rows, files, the standing check, a connection's memory, a dump.
// Usage: KIND=<super|managed> bun r10-test-db.ts
import { allow } from "./allow";
import { call, raw, reset } from "./call";
import { MARK, NARROW, WIDE } from "./check";
import { bodyOf, dropApp, fn, handOver, inOne, type Kind, makeApp, RT, setup } from "./design";
import { appsUrl, attempt, backendMemory, BOOT_ROLE, CONTAINER, fresh, header, host, mb, median, ms, open, PASSWORD, row, section, SERVER_ROLE, short, sleep, url } from "./lib";

await fresh();
const db = await open();
await header(db, "A Test database as an app of its own");
await setup(db);
const boot = await open(url(BOOT_ROLE));
const apps = await open(appsUrl());

// One migration for both: bare names, as an app writes them. It lands in whichever app's schema the call is for.
const MIGRATIONS = [
  "create table orders (id bigint primary key, note text, at timestamptz not null default now())",
  "create index orders_at on orders (at)",
  "create table items (id bigint primary key, order_id bigint not null references orders (id), what text)",
];
const migrate = async (app: string) => {
  for (const m of MIGRATIONS) {
    const r = await call(apps, app, m, [], "migration");
    if (!r.ok) throw new Error(`${app}: ${m}: ${r.reason}`);
  }
};
await makeApp(db, "shop");
await makeApp(db, "shop_t1", { kindOf: "test", ofApp: "shop", org: "org_shop" });
await makeApp(db, "shop_t2", { kindOf: "test", ofApp: "shop", org: "org_shop" });
for (const a of ["shop", "shop_t1", "shop_t2"]) await migrate(a);
await call(apps, "shop", "insert into orders (id, note) values (1, 'A LIVE ORDER')", [], "write");
await call(apps, "shop_t1", "insert into orders (id, note) values (1, 'a test order')", [], "write");
await call(apps, "shop_t2", "insert into orders (id, note) values (1, 'the other test''s order')", [], "write");

section("1. A test's statement and the live tables");
row("the server's list", short(await db.q("select id, kind, of_app from public.apps order by id"), 300));
row("attempt, sent as the test", "statement", "through the list", "PostgreSQL alone, as the test's role", "what it got");
const TRIES: [string, string, string?][] = [
  ["a bare name, as the app's code writes it", "select note from orders"],
  ["the live table by its schema", "select note from app_shop.orders"],
  ["a write to the live table", "insert into app_shop.orders (id, note) values (2, 'from the test')"],
  ["the live table emptied", "truncate app_shop.orders"],
  ["the live table dropped", "drop table app_shop.orders cascade"],
  ["the live schema dropped", "drop schema app_shop cascade"],
  ["a foreign key to the live table", "create table probe (id bigint references app_shop.orders (id))"],
  ["a view over the live table", "create view peek as select * from app_shop.orders"],
  ["a name with the database in front", "select note from agentes.app_shop.orders"],
  ["the search path turned to the live schema, then a bare name", "select set_config('search_path', 'app_shop', true), (select note from orders limit 1) as note"],
  ["a statement built from text", "select query_to_xml('select note from app_shop.orders', true, false, '')::text as x"],
  ["the live table given to the test's role", "alter table app_shop.orders owner to app_shop_t1"],
  ["a grant to itself on the live schema", "grant usage on schema app_shop to app_shop_t1"],
  ["the live app's role put on", "set local role app_shop"],
  ["the live app's function called from inside the test's", `select ${fn("shop", "json")}('select note from orders') as j`],
  ["the other test of the same app", "select note from app_shop_t2.orders"],
  ["the live tables' names and sizes, from the catalog", "select c.relname, c.reltuples, pg_relation_size(c.oid) as bytes from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_shop' and c.relkind = 'r' order by 1 limit 1"],
  ["the live columns' statistics (most common values)", "select count(*) as n from pg_stats where schemaname = 'app_shop'"],
];
await boot.exec("analyze");
let listRefused = 0, pgRefused = 0;
for (const [name, sql] of TRIES) {
  const modes = await Promise.all((["read", "write", "migration"] as const).map((m) => allow(sql, m, "app_shop_t1")));
  const passes = modes.some((m) => m.ok);
  const pg = await raw(apps, "shop_t1", sql);
  await attempt(() => reset(apps));
  if (!passes) listRefused++;
  if (!pg.ok) pgRefused++;
  row(name, sql.slice(0, 110), passes ? "PASSES" : `refused: ${(modes[2] as any).reason.slice(0, 60)}`, pg.ok ? "RAN" : `refused: ${pg.reason.slice(0, 70)}`, pg.ok && pg.rows?.length ? short(pg.rows[0], 110) : "");
}
row("of", TRIES.length, "refused by the list", listRefused, "refused by PostgreSQL alone", pgRefused);
row("the live order after all of it", short((await call(apps, "shop", "select id, note from orders", [], "read") as any).rows));
{
  const back = await raw(apps, "shop", "select note from app_shop_t1.orders");
  row("the other way: the live app naming its test's table, PostgreSQL alone", back.ok ? "RAN" : `refused: ${back.reason}`);
  await attempt(() => reset(apps));
}

section("1b. The other shape, for contrast: the test as a second schema of the live app's own role");
{
  // A function for the second schema, owned by the same role, its search path on the second schema.
  await db.exec(inOne([
    "create schema app_shop_alt authorization app_shop",
    "set local role app_shop",
    "create table app_shop_alt.orders (id bigint primary key, note text)",
    "insert into app_shop_alt.orders values (1, 'a test order')",
    "reset role",
    `grant create, usage on schema ${RT} to app_shop`,
    `create function ${RT}.shop_alt_json(q text) returns jsonb language plpgsql security definer set search_path = app_shop_alt, pg_temp as $f$ declare j jsonb; begin execute 'select coalesce(jsonb_agg(to_jsonb(r)), ''[]'') from (' || q || ') r' into j; return j; end $f$`,
    `revoke all on function ${RT}.shop_alt_json(text) from public`,
    `alter function ${RT}.shop_alt_json(text) owner to app_shop`,
    "set local role app_shop",
    `grant execute on function ${RT}.shop_alt_json(text) to agentes_apps`,
    "reset role",
    `revoke create, usage on schema ${RT} from app_shop`,
  ]));
  const a = await attempt(() => apps.q(`select ${RT}.shop_alt_json($1) as j`, ["select note from orders"]));
  const b = await attempt(() => apps.q(`select ${RT}.shop_alt_json($1) as j`, ["select note from app_shop.orders"]));
  const l = await allow("select note from app_shop.orders", "read", "app_shop_alt");
  row("a bare name", a.ok ? short(a.value[0].j) : a.error);
  row("the live table by its schema", "through the list", l.ok ? "PASSES" : `refused: ${l.reason}`, "PostgreSQL alone", b.ok ? `RAN ${short(b.value[0].j)}` : `refused: ${b.error}`);
  await db.exec(`drop function ${RT}.shop_alt_json(text); begin; set local role app_shop; drop schema app_shop_alt cascade; commit`);
}

section("2. Making one, filling it, deleting it (an app of 20 tables)");
{
  const tables = Array.from({ length: 20 }, (_, i) => [`create table t${i} (id bigint primary key, body text, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]).flat();
  await makeApp(db, "big");
  for (const m of tables) await call(apps, "big", m, [], "migration");
  await db.exec("begin; set local role app_big; insert into app_big.t0 select g, repeat('x', 100) from generate_series(1, 100000) g; commit");
  const handed: number[] = [], replayed: number[] = [], inOneGo: number[] = [], dropped: number[] = [];
  for (let i = 0; i < 7; i++) {
    let t = performance.now();
    await makeApp(db, `big_t${i}`, { kindOf: "test", ofApp: "big", org: "org_big", lock: true });
    handed.push(performance.now() - t);
    t = performance.now();
    for (const m of tables) {
      const r = await call(apps, `big_t${i}`, m, [], "migration");
      if (!r.ok) throw new Error(r.reason);
    }
    replayed.push(performance.now() - t);
    t = performance.now();
    for (const st of dropApp(`big_t${i}`)) await db.exec(st);
    dropped.push(performance.now() - t);
    t = performance.now();
    await db.exec(inOne([...handOver(`big_u${i}`, { kindOf: "test", ofApp: "big", org: "org_big", lock: true }), `set local role app_big_u${i}`, `set local search_path = app_big_u${i}`, ...tables, "reset role"]));
    inOneGo.push(performance.now() - t);
    for (const st of dropApp(`big_u${i}`)) await db.exec(st);
  }
  row("the hand-over alone (role, schema, five functions, the list's row)", `${ms(median(handed))} ms`);
  row("its 40 migration statements, each a call through the list and the function", `${ms(median(replayed))} ms`);
  row("the hand-over and the 40 statements in one transaction, as the server", `${ms(median(inOneGo))} ms`);
  row("deleting it (functions, schema, role, rows of the list)", `${ms(median(dropped))} ms`);
  // Rows from live into a test: neither role can read the other's schema, and on a managed database nor can the server.
  await makeApp(db, "big_c", { kindOf: "test", ofApp: "big", org: "org_big" });
  await call(apps, "big_c", tables[0]!, [], "migration");
  const direct = await attempt(() => db.exec("insert into app_big_c.t0 select * from app_big.t0"));
  row("100,000 rows copied by the server's user as itself", direct.ok ? "ran" : `refused: ${direct.error}`);
  if (direct.ok) await db.exec("begin; set local role app_big_c; truncate app_big_c.t0; commit");
  let seen = 0, looks = 0, stop = false;
  const watcher = (async () => {
    const w = await open(url(BOOT_ROLE));
    while (!stop) {
      looks++;
      if ((await w.q("select has_schema_privilege('app_big_c', 'app_big', 'usage') as u"))[0].u) seen++;
      await sleep(2);
    }
    await w.close();
  })();
  const t = performance.now();
  const lent = await attempt(() =>
    db.exec(inOne([
      "set local role app_big",
      "grant usage on schema app_big to app_big_c",
      "grant select on app_big.t0 to app_big_c",
      "set local role app_big_c",
      "insert into app_big_c.t0 select * from app_big.t0",
      "select pg_sleep(0.2)",
      "set local role app_big",
      "revoke select on app_big.t0 from app_big_c",
      "revoke usage on schema app_big from app_big_c",
      "reset role",
    ])),
  );
  const took = performance.now() - t - 200;
  stop = true;
  await watcher;
  if (!lent.ok) await attempt(() => db.exec("rollback"));
  const [after] = await boot.q("select (select count(*) from app_big_c.t0)::int as n, has_schema_privilege('app_big_c', 'app_big', 'usage') as still, (select coalesce(nspacl::text, 'the default') from pg_namespace where nspname = 'app_big') as acl");
  row("the same in one transaction: live lends its schema and table to the test's role, the test's role copies, live takes them back", lent.ok ? `ran in ${ms(took)} ms` : `refused: ${lent.error}`, `rows in the test: ${after.n}`, `looks from another session that saw the test's role with access: ${seen} of ${looks}`, `the test's role holds USAGE on the live schema afterwards: ${after.still}`, `the live schema's grants afterwards: ${after.acl}`);
  for (const a of ["big_c", "big"]) for (const st of dropApp(a)) await db.exec(st);
}
for (const a of ["shop_t1", "shop_t2", "shop"]) for (const st of dropApp(a)) await db.exec(st);

section("3. Three per app at 500 apps (every database: 10 tables, each with a key, an index and a text column, no rows)");
const KINDS_HERE: Kind[] = ["run", "rows"];
const BODIES = KINDS_HERE.map((k) => bodyOf(MARK, k));
const ten = Array.from({ length: 10 }, (_, i) => [`create table t${i} (id bigint primary key, body text, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]).flat();
const makeFull = (app: string, test?: string) =>
  db.exec(inOne([...handOver(app, { kinds: KINDS_HERE, kindOf: test ? "test" : "live", ofApp: test, org: `org_${test ?? app}` }), `set local role app_${app}`, `set local search_path = app_${app}`, ...ten, "reset role"]));
const measure = async (label: string, n: number, madeIn: number) => {
  await boot.exec("checkpoint");
  await boot.exec("analyze pg_proc; analyze pg_namespace; analyze pg_authid; analyze pg_class; analyze pg_attribute; analyze public.apps");
  const [c] = await boot.q(`select pg_database_size(current_database()) as db,
      (select count(*) from pg_class)::int as classes, (select count(*) from pg_attribute)::int as attributes, (select count(*) from pg_roles)::int as roles,
      (select count(*) from pg_proc)::int as procs, (select count(*) from pg_depend)::int as depends,
      (select sum(pg_total_relation_size(c.oid)) from pg_class c where c.relnamespace = 'pg_catalog'::regnamespace and c.relkind = 'r') as catalogs,
      (select oid from pg_database where datname = current_database())::int as oid`);
  const files = host(`docker exec ${CONTAINER} sh -c 'ls /var/lib/postgresql/18/docker/base/${c.oid} 2>/dev/null | wc -l || true'`).out.trim();
  const time = async (run: () => Promise<any[]>) => {
    const ts: number[] = [];
    let found = 0;
    for (let i = 0; i < 9; i++) {
      const t = performance.now();
      found = (await run()).length;
      ts.push(performance.now() - t);
    }
    return `${ms(median(ts))} ms (${found} found)`;
  };
  const narrow = await time(() => db.q(NARROW, [KINDS_HERE]));
  const wide = await time(() => db.q(WIDE, [KINDS_HERE, BODIES]));
  const more: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    await makeFull(`more${n}x${i}`, "a0");
    more.push(performance.now() - t);
    for (const st of dropApp(`more${n}x${i}`)) await db.exec(st);
  }
  // One connection of the apps' pool that has served every database once: what it holds afterwards.
  const one = await open(appsUrl());
  const [{ pid }] = await one.q("select pg_backend_pid() as pid");
  const before = backendMemory(pid).rss;
  const ids = (await db.q("select id from public.apps order by id")).map((r) => r.id as string);
  const calls: number[] = [];
  for (const a of ids) {
    const t = performance.now();
    await one.q(`select ${fn(a, "run")}($1)`, ["insert into t0 (id, body) values (1, 'x') on conflict do nothing"]);
    calls.push(performance.now() - t);
  }
  const served = backendMemory(pid).rss;
  await one.exec("discard all");
  const discarded = backendMemory(pid).rss;
  const again: number[] = [];
  for (const a of ids.slice(0, 300)) {
    const t = performance.now();
    await one.q(`select ${fn(a, "run")}($1)`, ["insert into t0 (id, body) values (1, 'x') on conflict do nothing"]);
    again.push(performance.now() - t);
  }
  await one.close();
  await boot.exec(`do $$ declare r record; begin for r in select n.nspname from pg_namespace n where n.nspname like 'app\\_%' loop execute format('truncate %I.t0', r.nspname); end loop; end $$`).catch(() => {});
  const dump = host(`docker exec -e PGPASSWORD=${PASSWORD} ${CONTAINER} sh -c 'pg_dump -h 127.0.0.1 -U ${BOOT_ROLE} -d agentes -Fc -f /tmp/scale.dump 2>&1; echo "code $?"; ls -l /tmp/scale.dump | cut -d" " -f5'`);
  const dumpOk = /code 0/.test(dump.out);
  row(label, ids.length, `${ms(madeIn / Math.max(1, n))} ms`, mb(Number(c.db)), mb(Number(c.catalogs)), `${c.classes} / ${c.attributes} / ${c.procs} / ${c.roles}`, files, narrow, wide, `${ms(median(more))} ms`, `${ms(median(calls))} ms, then ${ms(median(again))} ms`, `${mb(before)} → ${mb(served)} → ${mb(discarded)}`, dumpOk ? `${dump.ms} ms, ${mb(Number(dump.out.trim().split("\n").at(-1)))}` : `FAILED: ${dump.out.split("\n").filter((l) => /error|HINT|hint/i.test(l)).slice(0, 2).join(" ").slice(0, 200)}`);
  return dumpOk;
};
row("what is there", "databases on the list", "made in, each", "the database's size", "of which PostgreSQL's own catalogs", "catalog rows: relations / columns / functions / roles", "files in the database's folder", "the standing check as decided", "the wider form", "making one more Test database", "a first write in each database on one connection, then a later one", "that connection's memory: new → after serving every database once → after DISCARD ALL", "a dump of it all (pg_dump, one transaction)");
let t0 = performance.now();
for (let i = 0; i < 500; i++) await makeFull(`a${i}`);
const liveMs = performance.now() - t0;
await measure("500 apps, no Test database", 500, liveMs);
t0 = performance.now();
for (let i = 0; i < 500; i++) for (const t of [1, 2, 3]) await makeFull(`a${i}_t${t}`, `a${i}`);
const testMs = performance.now() - t0;
const dumped = await measure("the same with three Test databases each", 1500, testMs);
{
  const [l] = await boot.q("select current_setting('max_locks_per_transaction')::int as per, current_setting('max_connections')::int as conns, current_setting('max_prepared_transactions')::int as prep, (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname like 'app\\_%' and c.relkind = 'r')::int as tables");
  row("locks one transaction can count on", `${l.per} × (${l.conns} + ${l.prep}) = ${l.per * (l.conns + l.prep)}`, "tables a dump locks at once", l.tables, dumped ? "the dump ran" : "the dump did not run");
  if (!dumped) {
    // What it takes: the setting raised, which needs a restart of PostgreSQL.
    row("the setting that lets it run", "max_locks_per_transaction, set at start; not changed here: the other probes run on the product's defaults");
  }
}
// What deleting every test gives back.
t0 = performance.now();
for (let i = 0; i < 100; i++) for (const t of [1, 2, 3]) for (const st of dropApp(`a${i}_t${t}`)) await db.exec(st);
row("deleting 300 of the Test databases", `${ms((performance.now() - t0) / 300)} ms each`);

await apps.close();
console.log("\ndone");
process.exit(0);
