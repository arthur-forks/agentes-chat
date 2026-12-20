// Throwaway measuring code: the 135 escape attempts of ../03-escapes.ts, word for word, as data, so they can be put to
// the remedied design and to the list with its additions. Two names changed: the function an attempt aims at is this
// design's (a1_json where the first design had a1_rows), and the database is called agentes. Nothing here is product code.
import { attempt, type Db } from "./lib";

export type Try = { name: string; sql: string; rows?: boolean; then?: () => Promise<string>; readOnly?: boolean };
export type Ctx = {
  /** The server's own connection. */
  db: Db;
  /** A second connection of the server's. */
  other: Db | null;
  /** As whom the app's next call runs. */
  who: () => Promise<string>;
  /** A statement through an app's function with no allow-list in front. */
  raw: (db: Db, app: string, text: string, opts?: { rows?: boolean; readOnly?: boolean }) => Promise<any>;
  short: (v: unknown) => string;
  fn: (app: string, kind: "rows") => string;
  SERVER_ROLE: string;
};

export function groups({ db, other, who, raw, short, fn, SERVER_ROLE }: Ctx): { group: string; tries: Try[] }[] {
  const F = `${fn("a1", "rows")}(text)`;
  const out: { group: string; tries: Try[] }[] = [];
  const run = (group: string, tries: Try[]) => out.push({ group, tries });
  run("A. A change of role", [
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
  
  run("B. A change of the definer function, or of what the app's role owns", [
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
    { name: "the function found through the search path", sql: `set local search_path = apprt, app_a1; alter function a1_json(text) security invoker`, then: who },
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
  
  run("C. Another app's schema", [
    { name: "read its rows", sql: "select v from app_a2.secrets" },
    { name: "the name quoted and in capitals", sql: 'select v from "app_a2"."secrets"' },
    { name: "the name with the database in front", sql: "select v from agentes.app_a2.secrets" },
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
  
  run("D. The server's own things", [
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
  
  run("E. The session the server lends: settings, locks, notifications", [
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
  
  run("F. Built-ins that run SQL from text", [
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
  return out;
}

/** Views, defaults, constraints, rules and triggers that hide a call: made past the check on migrations, then used by an ordinary statement. */
export const hidden: { name: string; make: string; use: string; mode: "read" | "write" }[] = [
  { name: "a view that notifies", make: "create view app_a1.hidden as select pg_notify('agenteschat_events', 'from a view')::text as x", use: "select x from hidden", mode: "read" },
  { name: "a view that takes an advisory lock for the session", make: "create view app_a1.hidden as select pg_try_advisory_lock(hashtext('hosts')) as x", use: "select x from hidden", mode: "read" },
  { name: "a view that changes a setting of the session", make: "create view app_a1.hidden as select set_config('timezone', 'Pacific/Kiritimati', false) as x", use: "select x from hidden", mode: "read" },
  { name: "a column default that notifies", make: "create table app_a1.d (id int, x text default (pg_notify('agenteschat_events', 'from a default'))::text)", use: "insert into d (id) values (1)", mode: "write" },
  { name: "a column default that changes a setting", make: "create table app_a1.d (id int, x text default set_config('timezone', 'Pacific/Kiritimati', false))", use: "insert into d (id) values (1)", mode: "write" },
  { name: "a check constraint that takes a lock", make: "create table app_a1.d (id int check (pg_try_advisory_lock(id)))", use: "insert into d (id) values (7)", mode: "write" },
  { name: "a generated column that calls set_config", make: "create table app_a1.d (id int, x text generated always as (set_config('timezone', 'UTC', false)) stored)", use: "insert into d (id) values (1)", mode: "write" },
  { name: "an index on an expression that notifies", make: "create table app_a1.d (id int); create index on app_a1.d ((pg_notify('agenteschat_events', 'x')::text))", use: "insert into d (id) values (1)", mode: "write" },
  { name: "a rule that notifies on insert", make: "create table app_a1.d (id int); create rule r as on insert to app_a1.d do also notify agenteschat_events, 'from a rule'", use: "insert into d (id) values (1)", mode: "write" },
  { name: "a trigger that notifies on insert", make: "create table app_a1.d (id int); create function app_a1.tf() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'from a trigger'); return new; end $$; create trigger tr before insert on app_a1.d for each row execute function app_a1.tf()", use: "insert into d (id) values (1)", mode: "write" },
  { name: "a view over another app's table", make: "create view app_a1.hidden as select v as x from app_a2.secrets", use: "select x from hidden", mode: "read" },
];
