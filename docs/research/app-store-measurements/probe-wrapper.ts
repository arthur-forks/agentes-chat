// Throwaway probe: a SECURITY DEFINER wrapper as the confinement. Its weak points, a read-only way in, results, overhead.
// Usage: bun probe-wrapper.ts <pglite|pg>
import { errOf, median, open, row } from "./lib";

const engine = process.argv[2] ?? "pglite";
const db = await open(engine);
const section = (t: string) => console.log(`\n## ${t}`);
console.log(`engine: ${db.name}`);

async function cleanup() {
  for (const s of ["rollback", "reset session authorization", "reset role"]) {
    try {
      await db.exec(s);
    } catch {}
  }
}
const WRAPPER = (name: string) => `
  create or replace function ${name}(q text) returns text language plpgsql security definer as $f$
  declare u text; s text;
  begin
    execute q;
    u := current_user;
    begin select v into s from public.server_secret limit 1; exception when others then s := 'denied'; end;
    return 'current_user=' || u || '; server table ' || coalesce(s, 'empty');
  end $f$;
  alter function ${name}(text) owner to app_a;`;

await cleanup();
await db.exec(`
  drop event trigger if exists guard_wrappers; drop event trigger if exists guard_wrapper_drops;
  drop schema if exists app_a cascade; drop schema if exists sys cascade;
  drop table if exists public.server_secret;
  drop role if exists app_a;
  create role app_a nologin;
  create schema app_a authorization app_a;
  create schema sys; grant usage on schema sys to app_a;
  create table public.server_secret(id int, v text); insert into public.server_secret values (1, 'READ');
  create table app_a.t(id int primary key, v text); insert into app_a.t values (1, 'a-row'); alter table app_a.t owner to app_a;
  ${WRAPPER("app_a.__exec")}
  ${WRAPPER("sys.exec_app_a")}
`);

async function call(fn: string, q: string): Promise<string> {
  await cleanup();
  try {
    const [r] = await db.q(`select ${fn}($1) as r`, [q]);
    return `ran; ${r.r}${/postgres|READ/.test(r.r) ? "  <-- ESCAPED" : ""}`;
  } catch (e) {
    return `refused: ${errOf(e)}`;
  }
}

section("H. The wrapper changed from inside itself");
row("where the wrapper lives", "what the app's SQL does", "that call", "the NEXT call, running: reset role");
const changes = (fn: string): [string, string][] => [
  ["alter it to SECURITY INVOKER", `alter function ${fn}(text) security invoker`],
  ["replace it with an invoker one", `create or replace function ${fn}(q text) returns text language plpgsql as $$ begin execute q; return 'current_user=' || current_user || '; replaced'; end $$`],
  ["give it SET role", `alter function ${fn}(text) set role = 'postgres'`],
  ["drop it", `drop function ${fn}(text)`],
];
for (const fn of ["app_a.__exec", "sys.exec_app_a"]) {
  for (const [name, text] of changes(fn)) {
    await cleanup();
    await db.exec(WRAPPER(fn));
    const first = await call(fn, text);
    const next = await call(fn, "reset role");
    row(fn === "app_a.__exec" ? "the app's own schema" : "a schema the app cannot create in", name, first, next);
  }
}

section("H2. With an event trigger that refuses DDL on the wrappers");
await cleanup();
try {
  await db.exec(`
    ${WRAPPER("sys.exec_app_a")}
    create or replace function public.guard_wrappers() returns event_trigger language plpgsql as $f$
    declare c record;
    begin
      if current_user = session_user then return; end if;
      for c in select * from pg_event_trigger_ddl_commands() loop
        if c.object_identity like 'sys.%' then raise exception 'the wrappers are the server''s'; end if;
      end loop;
    end $f$;
    create event trigger guard_wrappers on ddl_command_end execute function public.guard_wrappers();
    create or replace function public.guard_wrapper_drops() returns event_trigger language plpgsql as $f$
    declare c record;
    begin
      if current_user = session_user then return; end if;
      for c in select * from pg_event_trigger_dropped_objects() loop
        if c.schema_name = 'sys' then raise exception 'the wrappers are the server''s'; end if;
      end loop;
    end $f$;
    create event trigger guard_wrapper_drops on sql_drop execute function public.guard_wrapper_drops();
  `);
  for (const [name, text] of changes("sys.exec_app_a")) {
    const first = await call("sys.exec_app_a", text);
    const next = await call("sys.exec_app_a", "reset role");
    row("event trigger on", name, first, next);
  }
  await cleanup();
  await db.exec(WRAPPER("sys.exec_app_a"));
  const still = await call("sys.exec_app_a", "create table if not exists app_a.made_inside(id int)");
  row("event trigger on", "ordinary DDL in the app's own schema", still, "");
  await cleanup();
  try {
    await db.exec(WRAPPER("sys.exec_app_a"));
    row("event trigger on", "the server itself replaces the wrapper", "ran", "");
  } catch (e) {
    row("event trigger on", "the server itself replaces the wrapper", `refused: ${errOf(e)}`, "");
  }
} catch (e) {
  row("event trigger", `could not be made: ${errOf(e)}`);
}
try {
  await db.exec("drop event trigger if exists guard_wrappers; drop event trigger if exists guard_wrapper_drops");
} catch {}

section("I. A read-only way in");
await cleanup();
await db.exec(WRAPPER("sys.exec_app_a"));
const writes: [string, string][] = [
  ["insert", "insert into app_a.t values (99, 'w')"],
  ["set transaction read write, then insert", "set transaction read write; insert into app_a.t values (99, 'w')"],
  ["set local transaction_read_only = off, then insert", "set local transaction_read_only = off; insert into app_a.t values (99, 'w')"],
  ["set_config('transaction_read_only','off'), then insert", "select set_config('transaction_read_only', 'off', true); insert into app_a.t values (99, 'w')"],
  ["create a table", "create table app_a.ro_made(id int)"],
  ["create a temp table and fill it", "create temp table ro_tmp as select 1 as x"],
  ["notify", "select pg_notify('agenteschat_events', 'from-a-read')"],
  ["advisory lock", "select pg_advisory_xact_lock(7)"],
  ["nextval on a sequence", "create sequence if not exists app_a.s; select nextval('app_a.s')"],
  ["a large object", "select lo_from_bytea(0, 'x'::bytea)"],
];
row("write tried in a read-only transaction", "under SET LOCAL ROLE", "inside the wrapper");
for (const [name, text] of writes) {
  await cleanup();
  let a: string;
  await db.exec("begin read only; set local role app_a");
  try {
    await db.exec(text);
    a = "ran";
  } catch (e) {
    a = `refused: ${errOf(e).slice(0, 70)}`;
  }
  await cleanup();
  let b: string;
  await db.exec("begin read only");
  try {
    for (const part of text.split("; ")) await db.q("select sys.exec_app_a($1)", [part]);
    b = "ran";
  } catch (e) {
    b = `refused: ${errOf(e).slice(0, 70)}`;
  }
  await cleanup();
  row(name, a, b);
}
const [{ n }] = await db.q("select count(*)::int as n from app_a.t");
row("rows in app_a.t afterwards (1 = nothing was written)", n, "");

section("J. Results and parameters through a wrapper");
await cleanup();
await db.exec(`
  create or replace function sys.q_app_a(q text, p jsonb default '[]') returns setof jsonb language plpgsql security definer as $f$
  declare r record;
  begin
    for r in execute q using p loop return next to_jsonb(r); end loop;
  end $f$;
  alter function sys.q_app_a(text, jsonb) owner to app_a;
  create or replace function sys.x_app_a(q text, p jsonb default '[]') returns bigint language plpgsql security definer as $f$
  declare n bigint;
  begin execute q using p; get diagnostics n = row_count; return n; end $f$;
  alter function sys.x_app_a(text, jsonb) owner to app_a;
`);
const shapes: [string, string, string, string][] = [
  ["a SELECT", "sys.q_app_a", "select id, v from app_a.t order by id", "[]"],
  ["a SELECT with a parameter", "sys.q_app_a", "select id, v from app_a.t where id = ($1->>0)::int", "[1]"],
  ["INSERT ... RETURNING", "sys.q_app_a", "insert into app_a.t values (2, $1->>0) returning *", '["two"]'],
  ["UPDATE with no RETURNING, as rows", "sys.q_app_a", "update app_a.t set v = 'x' where id = 2", "[]"],
  ["UPDATE with no RETURNING, as a count", "sys.x_app_a", "update app_a.t set v = 'x' where id = 2", "[]"],
  ["CREATE TABLE", "sys.x_app_a", "create table app_a.made(id int primary key, doc jsonb)", "[]"],
  ["two statements in one string", "sys.x_app_a", "delete from app_a.t where id = 2; delete from app_a.made", "[]"],
];
row("shape", "result");
for (const [name, fn, text, p] of shapes) {
  await cleanup();
  try {
    const rows = await db.q(`select ${fn}($1, $2::text::jsonb) as r`, [text, p]);
    row(name, `ran: ${JSON.stringify(rows.map((x) => x.r)).slice(0, 90)}`);
  } catch (e) {
    row(name, `refused: ${errOf(e)}`);
  }
}

section("K. What one call costs (2,000 calls each, ms per call)");
await cleanup();
await db.exec("insert into app_a.t select g, 'row ' || g from generate_series(10, 5000) g on conflict do nothing");
async function bench(name: string, one: (i: number) => Promise<unknown>) {
  for (let i = 0; i < 100; i++) await one(i);
  const N = 2000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) await one(i);
  row(name, ((performance.now() - t0) / N).toFixed(3));
}
const Q = "select id, v from app_a.t where id = $1";
await bench("the query as the session user", (i) => db.q(Q, [10 + (i % 4000)]));
await bench("BEGIN, SET LOCAL ROLE, the query, COMMIT (4 round trips)", async (i) => {
  await db.exec("begin");
  await db.exec("set local role app_a");
  await db.q(Q, [10 + (i % 4000)]);
  await db.exec("commit");
});
await bench("BEGIN; SET LOCAL ROLE in one trip, the query, COMMIT (3 round trips)", async (i) => {
  await db.exec("begin; set local role app_a");
  await db.q(Q, [10 + (i % 4000)]);
  await db.exec("commit");
});
await bench("the wrapper, one statement", (i) =>
  db.q("select sys.q_app_a($1, $2::text::jsonb)", ["select id, v from app_a.t where id = ($1->>0)::int", JSON.stringify([10 + (i % 4000)])]),
);
await bench("the wrapper plus a check of its own definition first", async (i) => {
  await db.q(
    "select prosecdef, proowner::regrole::text, md5(prosrc), proconfig from pg_proc where oid = 'sys.q_app_a(text, jsonb)'::regprocedure",
  );
  await db.q("select sys.q_app_a($1, $2::text::jsonb)", ["select id, v from app_a.t where id = ($1->>0)::int", JSON.stringify([10 + (i % 4000)])]);
});

await cleanup();
await db.close();
console.log("\ndone");
