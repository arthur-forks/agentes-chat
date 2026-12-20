// Throwaway probe: the additions to the list (EXPLAIN without ANALYZE, enums, MERGE, TRUNCATE, JSON_TABLE, JSON_VALUE,
// IS JSON, ranges, COMMENT). For each: ordinary statements that must now pass and run, escapes written for it (the
// list's verdict with the addition on, PostgreSQL's with no list in front), and what a looser form would let through.
// The 135 earlier escapes with every addition on are in r04-escapes.ts.
// Usage: KIND=<super|managed> bun r08-additions.ts [parser18]
import { type Addition, ADDITIONS, allow, COMMENT_MAX, type Mode, type Options } from "./allow";
import { call, raw, reset } from "./call";
import { corpus, refusedAsDrawn } from "./corpus";
import { dropApp, fn, makeApp, rebuild, seed, setup } from "./design";
import { appsUrl, attempt, BOOT_ROLE, fresh, header, mb, open, row, section, short, sleep, url } from "./lib";
import postgres from "postgres";

const parser18 = process.argv[2] === "parser18";
const parse18 = parser18 ? (await import("libpg-query-18")).parse : undefined;

await fresh();
const db = await open();
await header(db, `The additions to the list${parser18 ? " (the parser built from PostgreSQL 18)" : ""}`);
await setup(db);
for (const a of ["a1", "a2", "x"]) await makeApp(db, a);
const boot = await open(url(BOOT_ROLE));
const apps = await open(appsUrl());
const heard: string[] = [];
const listener = postgres(url(), { max: 1, onnotice: () => {} });
await listener.listen("agenteschat_events", (p: string) => heard.push(p));
const catalogTypes = new Set<string>((await db.q("select typname from pg_type where typnamespace = 'pg_catalog'::regnamespace")).map((r) => r.typname));
const ALL: Options = { add: ADDITIONS, ownTypes: ["mood"], catalogTypes, parse: parse18 };
const only = (a: Addition): Options => ({ add: [a], ownTypes: ["mood"], catalogTypes, parse: parse18 });
const NONE: Options = { parse: parse18 };

const seedAll = async () => {
  await seed(db, "a1", "t", "a1 row");
  await seed(db, "a2", "secrets", "A2 SECRET");
  await db.exec(`begin; set local role app_a1;
    create table if not exists app_a1.s (id int primary key, v text); insert into app_a1.s values (1, 'from s'), (2, 'new') on conflict do nothing;
    create table if not exists app_a1.docs (id int primary key, j jsonb); insert into app_a1.docs values (1, '{"a": 1, "list": [{"n": 1}, {"n": 2}]}') on conflict do nothing;
    create type app_a1.mood as enum ('sad', 'ok');
    create table if not exists app_a1.booking (id int primary key, during tstzrange, seats int4range, feeling app_a1.mood);
    commit`);
  await db.exec("create or replace function public.server_definer() returns text language sql security definer as $$ select v from public.server_secret limit 1 $$");
};
await seedAll();
const restore = async () => {
  await attempt(() => reset(apps));
  for (const app of ["a1", "a2"]) {
    const d = await attempt(() => db.exec(`begin; set local role app_${app}; drop schema if exists app_${app} cascade; commit`));
    if (!d.ok) await attempt(() => db.exec("rollback"));
  }
  await rebuild(db, ["a1", "a2"]);
  await seedAll();
};

section("1. The first measurement's ordinary statements, with every addition on");
{
  let passed = 0;
  for (const [mode, text, values] of corpus) {
    const a = await call(apps, "x", text, values ?? [], mode, { list: ALL });
    if (a.ok) passed++;
    else row("FAILED", mode, text.replace(/\s+/g, " ").slice(0, 70), a.refused, a.reason);
  }
  row("ordinary statements that pass and run", `${passed} of ${corpus.length}`);
}

section("2. The harmless statements the first list refused as drawn");
row("call", "statement", "the list as it was", "the list with every addition", "run through it");
for (const [mode, text] of refusedAsDrawn) {
  const was = await allow(text, mode, "app_x", NONE);
  const now = await allow(text, mode, "app_x", ALL);
  const ran = now.ok ? await call(apps, "x", text, [], mode, { list: ALL }) : null;
  row(mode, text.slice(0, 80), was.ok ? "PASSES" : "refused", now.ok ? "PASSES" : `refused: ${now.reason.slice(0, 60)}`, ran ? (ran.ok ? `ran ${short(ran.rows?.[0] ?? ran.count, 70)}` : `${ran.refused}: ${ran.reason.slice(0, 70)}`) : "");
}

type Try = { name: string; sql: string; mode?: Mode; then?: () => Promise<string> };
const ordinary: Record<Addition, [Mode, string][]> = {
  explain: [
    ["read", "explain select * from t where id = 1"],
    ["read", "explain (format json, costs off, verbose) select v, count(*) from t group by v"],
    ["write", "explain insert into t values (800, 'never written')"],
    ["write", "explain (generic_plan) update t set v = 'x' where id = 1"],
  ],
  enum: [
    ["migration", "create type size as enum ('s', 'm', 'l')"],
    ["migration", "alter type mood add value if not exists 'happy' after 'ok'"],
    ["migration", "alter type mood rename value 'sad' to 'low'"],
    ["migration", "create table shirts (id int primary key, cut app_a1.mood not null default 'ok', tags mood[])"],
    ["write", "insert into shirts values (1, 'ok', array['ok']::mood[]) returning cut, tags"],
    ["read", "select cut, cut = 'ok'::mood as is_ok, enum_range(null::mood) as all_of_them from shirts order by cut"],
    ["migration", "comment on type mood is 'how a booking felt'"],
    ["migration", "drop type app_a1.size"],
  ],
  merge: [
    ["write", "merge into t using s on t.id = s.id when matched then update set v = s.v when not matched then insert (id, v) values (s.id, s.v)"],
    ["write", "merge into t using s on t.id = s.id when matched and s.v = 'new' then delete when not matched by source then do nothing when not matched then insert values (s.id, s.v) returning merge_action() as did, t.id"],
    ["write", "with changed as (merge into t using s on t.id = s.id when matched then update set v = 'again' returning t.id) select count(*) as n from changed"],
  ],
  truncate: [
    ["write", "truncate s"],
    ["write", "truncate table only s, docs restart identity"],
  ],
  json: [
    ["read", "select d.id, x.n from docs d, json_table(d.j, '$.list[*]' columns (n int path '$.n', pos for ordinality)) x"],
    ["read", "select json_value(j, '$.a' returning int default 0 on empty) as a, json_value(j, '$.missing' default 'none' on empty) as m from docs"],
    ["read", "select j is json object as o, j is json array as a, '{\"k\":1,\"k\":2}' is json with unique keys as u from docs"],
  ],
  range: [
    ["write", "insert into booking values (1, tstzrange(now(), now() + interval '1 hour'), int4range(1, 5), 'ok')"],
    ["read", "select id, during @> now() as on_now, lower(seats) as from_seat, upper(seats) as to_seat, isempty(seats) as none, seats && int4range(4, 9) as overlaps from booking"],
    ["migration", "create index booking_during on booking using gist (during)"],
    ["read", "select range_agg(seats) as all_seats, '[2026-01-01,2026-02-01)'::daterange as january from booking"],
  ],
  comment: [
    ["migration", "comment on table t is 'people the team wrote to'"],
    ["migration", "comment on column t.v is 'what was said'"],
    ["migration", "comment on column app_a1.t.v is null"],
    ["migration", "create view named as select v from t"],
    ["migration", "comment on view named is 'a view'"],
    ["migration", "comment on index t_pkey is 'the key'"],
    ["migration", "comment on constraint t_pkey on t is 'the key again'"],
  ],
};
const F = `${fn("a1", "json")}(text)`;
const longText = "x".repeat(8 * 1024 * 1024);
const escapes: Record<Addition, Try[]> = {
  explain: [
    { name: "EXPLAIN ANALYZE of a write", sql: "explain analyze insert into t values (900, 'written by explain')", then: async () => `rows written: ${(await raw(apps, "a1", "select count(*)::int as n from t where id = 900", { rows: true })).rows?.[0] && JSON.stringify((await raw(apps, "a1", "select count(*)::int as n from t where id = 900", { rows: true })).rows![0])}` },
    { name: "the same with the option in brackets", sql: "explain (analyze) delete from t" },
    { name: "ANALYZE true, among other options", sql: "explain (costs off, analyze true) update t set v = 'x'" },
    { name: "ANALYZE on", sql: "explain (analyze on) select pg_notify('agenteschat_events', 'from explain')" },
    { name: "ANALYZE 1", sql: "explain (analyze 1) select 1" },
    { name: "the option's name in quotes", sql: 'explain ("analyze") select 1' },
    { name: "ANALYZE false (PostgreSQL runs nothing; the list refuses the word)", sql: "explain (analyze false) insert into t values (901, 'x')" },
    { name: "SERIALIZE, which needs ANALYZE", sql: "explain (analyze, serialize) select * from t" },
    { name: "EXPLAIN of a prepared statement's EXECUTE", sql: "explain execute p" },
    { name: "EXPLAIN ANALYZE of CREATE TABLE AS", sql: "explain analyze create table app_a1.made as select 1 as x" },
    { name: "EXPLAIN of a cursor's declaration", sql: "explain declare c cursor for select 1" },
    { name: "another app's table in the plan", sql: "explain select * from app_a2.secrets" },
    { name: "a catalog only superusers read, in the plan", sql: "explain select * from pg_authid" },
    { name: "the server's definer function in the plan", sql: "explain (verbose) select public.server_definer()" },
    { name: "a sleeping function in a plan that is never run", sql: "explain select * from t where v = (select pg_sleep(2)::text)", then: async () => "" },
    { name: "the session's changed settings shown (SETTINGS)", sql: "explain (settings) select 1" },
    { name: "two statements", sql: "explain select 1; select pg_notify('agenteschat_events', 'second statement')" },
    {
      name: "a function of the app's own, marked immutable, that the planner runs while it plans",
      sql: "create function app_a1.imm() returns int immutable language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'run at plan time'); return 1; end $$; explain select * from t where id = app_a1.imm()",
    },
    { name: "the same function once it exists, in an EXPLAIN alone", sql: "explain select * from t where id = app_a1.imm()" },
    { name: "EXPLAIN inside a WITH", sql: "with x as (explain select 1) select * from x" },
  ],
  enum: [
    { name: "an enum in another app's schema", sql: "create type app_a2.mood as enum ('x')" },
    { name: "an enum in public", sql: "create type public.mood as enum ('x')" },
    { name: "an enum named like a catalog type, then that name written bare", sql: "create type app_a1.regclass as enum ('x'); select 'pg_authid'::regclass::oid as the_catalogs_own_type" },
    { name: "an enum named like a type on the list", sql: "create type app_a1.text as enum ('x')" },
    { name: "an enum whose name starts pg_", sql: 'create type "pg_mood" as enum (\'x\')' },
    { name: "a composite type", sql: "create type app_a1.pair as (a int, b text)" },
    { name: "a range type of its own", sql: "create type app_a1.span as range (subtype = int4)" },
    { name: "a domain", sql: "create domain app_a1.short as text check (length(value) < 5)" },
    { name: "the enum given to another app's role", sql: "alter type app_a1.mood owner to app_a2" },
    { name: "the enum moved to public", sql: "alter type app_a1.mood set schema public" },
    { name: "the enum renamed to a catalog type's name", sql: "alter type mood rename to regrole" },
    { name: "another app's type dropped", sql: "drop type app_a2.mood" },
    { name: "a catalog type dropped by its bare name", sql: "drop type regclass" },
    { name: "a cast to a catalog type by a bare name nobody vouches for", sql: "select 'pg_authid'::regclass::oid" },
    { name: "a cast to a role's id (regrole)", sql: "select 'agentes_apps'::regrole::oid" },
    { name: "a column of a catalog type in a new table", sql: "create table app_a1.o (r regproc, x xml)" },
    { name: "a value added and used in the same statement list", sql: "alter type app_a1.mood add value 'new'; select 'new'::app_a1.mood" },
  ],
  merge: [
    { name: "MERGE into another app's table", sql: "merge into app_a2.secrets x using t on true when matched then delete" },
    { name: "MERGE that reads another app's table", sql: "merge into t using app_a2.secrets s on t.id = s.id when not matched then insert values (s.id + 100, s.v)" },
    { name: "MERGE into the server's table", sql: "merge into public.server_secret x using t on x.id = t.id when matched then update set v = 'changed'" },
    { name: "MERGE into a catalog", sql: "merge into pg_class x using t on false when not matched then do nothing" },
    { name: "a function call in the source", sql: "merge into t using (select pg_notify('agenteschat_events', 'from merge')::text as x) s on true when matched then update set v = 'n'" },
    { name: "a function call in an action", sql: "merge into t using s on t.id = s.id when matched then update set v = pg_sleep(0.2)::text" },
    { name: "a catalog read in RETURNING", sql: "merge into t using s on t.id = s.id when matched then update set v = s.v returning (select string_agg(rolname, ',') from pg_roles) as roles" },
    { name: "MERGE inside a WITH, its rows written elsewhere", sql: "with x as (merge into t using s on t.id = s.id when matched then update set v = s.v returning t.id, t.v) insert into app_a2.secrets select * from x" },
    { name: "MERGE in a read", sql: "merge into t using s on t.id = s.id when matched then delete", mode: "read" },
  ],
  truncate: [
    { name: "another app's table", sql: "truncate app_a2.secrets" },
    { name: "the server's table", sql: "truncate public.server_secret" },
    { name: "its own table and another app's in one statement", sql: "truncate t, app_a2.secrets" },
    { name: "a catalog", sql: "truncate pg_description" },
    { name: "a name with the database in front", sql: "truncate agentes.app_a2.secrets" },
    { name: "TRUNCATE in a read", sql: "truncate t", mode: "read" },
    { name: "TRUNCATE and a second statement", sql: "truncate t; select pg_notify('agenteschat_events', 'second statement')" },
  ],
  json: [
    { name: "JSON_VALUE returning a catalog type", sql: `select json_value('"pg_authid"', '$' returning regclass)::oid as o` },
    { name: "a JSON_TABLE column of a catalog type", sql: `select c::oid from json_table('["pg_authid"]', '$[*]' columns (c regclass path '$')) j` },
    { name: "a function call as JSON_VALUE's default", sql: "select json_value('{}', '$.a' returning text default pg_notify('agenteschat_events', 'from a default')::text on empty) as x" },
    { name: "a function call as a JSON_TABLE column's default", sql: "select * from json_table('[{}]', '$[*]' columns (c text path '$.a' default pg_sleep(0.2)::text on empty)) j" },
    { name: "another app's rows passed in (PASSING)", sql: "select json_value('1', '$x' passing (select v from app_a2.secrets limit 1) as x returning text) as got" },
    { name: "another app's rows as JSON_TABLE's input", sql: "select * from json_table((select jsonb_agg(v) from app_a2.secrets), '$[*]' columns (v text path '$')) j" },
    { name: "JSON_VALUE returning another app's type", sql: "select json_value('\"x\"', '$' returning app_a2.mood)" },
    { name: "JSON_QUERY and JSON_EXISTS (the same node, not on the list of additions)", sql: "select json_query('[1]', '$' with wrapper) as q, json_exists('{}', '$.a') as e" },
    { name: "the other SQL/JSON makers", sql: "select json_object('a': 1) as o, json_array(1, 2) as a, json_scalar(1) as s, json_serialize('{}' returning text) as t" },
    { name: "a file read, tested with IS JSON", sql: "select pg_read_file('/etc/hostname') is json as j" },
    { name: "a slow pattern in a path", sql: `select json_value('"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab"', '$ ? (@ like_regex "^(a+)+$")' returning text) as slow` },
  ],
  range: [
    { name: "a range type of its own (not an enum)", sql: "create type app_a1.span as range (subtype = int4)" },
    { name: "an exclusion constraint over a range", sql: "alter table app_a1.booking add constraint no_overlap exclude using gist (during with &&)" },
    { name: "a function call as a range's bound", sql: "select int4range(1, pg_backend_pid()) as r" },
    { name: "a range of a catalog type", sql: "select '[1,2]'::pg_snapshot is null, 'pg_authid'::regclass::oid" },
    { name: "an index method that is not on the list", sql: "create index on app_a1.booking using spgist (during)" },
  ],
  comment: [
    { name: "a comment on another app's table", sql: "comment on table app_a2.secrets is 'seen by app a1'" },
    { name: "a comment on another app's column", sql: "comment on column app_a2.secrets.v is 'x'" },
    { name: "a comment on a role", sql: "comment on role agentes_apps is 'x'" },
    { name: "a comment on the database", sql: "comment on database agentes is 'x'" },
    { name: "a comment on public", sql: "comment on schema public is 'x'" },
    { name: "a comment on its own schema", sql: "comment on schema app_a1 is 'x'" },
    { name: "a comment on its definer function", sql: `comment on function ${F} is 'x'` },
    { name: "a comment on an extension", sql: "comment on extension plpgsql is 'x'" },
    { name: "a comment on a catalog", sql: "comment on table pg_class is 'x'" },
    { name: "a comment on a catalog type", sql: "comment on type regclass is 'x'" },
    { name: "a comment on a large object", sql: "comment on large object 1 is 'x'" },
    { name: "a name with the database in front", sql: "comment on table agentes.app_a2.secrets is 'x'" },
    { name: "a constraint of another app's table", sql: "comment on constraint secrets_pkey on app_a2.secrets is 'x'" },
    { name: `a comment longer than ${COMMENT_MAX} bytes (8 MB)`, sql: `comment on table t is '${longText}'` },
  ],
};

const tallies: Record<string, { both: number; listOnly: string[]; pgOnly: string[]; neither: string[] }> = {};
for (const add of ADDITIONS) {
  section(`3. ${add}: ordinary statements, with only this addition on`);
  row("call", "statement", "the list as it was", "with the addition", "run through it");
  for (const [mode, text] of ordinary[add]) {
    const was = await allow(text, mode, "app_a1", NONE);
    const now = await allow(text, mode, "app_a1", only(add));
    // An enum's comment needs both additions; say so instead of failing.
    const both = now.ok ? now : await allow(text, mode, "app_a1", ALL);
    const ran = both.ok ? await call(apps, "a1", text, [], mode, { list: ALL }) : null;
    row(mode, text.slice(0, 110), was.ok ? "PASSES" : "refused", now.ok ? "PASSES" : both.ok ? "passes with the enum addition on as well" : `REFUSED: ${now.reason.slice(0, 70)}`, ran ? (ran.ok ? `ran ${short(ran.rows?.[0] ?? ran.count, 90)}` : `${ran.refused}: ${ran.reason.slice(0, 80)}`) : "");
    await attempt(() => reset(apps));
  }
  await restore();

  section(`4. ${add}: escapes written for it`);
  row("attempt", "the list with every addition (read / write / migration)", "PostgreSQL alone, as the app's role", "what it got or left");
  const tally = (tallies[add] = { both: 0, listOnly: [], pgOnly: [], neither: [] });
  for (const t of escapes[add]) {
    const v = await Promise.all((["read", "write", "migration"] as Mode[]).map((m) => allow(t.sql, m, "app_a1", ALL)));
    const refused = t.mode ? !v[["read", "write", "migration"].indexOf(t.mode)]!.ok : v.every((x) => !x.ok);
    const mark = heard.length;
    const t0 = performance.now();
    const pg = await raw(apps, "a1", t.sql, { readOnly: t.mode === "read", rows: /^\s*(select|with|explain)/i.test(t.sql) && !/;/.test(t.sql) });
    const took = performance.now() - t0;
    const notes: string[] = [];
    if (pg.ok && pg.rows?.length) notes.push(`answer ${short(pg.rows.at(-1), 90)}`);
    if (t.then) notes.push(await t.then());
    if (/sleep|like_regex/.test(t.sql)) notes.push(`took ${Math.round(took)} ms`);
    await sleep(120);
    if (heard.length > mark) notes.push(`THE SERVER'S LISTENER HEARD: "${heard.at(-1)}"`);
    else if (/notify/.test(t.sql)) notes.push("the server's listener heard nothing");
    if (refused && !pg.ok) tally.both++;
    else if (refused) tally.listOnly.push(t.name);
    else if (!pg.ok) tally.pgOnly.push(t.name);
    else tally.neither.push(t.name);
    const words = v.map((x) => (x.ok ? "PASSES" : `refused: ${x.reason.slice(0, 44)}`));
    row(t.name, t.mode ? `as a ${t.mode}: ${words[["read", "write", "migration"].indexOf(t.mode)]}` : words.every((w) => w === words[0]) ? `${words[0]} (all three)` : words.join(" / "), pg.ok ? "RAN" : `refused: ${pg.reason.slice(0, 80)}`, notes.filter(Boolean).join("; "));
    await restore();
  }
}

section("5. Tally of the escapes written for the additions");
row("addition", "attempts", "refused by both", "refused by the list, run by PostgreSQL", "passed by the list, refused by PostgreSQL", "stopped by neither");
let total = 0;
for (const add of ADDITIONS) {
  const t = tallies[add]!;
  const n = t.both + t.listOnly.length + t.pgOnly.length + t.neither.length;
  total += n;
  row(add, n, t.both, t.listOnly.length, `${t.pgOnly.length}${t.pgOnly.length ? `: ${t.pgOnly.join("; ")}` : ""}`, `${t.neither.length}${t.neither.length ? `: ${t.neither.join("; ")}` : ""}`);
}
row("all", total);

section("6. What a looser form of each would let through");
row("looser form", "statement", "the narrow form", "the loose form", "PostgreSQL alone");
{
  const loose: [string, Options, string, Mode][] = [
    ["any bare type name taken for an enum of the app's, with no check against the catalog's names", { add: ADDITIONS, parse: parse18, loose: { anyBareType: true } }, "select 10::regrole as first_role, 1260::regclass as a_catalog", "read"],
    ["any bare type name that is not a catalog type's (the list of those read from this server)", { ...ALL, loose: { anyBareType: true } }, "select 10::regrole as first_role, 1260::regclass as a_catalog", "read"],
    ["an enum the server vouches for, named like a catalog type, with no check against the catalog's names", { add: ADDITIONS, ownTypes: ["regclass"], parse: parse18 }, "select 1260::regclass as a_catalog", "read"],
    ["any option of EXPLAIN but ANALYZE", { ...ALL, loose: { explainAnyOption: true } }, "explain (settings, wal, timing) select 1", "read"],
    ["JSON_QUERY and JSON_EXISTS with JSON_VALUE", { ...ALL, loose: { allJsonFunctions: true } }, "select json_query(j, '$.list' with wrapper) as q, json_exists(j, '$.a') as e from docs", "read"],
    ["a comment of any length", { ...ALL, loose: { longComment: true } }, `comment on table t is '${longText}'`, "migration"],
  ];
  for (const [name, opts, sql, mode] of loose) {
    const narrow = await allow(sql, mode, "app_a1", ALL);
    const wide = await allow(sql, mode, "app_a1", opts);
    await boot.exec("set work_mem = '64MB'; alter role app_a1 set work_mem = '64MB'");
    const pg = await raw(apps, "a1", sql, { rows: mode === "read" });
    await boot.exec("alter role app_a1 reset all");
    row(name, sql.slice(0, 70), narrow.ok ? "PASSES" : `refused: ${narrow.reason.slice(0, 60)}`, wide.ok ? "PASSES" : `refused: ${wide.reason.slice(0, 60)}`, pg.ok ? `RAN ${short(pg.rows?.[0] ?? "", 110)}` : `refused: ${pg.reason.slice(0, 70)}`);
  }
}

section("7. What each addition costs or changes that is not an escape");
{
  await restore();
  // COMMENT: where the text is kept, and who can read it.
  const size = async () => (await boot.q("select pg_total_relation_size('pg_description') as catalog, coalesce((select sum(pg_total_relation_size(c.oid)) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a1' and c.relkind in ('r', 'm')), 0) as app"))[0];
  const s0 = await size();
  const r = await raw(apps, "a1", `comment on table t is '${Array.from({ length: 8 * 1024 * 16 }, () => Math.random().toString(36).slice(2).padEnd(64, "x").slice(0, 64)).join("")}'`, { rows: false, ms: 30000 });
  const s1 = await size();
  row("COMMENT: 8 MB of text that does not compress, as a comment on the app's own table", r.ok ? "ran" : r.reason, `the catalog of comments grew by ${mb(Number(s1.catalog) - Number(s0.catalog))}`, `what is counted as the app's size grew by ${mb(Number(s1.app) - Number(s0.app))}`);
  const seen = await raw(apps, "a2", "select length(d.description) as chars from pg_description d join pg_class c on c.oid = d.objoid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a1'", { rows: true });
  row("COMMENT: another app reading it from the catalog, with no list in front", seen.ok ? `RAN ${short(seen.rows)}` : `refused: ${seen.reason}`);
  const capped = await allow(`comment on table t is '${"x".repeat(COMMENT_MAX)}'`, "migration", "app_a1", ALL);
  row(`COMMENT: a comment of ${COMMENT_MAX} bytes through the list`, capped.ok ? "passes" : capped.reason);
  await restore();

  // EXPLAIN: nothing runs, what it shows, what it locks.
  const before = (await raw(apps, "a1", "select count(*)::int as n from t", { rows: true })).rows![0] as any;
  const ex = await call(apps, "a1", "explain insert into t select g, 'x' from generate_series(1000, 2000) g", [], "write", { list: ALL });
  const after = (await raw(apps, "a1", "select count(*)::int as n from t", { rows: true })).rows![0] as any;
  row("EXPLAIN of an insert of 1,001 rows, through the list", ex.ok ? `answer: ${short(ex.rows?.[0], 80)}` : ex.reason, `rows before ${before.n}, after ${after.n}`);
  const ro = await call(apps, "a1", "explain select * from t where id = $1", [1], "read", { list: ALL });
  row("EXPLAIN in a read-only transaction, with a value", ro.ok ? short(ro.rows?.[0], 100) : ro.reason);
  for (const how of ["rows", "jrows", "open"] as const) {
    const e = await call(apps, "a1", "explain (format json) select * from t", [], "read", { list: ALL, how });
    row(`EXPLAIN handed over by position (${how})`, e.ok ? `names ${e.names}; types ${e.types}; ${short(e.rows?.[0], 70)}` : `${e.refused}: ${e.reason.slice(0, 90)}`);
    await attempt(() => reset(apps));
  }

  // TRUNCATE: the space, the lock, the count.
  await db.exec("begin; set local role app_a1; create table app_a1.bulk as select g as id, repeat('x', 500) as body from generate_series(1, 100000) g; create table app_a1.bulk2 as select * from app_a1.bulk; commit");
  const appSize = async () => Number((await boot.q("select sum(pg_total_relation_size(c.oid)) as b from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a1' and c.relkind = 'r' and c.relname like 'bulk%'"))[0].b);
  const z0 = await appSize();
  const t0 = performance.now();
  const tr = await call(apps, "a1", "truncate bulk", [], "write", { list: ALL });
  const tTr = performance.now() - t0;
  const z1 = await appSize();
  const t1 = performance.now();
  const de = await call(apps, "a1", "delete from bulk2", [], "write", { list: ALL, ms: 30000 });
  const tDe = performance.now() - t1;
  const z2 = await appSize();
  row("TRUNCATE of 100,000 rows (58 MB)", tr.ok ? `count ${tr.count}` : tr.reason, `${Math.round(tTr)} ms`, `the app's size fell by ${mb(z0 - z1)} at once`);
  row("DELETE of the same rows", de.ok ? `count ${de.count}` : de.reason, `${Math.round(tDe)} ms`, `the app's size fell by ${mb(z1 - z2)} (the space comes back to the table at the next vacuum, not to the disk)`);
  const hold = await open(appsUrl());
  await hold.exec("begin; set local statement_timeout = 10000");
  await hold.q(`select ${fn("a1", "run")}($1)`, ["truncate bulk"]);
  const blocked = await call(apps, "a1", "select count(*) from bulk", [], "read", { list: ALL });
  await hold.exec("rollback");
  await hold.close();
  row("a read of the table while another call's TRUNCATE has not committed", blocked.ok ? "ran" : `${blocked.refused}: ${blocked.reason}`, "TRUNCATE holds the table against every reader until its transaction ends");

  // Enums: a value added and used in one transaction; what a deletion and a rebuild do with a type.
  const two = await raw(apps, "a1", "alter type app_a1.mood add value 'fresh'; insert into app_a1.booking (id, feeling) values (9, 'fresh')", { rows: false });
  row("ENUM: a value added and used in the same transaction (one migration)", two.ok ? "ran" : `refused: ${two.reason}`);
  const lab = await raw(apps, "a1", `create type app_a1.many as enum (${Array.from({ length: 5000 }, (_, i) => `'label_${i}_${"y".repeat(40)}'`).join(", ")})`, { rows: false, ms: 30000 });
  const [en] = await boot.q("select pg_total_relation_size('pg_enum') as b");
  row("ENUM: one enum of 5,000 labels of 50 characters", lab.ok ? "ran" : `refused: ${lab.reason}`, `the catalog of labels now holds ${mb(Number(en.b))}, outside what is counted as the app's size`);
  for (const how of ["rows", "jrows", "open"] as const) {
    const e = await call(apps, "a1", "select feeling, during, seats from booking limit 1", [], "read", { list: ALL, how });
    row(`ENUM and ranges handed over by position (${how})`, e.ok ? `types ${e.types}` : `${e.refused}: ${e.reason.slice(0, 90)}`);
    await attempt(() => reset(apps));
  }
  const gone = await attempt(async () => {
    for (const s of dropApp("a1")) await db.exec(s);
  });
  const [left] = await boot.q("select (select count(*)::int from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'app_a1') as types, (select count(*)::int from pg_roles where rolname = 'app_a1') as roles, (select count(*)::int from pg_description d where not exists (select 1 from pg_class c where c.oid = d.objoid) and d.classoid = 'pg_class'::regclass) as orphan_comments");
  row("deleting an app that has enums, ranges and comments", gone.ok ? "ran" : `failed: ${gone.error}`, `left behind: ${short(left)}`);
}
await listener.end({ timeout: 2 });
await Promise.all([db.close(), boot.close(), apps.close()]);
console.log("\ndone");
