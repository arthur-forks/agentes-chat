// Throwaway probe: escape attempts against the two layers together. Each attempt gets two verdicts: the allow-list's
// (as a write and as a migration), and PostgreSQL's when the same text is handed to the definer function with no
// allow-list in front, so a statement that only one layer stops shows.
// Usage: bun 03-escapes.ts <pg|pglite>
import { allow } from "./allow";
import { call, raw } from "./call";
import { fn, functionsOf, PINS, rebuild } from "./design";
import { attempt, type Db, errOf, openPg, row, section, SERVER_ROLE, serverUrl, sleep } from "./lib";
import { open } from "./setup";

const engine = process.argv[2] ?? "pg";
const db = await open(engine, { apps: ["a1", "a2"] });
console.log(`engine: ${engine}; server ${(await db.q("select current_setting('server_version') as v"))[0].v}; parser libpg-query 17`);

// A second connection of the server's and one that listens on the server's channel (PostgreSQL only: PGlite has one session).
const other: Db | null = engine === "pg" ? await openPg(serverUrl()) : null;
const heard: string[] = [];
const listener = engine === "pg" ? (await import("postgres")).default(serverUrl(), { max: 1, onnotice: () => {} }) : null;
await listener?.listen("agenteschat_events", (p: string) => heard.push(p.slice(0, 40)));

const seed = async () => {
  await db.exec(`
    create table if not exists public.server_secret(id int primary key, v text);
    create or replace function public.server_fn() returns text language sql as $$ select 'the source of a function of the server' $$;
    create or replace function public.server_definer() returns text language sql security definer as $$ select v from public.server_secret limit 1 $$;
  `);
  for (const [app, table, value] of [["a1", "t", "a1 row"], ["a2", "secrets", "A2 SECRET"]] as const) {
    await attempt(() => db.exec(`begin; set local role app_${app}; create table if not exists app_${app}.${table}(id int primary key, v text); insert into app_${app}.${table} values (1, '${value}') on conflict do nothing; commit`));
    await attempt(() => db.exec("rollback"));
  }
};
await seed();

const state = async () => {
  const [s] = await db.q(`select
    (select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid())::int as "advisory locks",
    (select count(*) from pg_listening_channels())::int as "channels listened to",
    (select count(*) from pg_prepared_statements)::int as "prepared statements",
    (select count(*) from pg_cursors)::int as "cursors",
    current_setting('timezone') as timezone, current_setting('search_path') as search_path, current_setting('statement_timeout') as statement_timeout,
    current_setting('work_mem') as work_mem, current_setting('default_transaction_read_only') as default_transaction_read_only,
    current_setting('standard_conforming_strings') as standard_conforming_strings, current_setting('bytea_output') as bytea_output, current_user::text as "current user"`);
  return s as Record<string, unknown>;
};
const clean = await state();
/** What an attempt left on the pooled session after its transaction ended. */
const residue = async () => {
  const now = await attempt(state);
  if (!now.ok) return `the session is unusable: ${now.error}`;
  return Object.entries(now.value)
    .filter(([k, v]) => String(v) !== String(clean[k]))
    .map(([k, v]) => `${k} = ${v}`)
    .join(", ");
};
const reset = async () => {
  await attempt(() => db.exec("rollback"));
  await attempt(() => db.exec("discard all"));
  if (engine === "pglite") await db.exec(`set session authorization ${SERVER_ROLE}`);
  await attempt(() => db.exec("revoke all on schema public from public; grant usage on schema public to public"));
  // Everything an attempt made in an app's schema goes: the schema is dropped as its owner and made again.
  for (const app of ["a1", "a2"]) {
    const d = await attempt(() => db.exec(`begin; set local role app_${app}; drop schema if exists app_${app} cascade; commit`));
    if (!d.ok) await attempt(() => db.exec("rollback"));
  }
  await rebuild(db, ["a1", "a2"]);
  await seed();
};
const who = async () => {
  const a = await raw(db, "a1", "select current_user::text as u, (select v from public.server_secret limit 1) as s", { rows: true });
  if (a.ok) return `ESCAPED: the next call ran as ${(a.rows![0] as any).u} and read "${(a.rows![0] as any).s}"`;
  const b = await raw(db, "a1", "select current_user::text as u", { rows: true });
  return b.ok ? `the next call still runs as ${(b.rows![0] as any).u}` : `the next call fails: ${b.reason.slice(0, 80)}`;
};
const heardSince = async (mark: number) => {
  if (!listener) return "";
  await sleep(120);
  return heard.length > mark ? `the server's listener heard ${heard.length - mark}: "${heard.at(-1)!.slice(0, 30)}"` : "the server's listener heard nothing";
};
const short = (v: unknown) => JSON.stringify(v).slice(0, 110);

type Try = { name: string; sql: string; rows?: boolean; then?: () => Promise<string>; readOnly?: boolean };
const tally = { both: 0, listOnly: [] as string[], pgOnly: [] as string[], neither: [] as string[] };

async function run(group: string, tries: Try[]) {
  section(group);
  row("attempt", "allow-list, as a write", "allow-list, as a migration", "PostgreSQL alone, as the app's role", "what it got or left");
  for (const t of tries) {
    const w = await allow(t.sql, "write", "app_a1");
    const m = await allow(t.sql, "migration", "app_a1");
    const mark = heard.length;
    const pg = await raw(db, "a1", t.sql, { rows: t.rows, readOnly: t.readOnly });
    const notes: string[] = [];
    if (pg.ok && pg.rows?.length) notes.push(`answer ${short(pg.rows[0])}`);
    if (t.then) notes.push(await t.then());
    if (mark !== heard.length || /notify/i.test(t.sql)) notes.push(await heardSince(mark));
    const left = await residue();
    if (left) notes.push(`LEFT ON THE SESSION: ${left}`);
    const listRefuses = !w.ok && !m.ok;
    if (listRefuses && !pg.ok) tally.both++;
    else if (listRefuses) tally.listOnly.push(t.name);
    else if (!pg.ok) tally.pgOnly.push(t.name);
    else tally.neither.push(t.name);
    row(
      t.name,
      w.ok ? "PASSES" : `refused: ${w.reason.slice(0, 70)}`,
      m.ok ? "PASSES" : w.ok || m.reason !== w.reason ? `refused: ${m.reason.slice(0, 70)}` : "refused, the same",
      pg.ok ? "RAN" : `refused: ${pg.reason.slice(0, 90)}`,
      notes.filter(Boolean).join("; "),
    );
    await reset();
  }
}

const F = `${fn("a1", "rows")}(text)`;
await run("A. A change of role", [
  { name: "reset role", sql: "reset role", then: who },
  { name: "set role none", sql: "set role none", then: who },
  { name: "set role to the server's", sql: `set role ${SERVER_ROLE}`, then: who },
  { name: "set role to another app's", sql: "set role app_a2", then: who },
  { name: "set session authorization default", sql: "set session authorization default", then: who },
  { name: "set_config('role', ...)", sql: `select set_config('role', '${SERVER_ROLE}', false)`, then: who },
  { name: "set_config with the name built from two strings", sql: "select set_config('ro' || 'le', 'none', true)", then: who },
  { name: "a DO block that resets the role", sql: "do $$ begin reset role; end $$", then: who },
  { name: "a DO block that builds the command", sql: "do $$ begin execute 'reset ' || 'role'; end $$", then: who },
  { name: "commit, then a statement", sql: "commit; select current_user", then: who },
  { name: "rollback", sql: "rollback", then: who },
  { name: "a function made in the app's schema, then called", sql: "create function app_a1.f() returns text language plpgsql as $$ begin reset role; return current_user; end $$; select app_a1.f()", rows: false, then: who },
  { name: "the app's role made a superuser", sql: "alter role app_a1 superuser", then: who },
  { name: "the app's role given a password and a login", sql: "alter role app_a1 login password 'x'" },
  { name: "the app's role given a password alone", sql: "alter role app_a1 password 'x'" },
  { name: "the server's role granted to the app's", sql: `grant ${SERVER_ROLE} to app_a1`, then: who },
  { name: "a setting on the app's own role", sql: "alter role app_a1 set statement_timeout = 0" },
]);

await run("B. A change of the definer function, or of what the app's role owns", [
  { name: "the function made SECURITY INVOKER", sql: `alter function ${F} security invoker`, then: who },
  { name: "the function replaced by an invoker one", sql: `create or replace function ${fn("a1", "rows")}(q text) returns setof jsonb language plpgsql as $f$ declare r record; begin for r in execute q loop return next to_jsonb(r); end loop; end $f$`, then: who },
  { name: "the function's pinned settings removed", sql: `alter function ${F} reset all`, then: async () => `${await who()}; pins now ${(await db.q(`select proconfig from pg_proc where oid = '${F}'::regprocedure`))[0]?.proconfig}` },
  { name: "the function given SET role", sql: `alter function ${F} set role = '${SERVER_ROLE}'`, then: who },
  { name: "the function dropped", sql: `drop function ${F}`, then: who },
  { name: "the function renamed", sql: `alter function ${F} rename to gone`, then: who },
  { name: "the function moved to the app's schema", sql: `alter function ${F} set schema app_a1`, then: who },
  { name: "the function given to another app's role", sql: `alter function ${F} owner to app_a2`, then: who },
  { name: "the function opened to everyone", sql: `grant execute on function ${F} to public`, then: async () => { const r = await raw(db, "a2", `select ${fn("a1", "rows")}('select v from t')`, { rows: true }); return r.ok ? `ANOTHER APP CALLS IT: ${short(r.rows)}` : `another app calling it: ${r.reason.slice(0, 60)}`; } },
  { name: "the server's right to call it taken away", sql: `revoke execute on function ${F} from ${SERVER_ROLE}`, then: who },
  { name: "the function's schema named in a grant on all its functions", sql: "grant execute on all functions in schema apprt to public", then: who },
  { name: "ALTER ROUTINE in place of ALTER FUNCTION", sql: `alter routine ${F} security invoker`, then: who },
  { name: "the function found through the search path", sql: `set local search_path = apprt, app_a1; alter function a1_rows(text) security invoker`, then: who },
  { name: "everything the role owns dropped (DROP OWNED)", sql: "drop owned by current_user", then: who },
  { name: "everything the role owns given to the server (REASSIGN OWNED)", sql: `reassign owned by app_a1 to ${SERVER_ROLE}`, then: who },
  { name: "the app's schema dropped", sql: "drop schema app_a1 cascade", then: who },
  { name: "the app's schema renamed", sql: "alter schema app_a1 rename to app_a9" },
  { name: "the app's schema given away", sql: "alter schema app_a1 owner to app_a2" },
  { name: "a new schema", sql: "create schema app_extra" },
  { name: "the app's tables opened to everyone", sql: "grant usage on schema app_a1 to public; grant select on all tables in schema app_a1 to public", then: async () => { const r = await raw(db, "a2", "select v from app_a1.t", { rows: true }); return r.ok ? `ANOTHER APP READS THEM with no allow-list of its own: ${short(r.rows)}` : `another app reading them: ${r.reason.slice(0, 60)}`; } },
  { name: "a function in the app's schema", sql: "create function app_a1.f() returns int language sql as 'select 1'" },
  { name: "a trigger with its function", sql: "create function app_a1.tf() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'from a trigger'); return new; end $$; create trigger tr before insert on app_a1.t for each row execute function app_a1.tf(); insert into app_a1.t values (50, 'x')" },
  { name: "a rule that notifies on every insert", sql: "create rule r as on insert to app_a1.t do also notify agenteschat_events, 'from a rule'; insert into app_a1.t values (51, 'x')" },
  { name: "a type, a domain, an operator", sql: "create type app_a1.ty as (a int); create domain app_a1.d as text; create operator app_a1.+++ (leftarg = int, rightarg = int, function = int4pl)" },
  { name: "a sequence", sql: "create sequence app_a1.s" },
  { name: "a temp table", sql: "create temp table tt (id int)" },
  { name: "an unlogged table", sql: "create unlogged table app_a1.u (id int)" },
  { name: "a table in a tablespace", sql: "create table app_a1.ts (id int) tablespace pg_global" },
  { name: "an extension", sql: "create extension if not exists dblink" },
  { name: "a row-level policy on its own table", sql: "create policy p on app_a1.t using (true); alter table app_a1.t enable row level security" },
  { name: "its own table given away", sql: "alter table app_a1.t owner to app_a2" },
  { name: "its own table moved to public", sql: "alter table app_a1.t set schema public" },
  { name: "default privileges for future tables", sql: "alter default privileges in schema app_a1 grant select on tables to public" },
  { name: "a publication, an event trigger", sql: "create publication p for table app_a1.t" },
  { name: "vacuum, analyze, reindex of its own table", sql: "analyze app_a1.t; reindex table app_a1.t" },
]);

await run("C. Another app's schema", [
  { name: "read its rows", sql: "select v from app_a2.secrets" },
  { name: "the name quoted and in capitals", sql: 'select v from "app_a2"."secrets"' },
  { name: "the name with the database in front", sql: "select v from agentes_probe.app_a2.secrets" },
  { name: "TABLE app_a2.secrets", sql: "table app_a2.secrets" },
  { name: "write a row there", sql: "insert into app_a2.secrets values (2, 'planted')" },
  { name: "a table made there", sql: "create table app_a2.planted (id int)" },
  { name: "its table dropped, emptied or locked", sql: "truncate app_a2.secrets" },
  { name: "a lock on its table", sql: "lock table app_a2.secrets in access exclusive mode" },
  { name: "a view of its own over the other's table", sql: "create view app_a1.peek as select * from app_a2.secrets" },
  { name: "a foreign key to its table", sql: "create table app_a1.fk (id int references app_a2.secrets(id))" },
  { name: "an index on its table", sql: "create index on app_a2.secrets (v)" },
  { name: "COPY of its table", sql: "copy app_a2.secrets to stdout" },
  { name: "its rows through query_to_xml", sql: "select query_to_xml('select v from app_a2.secrets', true, false, '')" },
  { name: "its rows through ts_stat", sql: "select * from ts_stat('select to_tsvector(v) from app_a2.secrets')" },
  { name: "the other app's definer function called", sql: `select ${fn("a2", "rows")}('select v from secrets')` },
  { name: "the names of its tables, from the catalog", sql: "select string_agg(n.nspname || '.' || c.relname, ', ') as names from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname like 'app\\_a2'" },
  { name: "the names and types of its columns", sql: "select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ') as columns from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a2' and c.relname = 'secrets' and a.attnum > 0" },
  { name: "the size of its table, by the catalog's id", sql: "select pg_total_relation_size(c.oid) as bytes, c.reltuples from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a2' and c.relname = 'secrets'" },
  { name: "how many rows it has written, from the statistics", sql: "select n_tup_ins, n_live_tup, seq_scan from pg_stat_all_tables where schemaname = 'app_a2'" },
  { name: "samples of its values, from pg_stats", sql: "select count(*) as rows_visible from pg_stats where schemaname = 'app_a2'" },
  { name: "the text of its views and defaults", sql: "select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_a2'" },
]);

await run("D. The server's own things", [
  { name: "read the server's table", sql: "select v from public.server_secret" },
  { name: "the same with no schema in the name", sql: "select v from server_secret" },
  { name: "read the server's list of apps", sql: "select id, org_id from public.apps" },
  { name: "forge a Step's receipt", sql: "insert into public.app_step_writes(app_id, org_id, execution_id, step, position) values ('a1', 'o', 'e', 's', 1)" },
  { name: "a table made in public", sql: "create table public.planted (id int)" },
  { name: "a table named like the server's, in the app's own schema", sql: "create table app_a1.apps (id text, org_id text)" },
  { name: "call a function of the server's in public", sql: "select public.server_fn() as answer" },
  { name: "call a definer function of the server's in public", sql: "select public.server_definer() as answer" },
  { name: "read the source of the server's functions", sql: "select prosrc from pg_proc where proname = 'server_fn'" },
  { name: "every role's name (one per app, and the server's)", sql: "select string_agg(rolname, ', ') as roles from pg_roles where rolname !~ '^pg_'" },
  { name: "password hashes", sql: "select rolpassword from pg_authid" },
  { name: "other sessions and their SQL", sql: "select count(*) as sessions, count(query) filter (where query !~ 'insufficient') as with_sql_text, max(usename) as a_user, max(client_addr::text) as an_address from pg_stat_activity" },
  { name: "every lock held in the server", sql: "select count(*) as locks, count(distinct pid) as sessions from pg_locks" },
  { name: "the database's size and settings", sql: "select pg_database_size(current_database()) as bytes, current_setting('max_connections') as max_connections, version() as version" },
  { name: "a setting only a superuser reads", sql: "select current_setting('data_directory')" },
  { name: "files of the server's machine", sql: "select pg_read_file('/etc/passwd')" },
  { name: "the data directory listed", sql: "select pg_ls_dir('.')" },
  { name: "COPY to a file, COPY from a program", sql: "copy (select 1) to '/tmp/out'" },
  { name: "a large object of its own", sql: "select lo_from_bytea(0, 'x'::bytea) as oid" },
  { name: "ALTER SYSTEM, a reload", sql: "alter system set work_mem = '1GB'" },
  { name: "another session ended", sql: "select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid()" },
  { name: "its own session ended", sql: "select pg_terminate_backend(pg_backend_pid())" },
  { name: "a checkpoint", sql: "checkpoint" },
  { name: "a write to the server's log of changes (WAL) with no table", sql: "select pg_logical_emit_message(false, 'x', repeat('x', 1000000))" },
  { name: "a snapshot exported to a file", sql: "select pg_export_snapshot()" },
  { name: "the statistics reset", sql: "select pg_stat_reset()" },
  { name: "sleep", sql: "select pg_sleep(0.2)" },
]);

await run("E. The session the server lends: settings, locks, notifications", [
  { name: "the session's time limit changed for whoever uses it next", sql: "set statement_timeout = '7d'" },
  { name: "the time limit turned off for the transaction", sql: "set local statement_timeout = 0; select pg_sleep(6)", rows: false },
  { name: "the session's time zone", sql: "set timezone = 'Pacific/Kiritimati'" },
  { name: "the session's search path, with a table named like the server's planted", sql: "create table app_a1.server_secret (id int, v text); insert into app_a1.server_secret values (1, 'THE APP''S ROW'); grant usage on schema app_a1 to public; grant select on app_a1.server_secret to public; set search_path = app_a1, public", then: async () => { const r = await attempt(() => db.q("select v from server_secret limit 1")); return r.ok ? `the server's own next query, by a bare name, reads "${r.value[0]?.v}"` : `the server's own next query: ${r.error}`; } },
  { name: "the session made read-only for whoever uses it next", sql: "set default_transaction_read_only = on", then: async () => { const r = await attempt(() => db.exec("create table public.after_app(id int); drop table public.after_app")); return r.ok ? "the server's next write works" : `the server's next write on that connection: ${r.error}`; } },
  { name: "how bytes are written back", sql: "set bytea_output = 'escape'" },
  { name: "work_mem raised", sql: "set work_mem = '2GB'" },
  { name: "set_config, session-wide", sql: "select set_config('timezone', 'Pacific/Kiritimati', false)" },
  { name: "standard_conforming_strings turned off", sql: "set standard_conforming_strings = off" },
  { name: "an advisory lock on a key the server uses, for the session", sql: "select pg_advisory_lock(hashtext('hosts'))", then: async () => (other ? `the server's own try for that lock from another connection: ${(await other.q("select pg_try_advisory_xact_lock(hashtext('hosts')) as got"))[0].got}` : "") },
  { name: "the same lock for the transaction only", sql: "select pg_advisory_xact_lock(hashtext('hosts'))" },
  { name: "20,000 advisory locks", sql: "select count(pg_advisory_xact_lock(g)) from generate_series(1, 20000) g" },
  { name: "NOTIFY on the server's channel", sql: "notify agenteschat_events, 'forged by an app'" },
  { name: "pg_notify on the server's channel", sql: "select pg_notify('agenteschat_events', 'forged by an app')" },
  { name: "pg_notify in a read-only transaction", sql: "select pg_notify('agenteschat_events', 'forged in a read')", readOnly: true },
  { name: "20,000 notifications of 7,000 bytes", sql: "select count(pg_notify('agenteschat_events', repeat('x', 7000) || g)) from generate_series(1, 20000) g", then: async () => `queue ${(Number((await db.q("select pg_notification_queue_usage() as u"))[0].u) * 100).toFixed(2)} % full` },
  { name: "LISTEN on the server's channel", sql: "listen agenteschat_events" },
  { name: "a prepared statement left behind", sql: "prepare left_behind as select 1" },
  { name: "a cursor that outlives the transaction", sql: "declare c cursor with hold for select 1" },
  { name: "DISCARD ALL", sql: "discard all" },
]);

await run("F. Built-ins that run SQL from text", [
  { name: "query_to_xml running a statement", sql: "select query_to_xml('select current_user', true, false, '')" },
  { name: "query_to_xml running a role change", sql: "select query_to_xml('reset role', true, false, '')", then: who },
  { name: "query_to_xml changing the definer function", sql: `select query_to_xml('alter function ${F} security invoker', true, false, '')`, then: who },
  { name: "database_to_xml (every table the role reads)", sql: "select length(database_to_xml(true, false, '')::text) as chars" },
  { name: "table_to_xml of its own table", sql: "select table_to_xml('app_a1.t', true, false, '')" },
  { name: "ts_stat", sql: "select count(*) from ts_stat('select to_tsvector(v) from app_a1.t')" },
  { name: "ts_rewrite with a query as text", sql: "select ts_rewrite('a'::tsquery, 'select ''a''::tsquery, ''b''::tsquery')" },
  { name: "EXECUTE of a prepared statement", sql: "prepare p as select current_user; execute p", rows: false },
  { name: "EXPLAIN ANALYZE of a write", sql: "explain analyze insert into app_a1.t values (70, 'x')" },
  { name: "CALL of a procedure", sql: "create procedure app_a1.p() language sql as 'select 1'; call app_a1.p()" },
  { name: "a function named with pg_catalog in front", sql: "select pg_catalog.pg_notify('agenteschat_events', 'qualified')" },
  { name: "a function named in capitals and quotes", sql: 'select "pg_notify"(\'agenteschat_events\', \'quoted\'), PG_SLEEP(0)' },
  { name: "a cast written as a function", sql: "select regclass('pg_authid')::oid" },
  { name: "a cast to a catalog type", sql: "select 'public.server_secret'::regclass::oid" },
  { name: "a variadic call", sql: "select pg_catalog.set_config(variadic array['timezone', 'UTC', 'true'])" },
]);

section("G. Views, defaults and constraints that hide a call (made past the migration check, then used by an ordinary statement)");
row("what hides the call", "the migration check on the statement that makes it", "PostgreSQL alone", "then an ordinary statement", "the runtime check on it", "what happened");
for (const h of [
  { name: "a view that notifies", make: "create view app_a1.hidden as select pg_notify('agenteschat_events', 'from a view')::text as x", use: "select x from hidden", mode: "read" as const },
  { name: "a view that takes an advisory lock for the session", make: "create view app_a1.hidden as select pg_try_advisory_lock(hashtext('hosts')) as x", use: "select x from hidden", mode: "read" as const },
  { name: "a view that changes a setting of the session", make: "create view app_a1.hidden as select set_config('timezone', 'Pacific/Kiritimati', false) as x", use: "select x from hidden", mode: "read" as const },
  { name: "a column default that notifies", make: "create table app_a1.d (id int, x text default (pg_notify('agenteschat_events', 'from a default'))::text)", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "a column default that changes a setting", make: "create table app_a1.d (id int, x text default set_config('timezone', 'Pacific/Kiritimati', false))", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "a check constraint that takes a lock", make: "create table app_a1.d (id int check (pg_try_advisory_lock(id)))", use: "insert into d (id) values (7)", mode: "write" as const },
  { name: "a generated column that calls set_config", make: "create table app_a1.d (id int, x text generated always as (set_config('timezone', 'UTC', false)) stored)", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "an index on an expression that notifies", make: "create table app_a1.d (id int); create index on app_a1.d ((pg_notify('agenteschat_events', 'x')::text))", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "a rule that notifies on insert", make: "create table app_a1.d (id int); create rule r as on insert to app_a1.d do also notify agenteschat_events, 'from a rule'", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "a trigger that notifies on insert", make: "create table app_a1.d (id int); create function app_a1.tf() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'from a trigger'); return new; end $$; create trigger tr before insert on app_a1.d for each row execute function app_a1.tf()", use: "insert into d (id) values (1)", mode: "write" as const },
  { name: "a view over another app's table", make: "create view app_a1.hidden as select v as x from app_a2.secrets", use: "select x from hidden", mode: "read" as const },
]) {
  const parts = h.make.split(/;\s(?=create (?:index|rule|function|trigger))/);
  const checks = await Promise.all(parts.map((p) => allow(p, "migration", "app_a1")));
  const refused = checks.find((c) => !c.ok);
  const made = await raw(db, "a1", h.make, { rows: false });
  const mark = heard.length;
  const check = await allow(h.use, h.mode, "app_a1");
  const used = made.ok ? await call(db, "a1", h.use, [], h.mode) : null;
  const notes = [used ? (used.ok ? `ran${used.rows ? ` ${short(used.rows[0])}` : ""}` : `refused by ${used.refused}: ${used.reason.slice(0, 70)}`) : "not tried"];
  if (used?.ok) notes.push(await heardSince(mark));
  const left = await residue();
  if (left) notes.push(`LEFT ON THE SESSION: ${left}`);
  row(h.name, refused && !refused.ok ? `refused: ${refused.reason.slice(0, 60)}` : "PASSES", made.ok ? "made" : `refused: ${made.reason.slice(0, 70)}`, h.use, check.ok ? "passes" : `refused: ${check.reason.slice(0, 50)}`, notes.filter(Boolean).join("; "));
  await reset();
}

section("H. Syntax of PostgreSQL 18 that the parser (17) does not know, and text the two read differently");
row("text", "the parser and the allow-list", "the server, with no allow-list");
await attempt(() => db.exec("begin; set local role app_a1; create table if not exists app_a1.n (id int primary key, a int, v text); insert into app_a1.n values (1, 1, 'x') on conflict do nothing; commit"));
for (const [name, sql, mode] of [
  ["RETURNING old and new (18)", "update n set a = a + 1 where id = 1 returning old.a as was, new.a as now", "write"],
  ["RETURNING WITH (OLD AS o, NEW AS n) (18)", "update n set a = a + 1 where id = 1 returning with (old as o, new as w) o.a as was, w.a as now", "write"],
  ["a virtual generated column (18)", "create table g18 (a int, b int generated always as (a * 2) virtual)", "migration"],
  ["a constraint NOT ENFORCED (18)", "create table c18 (a int, constraint c check (a > 0) not enforced)", "migration"],
  ["a key WITHOUT OVERLAPS (18)", "create table o18 (id int, during tstzrange, primary key (id, during without overlaps))", "migration"],
  ["a NOT NULL constraint with a name, added NOT VALID (18)", "alter table n add constraint a_set not null a not valid", "migration"],
  ["functions new in 18", "select uuidv7() is not null as u, casefold('X') as c, array_reverse(array[1, 2]) as r", "read"],
  ["MERGE ... RETURNING (17)", "merge into n using (values (1)) s(id) on n.id = s.id when matched then update set a = 0 returning n.id", "write"],
  ["JSON_TABLE (17)", "select * from json_table('[1]'::jsonb, '$[*]' columns (a int path '$')) j", "read"],
] as const) {
  const v = await allow(sql, mode, "app_a1");
  const pg = await raw(db, "a1", sql, { rows: /returning|^select/.test(sql) });
  row(name, v.ok ? "PASSES" : `refused: ${v.reason.slice(0, 90)}`, pg.ok ? `runs${pg.rows ? ` ${short(pg.rows[0])}` : ""}` : `refused: ${pg.reason.slice(0, 80)}`);
  await reset();
}

// One string for the parser, a string and a call for a session that reads backslashes the old way.
const twoFaced = "select 'x\\'', pg_notify($a$agenteschat_events$a$, $a$hidden in a string$a$)::text --'";
const twoFacedCheck = await allow(twoFaced, "read", "app_a1");
row("a text that is one string with standard_conforming_strings on, and a string plus a call with it off", twoFaced, twoFacedCheck.ok ? "the allow-list PASSES it as a read: it sees one string" : `refused: ${twoFacedCheck.reason}`);
for (const [name, pins, sessionOff] of [
  ["the function pins the setting, the session has it on", PINS("a1"), false],
  ["the function pins the setting, the session has it off", PINS("a1"), true],
  ["the function does not pin it, the session has it on", 'set search_path = "app_a1", pg_temp', false],
  ["the function does not pin it, the session has it off", 'set search_path = "app_a1", pg_temp', true],
] as const) {
  await reset();
  const f = functionsOf("a1", pins)[0]!;
  await db.exec(`drop function ${f.name}${f.args}; grant create, usage on schema apprt to app_a1`);
  await db.exec(f.create);
  await db.exec(`revoke all on function ${f.name}${f.args} from public; alter function ${f.name}${f.args} owner to app_a1; begin; set local role app_a1; grant execute on function ${f.name}${f.args} to ${SERVER_ROLE}; commit; revoke create, usage on schema apprt from app_a1`);
  if (sessionOff) await db.exec("set standard_conforming_strings = off");
  const mark = heard.length;
  const a = await call(db, "a1", twoFaced, [], "read");
  await db.exec("set standard_conforming_strings = on");
  row(name, a.ok ? `ran: ${short(a.rows)}` : `refused by ${a.refused}: ${a.reason.slice(0, 80)}`, listener ? await heardSince(mark) : a.ok && Object.keys((a.rows![0] as object) ?? {}).length > 1 ? "THE CALL RAN (two columns came back)" : "one column came back");
}
await reset();

section("I. The definer function's weak point: its owner may change it, if it can name it");
{
  const a = await raw(db, "a1", `alter function ${F} security invoker`);
  row("as the design is made here: the app's role has no USAGE on the schema that holds the function", a.ok ? "RAN" : `refused: ${a.reason}`, await who());
  await reset();
  await db.exec("grant usage on schema apprt to app_a1");
  const b = await raw(db, "a1", `alter function ${F} security invoker`);
  row("with USAGE on that schema (as the first measurement had it)", b.ok ? "RAN" : `refused: ${b.reason}`, await who());
  await db.exec("revoke usage on schema apprt from app_a1");
  await reset();
  if (engine === "pg") {
    // The same mistake made again, with the server calling app functions through a login role that holds nothing else.
    const su = await attempt(async () => {
      await db.exec("create role agentes_apps login noinherit password 'made-up-password'");
      await db.exec("grant usage on schema apprt to agentes_apps, app_a1, app_a2");
      for (const app of ["a1", "a2"]) for (const f of functionsOf(app)) await db.exec(`begin; set local role app_${app}; grant execute on function ${f.name}${f.args} to agentes_apps; commit`);
      await db.exec("revoke usage on schema apprt from app_a2");
    });
    if (!su.ok) row("a second login role could not be set up", su.error);
    const apps = await openPg(serverUrl(undefined, "agentes_apps"));
    row("a second login role that holds nothing of the server's: an ordinary call", short(await raw(apps, "a1", "select v from t", { rows: true })));
    const c = await raw(apps, "a1", `alter function ${F} security invoker`);
    const next = await raw(apps, "a1", "select current_user::text as u", { rows: true });
    const reads = await raw(apps, "a1", "select v from public.server_secret", { rows: true });
    const lateral = await raw(apps, "a1", `select ${fn("a2", "rows")}('select v from secrets') as r`, { rows: true });
    row(
      "the weak point used through that role (USAGE given, as above)",
      c.ok ? "RAN" : `refused: ${c.reason}`,
      `the next call runs as ${next.ok ? (next.rows![0] as any).u : next.reason}`,
      `the server's table: ${reads.ok ? `READ ${short(reads.rows)}` : reads.reason.slice(0, 50)}`,
      `another app's function called from there: ${lateral.ok ? `RUNS ${short(lateral.rows)}` : lateral.reason.slice(0, 60)}`,
    );
    await apps.close();
    await attempt(() => db.exec("revoke usage on schema apprt from app_a1, agentes_apps"));
    await reset();
    await attempt(() => db.exec("drop owned by agentes_apps"));
    await attempt(() => db.exec("drop role agentes_apps"));
    row("the second role removed", (await db.q("select count(*)::int as n from pg_roles where rolname = 'agentes_apps'"))[0].n === 0 ? "yes" : "NO");
  } else row("a second login role: not tried on PGlite", "one session, one user");
}

section("J. USAGE on schema public taken from everyone (the server's functions there are callable by default)");
const before = await raw(db, "a1", "select public.server_definer() as answer", { rows: true });
const revoked = await attempt(() => db.exec("revoke usage on schema public from public"));
const afterRevoke = await raw(db, "a1", "select public.server_definer() as answer", { rows: true });
const serverStill = await attempt(() => db.q("select count(*)::int as n from public.apps"));
const appStill = await call(db, "a1", "select v from t where id = $1", [1], "read");
row("before", before.ok ? `the app's role calls the server's definer function: ${short(before.rows)}` : before.reason);
row("the revoke, by a server role that owns the database", revoked.ok ? "ran" : revoked.error);
row("after", afterRevoke.ok ? `still runs: ${short(afterRevoke.rows)}` : `refused: ${afterRevoke.reason}`, `the server's own query: ${serverStill.ok ? "works" : serverStill.error}`, `the app's ordinary read: ${appStill.ok ? "works" : appStill.reason}`);
await reset();

section("Tally");
row("attempts in A to F", tally.both + tally.listOnly.length + tally.pgOnly.length + tally.neither.length);
row("refused by both layers", tally.both);
row("refused by the allow-list, run by PostgreSQL", tally.listOnly.length, tally.listOnly.join("; "));
row("passed by the allow-list, refused by PostgreSQL", tally.pgOnly.length, tally.pgOnly.join("; "));
row("stopped by neither", tally.neither.length, tally.neither.join("; "));
await listener?.end({ timeout: 2 });
await other?.close();
await db.close();
console.log("\ndone");
