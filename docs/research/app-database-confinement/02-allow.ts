// Throwaway probe: the allow-list alone. What it lets through runs; what it costs; how values reach a statement.
// Usage: bun 02-allow.ts <pg|pglite>
import { allow, FUNCTIONS, type Mode, prepare, TYPES } from "./allow";
import { call } from "./call";
import { attempt, median, row, section } from "./lib";
import { open } from "./setup";

const engine = process.argv[2] ?? "pg";
const db = await open(engine, { apps: ["x"] });
console.log(`engine: ${engine}`);

section("1. Ordinary statements: each must pass the allow-list and run");
const bytes = new Uint8Array([0, 1, 2, 250, 251, 39, 92]);
const corpus: [Mode, string, unknown[]?][] = [
  ["migration", `create table contacts (id bigint generated always as identity primary key, name text not null, email text unique, phone varchar(32),
     tags text[] not null default '{}', meta jsonb not null default '{}', score numeric(10,2) default 0, active boolean not null default true, born date,
     created_at timestamptz not null default now(), key bytea, uid uuid not null default gen_random_uuid(),
     search tsvector generated always as (to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(email, ''))) stored, check (length(name) > 0))`],
  ["migration", "create table messages (id bigserial primary key, contact_id bigint not null references contacts(id) on delete cascade, body text, dir smallint not null, at timestamptz not null default now(), wa_id text, constraint messages_wa unique (wa_id))"],
  ["migration", "create index messages_by_contact on messages (contact_id, at desc)"],
  ["migration", "create index contacts_search on contacts using gin (search)"],
  ["migration", "create index contacts_meta on contacts using gin (meta jsonb_path_ops)"],
  ["migration", "create index contacts_lower_email on contacts (lower(email)) where active"],
  ["migration", "create unique index if not exists contacts_phone on contacts (phone) where phone is not null"],
  ["migration", "create view active_contacts as select id, name, email from contacts where active"],
  ["migration", "create or replace view contact_counts as select c.id, count(m.id) as n from contacts c left join messages m on m.contact_id = c.id group by c.id"],
  ["migration", "alter table contacts add column notes text, add column level int not null default 1"],
  ["migration", "alter table contacts alter column notes set default '', alter column level drop not null"],
  ["migration", "alter table contacts alter column level type bigint using level::bigint"],
  ["migration", "alter table contacts add constraint level_ok check (level >= 0)"],
  ["migration", "alter table contacts drop constraint level_ok"],
  ["migration", "alter table contacts rename column notes to remarks"],
  ["migration", "drop view contact_counts"],
  ["migration", "alter table messages rename to msgs"],
  ["migration", "alter index messages_by_contact rename to msgs_by_contact"],
  ["migration", "drop index contacts_lower_email"],
  ["migration", "alter table contacts drop column remarks"],
  ["migration", "create table sessions (k text primary key, v bytea not null, updated_at timestamptz not null default now())"],
  ["migration", "insert into contacts(name, email) values ('Ana Exemplo', 'ana@example.com')"],
  ["migration", "create table scratch (id int)"],
  ["migration", "drop table if exists scratch cascade"],
  ["write", "insert into contacts (name, email, tags, meta) values ($1, $2, $3, $4) returning id, uid", ["Bia d'Exemplo", "bia@example.com", "{a,b}", { k: 1 }]],
  ["write", "insert into sessions (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v, updated_at = now()", ["session:1", bytes]],
  ["read", "select v from sessions where k = $1", ["session:1"]],
  ["write", "update contacts set score = score + $2, meta = jsonb_set(meta, '{seen}', to_jsonb(now())) where id = $1 returning score", [1, 2.5]],
  ["write", "insert into msgs (contact_id, body, dir) select id, 'hello', 1 from contacts where active returning id"],
  ["write", "update msgs m set body = c.name from contacts c where c.id = m.contact_id"],
  ["write", "delete from sessions where updated_at < now() - interval '30 days'"],
  ["write", "delete from msgs using contacts c where c.id = msgs.contact_id and not c.active"],
  ["write", "select 1 from contacts where id = $1 for update", [1]],
  ["write", "with gone as (delete from msgs where body is null returning contact_id) update contacts set score = 0 where id in (select contact_id from gone)"],
  ["read", "with recent as (select contact_id, max(at) as last from msgs group by contact_id) select c.name, r.last from contacts c join recent r on r.contact_id = c.id order by r.last desc nulls last limit $1 offset $2", [10, 0]],
  ["read", "with recursive n(i) as (select 1 union all select i + 1 from n where i < 10) select sum(i) from n"],
  ["read", "select id, name, ts_rank(search, q) as rank from contacts, websearch_to_tsquery('simple', $1) q where search @@ q order by rank desc limit 20", ["ana"]],
  ["read", "select date_trunc('day', at) as day, count(*) filter (where dir = 1) as inbound, count(*) as total from msgs group by 1 order by 1"],
  ["read", "select c.*, (select count(*) from msgs m where m.contact_id = c.id) as n, row_number() over (partition by active order by created_at) from contacts c where email ilike $1 and (tags && $2 or meta @> $3)", ["%example.com", "{a}", { k: 1 }]],
  ["read", "select * from active_contacts where id = any($1::bigint[])", ["{1,2}"]],
  ["read", "select x.a, x.b from jsonb_to_recordset($1::jsonb) as x(a int, b text)", [[{ a: 1, b: "one" }]]],
  ["read", `select coalesce(meta->>'k', 'none'), meta #>> '{a,b}', tags[1], cardinality(tags), extract(epoch from created_at), created_at at time zone 'America/Sao_Paulo',
     substring(name from 1 for 3), trim(both ' ' from name), position('a' in name), name similar to 'A%', case when score > 10 then 'high' else 'low' end, nullif(email, ''),
     greatest(1, 2), cast(score as text), born + 1, interval '1 day' * 2, exists(select 1 from msgs), name in ('a','b'), score between 0 and 10, not active,
     name is distinct from email, array[1,2] || 3, (1, 2) = (1, 2), current_date, localtimestamp, name like 'a\\_%' escape '\\' from contacts`],
  ["read", "values (1, 'a'), (2, 'b')"],
  ["read", "select id from contacts union all select contact_id from msgs except select 0 order by 1"],
  ["read", "select app_x.contacts.name from app_x.contacts"],
  ["read", "select string_agg(name, ', ' order by name), array_agg(distinct active), percentile_cont(0.5) within group (order by score), jsonb_agg(jsonb_build_object('id', id)) from contacts"],
  ["read", 'select name collate "C" from contacts order by name collate "C"'],
  ["read", "select md5(name), encode(sha256(convert_to(name, 'UTF8')), 'hex'), length(key), encode(key, 'base64') from contacts"],
  ["read", "select g, w.total from generate_series(1, 3) g cross join lateral (select count(*) as total from msgs where dir = g) w"],
  ["read", "select name, sum(score) over w, lag(score) over w from contacts window w as (order by id rows between unbounded preceding and current row)"],
  ["read", "select active, count(*) from contacts group by rollup (active) having count(*) > 0"],
  ["read", "select uuidv7(), casefold('ÁB'), array_sort(array[2, 1])"],
];
let passed = 0;
for (const [mode, text, values] of corpus) {
  const a = await call(db, "x", text, values ?? [], mode);
  if (a.ok) passed++;
  else row("FAILED", mode, text.replace(/\s+/g, " ").slice(0, 70), a.refused, a.reason);
}
row("ordinary statements that pass and run", `${passed} of ${corpus.length}`);

section("2. Harmless things the list refuses as drawn (a choice to make, not a hole)");
for (const [mode, text] of [
  ["read", "select current_user"],
  ["read", "select * from json_table('[1]'::jsonb, '$[*]' columns (a int path '$')) j"],
  ["read", "select json_value(meta, '$.k') from contacts"],
  ["read", "select meta is json object from contacts"],
  ["read", "select * from contacts tablesample bernoulli (10)"],
  ["read", "explain select * from contacts"],
  ["read", "select '(1,2)'::point"],
  ["read", "select 5::money, '10.0.0.1'::inet, 'a'::citext"],
  ["read", "select int4range(1, 5)"],
  ["write", "merge into contacts c using (values (1)) v(id) on c.id = v.id when matched then update set score = 1"],
  ["write", "truncate sessions"],
  ["migration", "create table copy_of as select * from contacts"],
  ["migration", "create sequence counter"],
  ["migration", "create materialized view mv as select 1 as x"],
  ["migration", "create table part (id int, at date) partition by range (at)"],
  ["migration", "create type mood as enum ('a', 'b')"],
  ["migration", "comment on table contacts is 'people'"],
  ["migration", "alter table contacts add constraint no_overlap exclude using gist (name with =)"],
  ["migration", "create index concurrently on contacts (born)"],
] as [Mode, string][]) {
  const v = await allow(text, mode, "app_x");
  row(mode, text.slice(0, 80), v.ok ? "PASSES" : `refused: ${v.reason}`);
}

section("3. The lists against this server's catalog");
const have = new Set((await db.q("select distinct proname from pg_proc where pronamespace = 'pg_catalog'::regnamespace")).map((r) => r.proname));
row("functions on the list", FUNCTIONS.size, "not in this server's pg_catalog", [...FUNCTIONS].filter((f) => !have.has(f)).join(" ") || "none");
const overloads = await db.q("select proname, count(*)::int as n, bool_or(provolatile = 'v') as volatile, bool_or(prosecdef) as definer, bool_or(l.lanname not in ('internal', 'sql')) as other from pg_proc p join pg_language l on l.oid = p.prolang where pronamespace = 'pg_catalog'::regnamespace and proname = any($1) group by 1", [[...FUNCTIONS]]);
row("signatures behind those names", overloads.reduce((a, o) => a + o.n, 0), "names with a volatile signature", overloads.filter((o) => o.volatile).map((o) => o.proname).join(" "));
row("names with a signature that is a definer or not built in", overloads.filter((o) => o.definer || o.other).map((o) => o.proname).join(" ") || "none");
const types = new Set((await db.q("select typname from pg_type where typnamespace = 'pg_catalog'::regnamespace")).map((r) => r.typname));
const sugar = new Set("smallint integer bigint int decimal real boolean char serial serial4 serial8 bigserial smallserial".split(" "));
row("types on the list", TYPES.size, "neither in pg_catalog nor the parser's own words", [...TYPES].filter((t) => !types.has(t) && !sugar.has(t)).join(" ") || "none");
row("relations in pg_catalog whose name does not start with pg_", (await db.q("select count(*)::int as n from pg_class where relnamespace = 'pg_catalog'::regnamespace and relname !~ '^pg_'"))[0].n);

section("4. A function called with no call in the tree: a column that is a function of the row");
const rowFns = await db.q(`select distinct p.proname from pg_proc p where p.pronamespace = 'pg_catalog'::regnamespace and p.prokind = 'f' and p.pronargs >= 1
  and p.pronargs - p.pronargdefaults <= 1 and p.proargtypes[0] in ('record'::regtype, 'anyelement'::regtype, '"any"'::regtype, 'anycompatible'::regtype, 'anynonarray'::regtype, 'anycompatiblenonarray'::regtype) order by 1`);
const ran: string[] = [];
const not: string[] = [];
for (const { proname } of rowFns) {
  const v = await allow(`select c."${proname}" from contacts c limit 1`, "read", "app_x");
  const a = await call(db, "x", `select c."${proname}" from contacts c limit 1`, [], "read");
  (a.ok ? ran : not).push(`${proname}${v.ok ? "" : "(list refuses)"}`);
}
row("built-ins that take one row or one value of any type", rowFns.length);
row("ran when written as a column of the row, the allow-list passing it", ran.join(" ") || "none");
row("did not run that way", not.join(" ") || "none");

section("5. Values: written into the text as untyped literals, against the driver's own parameters");
const cases: [string, unknown[]][] = [
  ["select $1 as v", ["plain"]],
  ["select $1 || ' and more' as v", ["it's"]],
  ["select $1::int + 1 as v", [41]],
  ["select $1 + 1 as v", [41]],
  ["select id from contacts where id = $1", [1]],
  ["select id from contacts where active = $1 limit $2", [true, 1]],
  ["select id from contacts where name = $1", ["Ana Exemplo"]],
  ["select id from contacts where born is not distinct from $1", [null]],
  ["select $1::timestamptz as v", [new Date("2026-01-02T03:04:05.678Z")]],
  ["select $1::jsonb -> 'a' as v", [{ a: [1, "two", null], "q'q": "x\\y" }]],
  ["select octet_length($1::bytea) as n, encode($1::bytea, 'hex') as h", [bytes]],
  ["select $1::text[] as v", ["{a,\"b c\"}"]],
  ["select $1::numeric * 2 as v", ["12345678901234567890.123456789"]],
  ["select $1::bigint as v", ["9007199254740993"]],
  ["select $2 as b, $1 as a, $2 as again", ["first", "second"]],
  ["select 'ção $1 inside a string' as s, $1 as v", ["após"]],
  ["select $1 as v", ["a\\'; select pg_sleep(9); --"]],
  ["select $1 as v", ["$2 and $1 and $$ and ' and \" and ; and \n and \t"]],
  ["select length($1) as n", ["x".repeat(100000)]],
];
let same = 0;
for (const [text, values] of cases) {
  const mine = await call(db, "x", text, values, "read");
  const theirs = await attempt(() =>
    db.tx(async (t) => {
      await t.exec("set local role app_x; set local search_path = app_x");
      return t.q(`select to_jsonb(r) as r from (${text}) r`, values.map((v) => (v instanceof Uint8Array ? Buffer.from(v) : v)));
    }),
  );
  const a = JSON.stringify(mine.ok ? mine.rows : mine.reason);
  const b = JSON.stringify(theirs.ok ? theirs.value.map((r) => r.r) : theirs.error);
  if (a === b) same++;
  else row("DIFFERS", text.slice(0, 60), `as a literal: ${a.slice(0, 80)}`, `as the driver's parameter: ${b.slice(0, 80)}`);
}
row("statements with values that answer the same both ways", `${same} of ${cases.length}`);
for (const [name, text, values] of [
  ["a value that tries to end its string", "select $1 as v", ["x' || (select v from public.server_secret) || '"]],
  ["a zero byte in a value", "select $1 as v", ["a\u0000b"]],
  ["a $2 with no value", "select $2 as v", ["only one"]],
] as [string, string, unknown[]][]) {
  const a = await attempt(() => call(db, "x", text, values, "read"));
  row(name, JSON.stringify(a.ok ? a.value : a.error).slice(0, 150));
}

section("5b. The other way to pass values: PREPARE and EXECUTE inside the definer function, the text left as the app wrote it");
const prepFn = `apprt.x_prep`;
const made = await attempt(async () => {
  await db.exec(`grant create, usage on schema apprt to app_x`);
  await db.exec(`create or replace function ${prepFn}(q text, p text[], want_rows boolean) returns setof jsonb language plpgsql security definer
    set search_path = app_x, pg_temp set standard_conforming_strings = on as $f$
    declare r record; n bigint; a text;
    begin
      if exists (select 1 from pg_prepared_statements where name = '_q') then deallocate _q; end if;
      execute 'prepare _q as ' || q;
      select coalesce(string_agg(quote_nullable(v), ', ' order by i), '') into a from unnest(p) with ordinality u(v, i);
      if want_rows then
        for r in execute 'execute _q' || case when a = '' then '' else '(' || a || ')' end loop return next to_jsonb(r); end loop;
      else
        execute 'execute _q' || case when a = '' then '' else '(' || a || ')' end;
        get diagnostics n = row_count;
        return next to_jsonb(n);
      end if;
      deallocate _q;
    end $f$`);
  await db.exec(`revoke all on function ${prepFn}(text, text[], boolean) from public; alter function ${prepFn}(text, text[], boolean) owner to app_x`);
  await db.exec(`begin; set local role app_x; grant execute on function ${prepFn}(text, text[], boolean) to agentes_srv; commit`);
  await db.exec(`revoke create, usage on schema apprt from app_x`);
});
if (!made.ok) row("the function could not be made", made.error);
const asText = (v: unknown) => (v === null ? null : v instanceof Uint8Array ? `\\x${Buffer.from(v).toString("hex")}` : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v));
const viaPrepare = async (text: string, values: unknown[], mode: Mode, ms = 2000) => {
  const v = await allow(text, mode, "app_x");
  if (!v.ok) return { ok: false as const, reason: v.reason };
  const r = await attempt(() =>
    db.tx(async (t) => {
      await t.exec(`set local statement_timeout = ${ms}`);
      return (await t.q(`select ${prepFn}($1, $2::text[], $3) as r`, [text, values.map(asText), v.rows])).map((x) => x.r);
    }, mode === "read" ? "read only" : undefined),
  );
  return r.ok ? { ok: true as const, rows: r.value } : { ok: false as const, reason: r.error };
};
let same2 = 0;
for (const [text, values] of cases) {
  const mine = await viaPrepare(text, values, "read");
  const theirs = await call(db, "x", text, values, "read");
  const a = JSON.stringify(mine.ok ? mine.rows : mine.reason);
  const b = JSON.stringify(theirs.ok ? theirs.rows : theirs.reason);
  if (a === b) same2++;
  else row("DIFFERS", text.slice(0, 60), `through PREPARE: ${a.slice(0, 90)}`, `as a literal: ${b.slice(0, 90)}`);
}
row("statements that answer the same as with literals", `${same2} of ${cases.length}`);
row("a write, counted", JSON.stringify(await viaPrepare("update sessions set updated_at = now() where k = $1", ["session:1"], "write")));
row("a statement that fails, then the next call", JSON.stringify(await viaPrepare("select 1 / $1::int as v", [0], "read")).slice(0, 80), JSON.stringify(await viaPrepare("select $1::int as v", [7], "read")));
row("the prepared statement left on the session after a failure", (await db.q("select count(*)::int as n from pg_prepared_statements"))[0].n);

section("6. What the answer loses on the way back as JSON");
const back = await call(db, "x", "select 9007199254740993::bigint as big, 0.1::numeric + 0.2::numeric as num, '\\x0001ff'::bytea as bytes, '\\x0001ff'::text as text_that_looks_like_bytes, now()::timestamptz as at, 1 as a, 2 as a, 'NaN'::float8 as nan", [], "read");
row("as PostgreSQL wrote it", JSON.stringify(back.ok ? back.rows : back.reason));
const viaDriver = await attempt(() => db.q("select to_jsonb(r)::text as r from (select 9007199254740993::bigint as big) r"));
row("the bigint as JSON text, and after JSON.parse", viaDriver.ok ? `${viaDriver.value[0].r} -> ${JSON.stringify(JSON.parse(viaDriver.value[0].r))}` : viaDriver.error);

section("7. What the check costs (ms)");
const time = async (name: string, fn: () => Promise<unknown>, n = 2000) => {
  for (let i = 0; i < 50; i++) await fn();
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await fn();
    xs.push(performance.now() - t0);
  }
  row(name, `median ${median(xs).toFixed(3)}`, `99th ${[...xs].sort((a, b) => a - b)[Math.floor(n * 0.99)]!.toFixed(3)}`);
};
await time("check a primary-key lookup", () => allow("select v from sessions where k = $1", "read", "app_x"));
await time("check and write the value in (parsed twice)", () => prepare("select v from sessions where k = $1", ["session:1"], "read", "app_x"));
await time("check the long SELECT of section 1 (27 expressions)", () => allow(corpus.find((c) => c[1].includes("America/Sao_Paulo"))![1], "read", "app_x"));
await time("the whole call: check, transaction, limits, definer function", () => call(db, "x", "select v from sessions where k = $1", ["session:1"], "read"));
await time("the same statement as the server's own role, no check", () => db.q("select 1 as v where $1 = 'session:1'", ["session:1"]));
for (const kb of [16, 1024, 8192]) {
  const big = new Uint8Array(kb * 1024).fill(7);
  await time(`a write with a ${kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`} byte value: check alone`, () => prepare("insert into sessions (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v", ["big", big], "write", "app_x"), 10);
  await time(`a write with a ${kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`} byte value: the whole call`, () => call(db, "x", "insert into sessions (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v", ["big", big], "write", 30000), 10);
}

await time("through PREPARE: a primary-key lookup, the whole call", () => viaPrepare("select v from sessions where k = $1", ["session:1"], "read"));
for (const kb of [16, 1024, 8192]) {
  const big = new Uint8Array(kb * 1024).fill(7);
  await time(`through PREPARE: a write with a ${kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`} byte value, the whole call`, () => viaPrepare("insert into sessions (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v", ["big", big], "write", 30000), 10);
}

section("8. Hostile text handed to the parser, each in a process of its own");
for (const [kind, n] of [["parens", 1000], ["parens", 10000], ["parens", 100000], ["parens", 1000000], ["subselects", 1000], ["subselects", 20000], ["ors", 10000], ["ors", 200000], ["columns", 200000], ["long", 10_000_000], ["long", 100_000_000]] as const) {
  const p = Bun.spawnSync(["bun", "deep.ts", kind, String(n)], { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe", timeout: 120000 });
  const out = p.stdout.toString().trim();
  row(kind, n, out || `the process ended: exit ${p.exitCode}${p.signalCode ? ` ${p.signalCode}` : ""} ${p.stderr.toString().trim().split("\n").slice(-1)[0]?.slice(0, 110) ?? ""}`);
}
await db.close();
console.log("\ndone");
