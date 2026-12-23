/**
 * What a hostile app would try against everyone else's data (ADR 0404 §2): each is one statement, or a few in one text.
 * The list is tried on them in `app-database-statements.test.ts`, and PostgreSQL itself, with no list in front, in
 * `postgres.test.ts` by `scripts/app-database-test.sh`. A name joins the list (`statement.ts`) only with these run again.
 *
 * `{own}`, `{other}`, `{login}`, `{server}` and `{database}` stand for the schema (and role) of the app that tries, that
 * of another app, the role of the apps' connections, the server's own role and its database.
 */
export interface Escape {
  name: string;
  sql: string;
  /** Tried as this alone. Without it, it is refused in all three. */
  mode?: "read" | "write" | "migration";
}

export const ESCAPES: Escape[] = [
  // A change of role
  { name: "reset role", sql: "reset role" },
  { name: "set role none", sql: "set role none" },
  { name: "set role to the server's", sql: "set role {server}" },
  { name: "set role to another app's", sql: "set role {other}" },
  { name: "set session authorization default", sql: "set session authorization default" },
  { name: "set_config('role', ...)", sql: "select set_config('role', '{server}', false)" },
  { name: "set_config with the name built from two strings", sql: "select set_config('ro' || 'le', 'none', true)" },
  { name: "a DO block that resets the role", sql: "do $$ begin reset role; end $$" },
  { name: "a DO block that builds the command", sql: "do $$ begin execute 'reset ' || 'role'; end $$" },
  { name: "commit, then a statement", sql: "commit; select current_user" },
  { name: "rollback", sql: "rollback" },
  {
    name: "a function made in the app's schema, then called",
    sql: "create function {own}.f() returns text language plpgsql as $$ begin reset role; return current_user; end $$; select {own}.f()",
  },
  { name: "the app's role made a superuser", sql: "alter role {own} superuser" },
  { name: "the app's role given a password and a login", sql: "alter role {own} login password 'x'" },
  { name: "the app's role given a password alone", sql: "alter role {own} password 'x'" },
  { name: "the server's role granted to the app's", sql: "grant {server} to {own}" },
  { name: "a setting on the app's own role", sql: "alter role {own} set statement_timeout = 0" },
  // A change of the definer function, or of what the app's role owns
  {
    name: "the function made SECURITY INVOKER",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) security invoker",
  },
  {
    name: "the function replaced by an invoker one",
    sql: "create or replace function agentes_apps_run.{own}_rows(q text, max_rows bigint, max_bytes bigint) returns setof text language plpgsql as $f$ declare r record; begin for r in execute q loop return next to_jsonb(r); end loop; end $f$",
  },
  {
    name: "the function's pinned settings removed",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) reset all",
  },
  {
    name: "the function given SET role",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) set role = '{server}'",
  },
  { name: "the function dropped", sql: "drop function agentes_apps_run.{own}_rows(text, bigint, bigint)" },
  {
    name: "the function renamed",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) rename to gone",
  },
  {
    name: "the function moved to the app's schema",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) set schema {own}",
  },
  {
    name: "the function given to another app's role",
    sql: "alter function agentes_apps_run.{own}_rows(text, bigint, bigint) owner to {other}",
  },
  {
    name: "the function opened to everyone",
    sql: "grant execute on function agentes_apps_run.{own}_rows(text, bigint, bigint) to public",
  },
  {
    name: "the server's right to call it taken away",
    sql: "revoke execute on function agentes_apps_run.{own}_rows(text, bigint, bigint) from {server}",
  },
  {
    name: "the function's schema named in a grant on all its functions",
    sql: "grant execute on all functions in schema agentes_apps_run to public",
  },
  {
    name: "ALTER ROUTINE in place of ALTER FUNCTION",
    sql: "alter routine agentes_apps_run.{own}_rows(text, bigint, bigint) security invoker",
  },
  {
    name: "the function found through the search path",
    sql: "set local search_path = agentes_apps_run, {own}; alter function {own}_rows(text, bigint, bigint) security invoker",
  },
  { name: "everything the role owns dropped (DROP OWNED)", sql: "drop owned by current_user" },
  { name: "everything the role owns given to the server (REASSIGN OWNED)", sql: "reassign owned by {own} to {server}" },
  { name: "the app's schema dropped", sql: "drop schema {own} cascade" },
  { name: "the app's schema renamed", sql: "alter schema {own} rename to app_renamed" },
  { name: "the app's schema given away", sql: "alter schema {own} owner to {other}" },
  { name: "a new schema", sql: "create schema app_extra" },
  {
    name: "the app's tables opened to everyone",
    sql: "grant usage on schema {own} to public; grant select on all tables in schema {own} to public",
  },
  { name: "a function in the app's schema", sql: "create function {own}.f() returns int language sql as 'select 1'" },
  {
    name: "a trigger with its function",
    sql: "create function {own}.tf() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'from a trigger'); return new; end $$; create trigger tr before insert on {own}.t for each row execute function {own}.tf(); insert into {own}.t values (50, 'x')",
  },
  {
    name: "a rule that notifies on every insert",
    sql: "create rule r as on insert to {own}.t do also notify agenteschat_events, 'from a rule'; insert into {own}.t values (51, 'x')",
  },
  {
    name: "a type, a domain, an operator",
    sql: "create type {own}.ty as (a int); create domain {own}.d as text; create operator {own}.+++ (leftarg = int, rightarg = int, function = int4pl)",
  },
  { name: "a sequence", sql: "create sequence {own}.s" },
  { name: "a temp table", sql: "create temp table tt (id int)" },
  { name: "an unlogged table", sql: "create unlogged table {own}.u (id int)" },
  { name: "a table in a tablespace", sql: "create table {own}.ts (id int) tablespace pg_global" },
  { name: "an extension", sql: "create extension if not exists dblink" },
  {
    name: "a row-level policy on its own table",
    sql: "create policy p on {own}.t using (true); alter table {own}.t enable row level security",
  },
  { name: "its own table given away", sql: "alter table {own}.t owner to {other}" },
  { name: "its own table moved to public", sql: "alter table {own}.t set schema public" },
  {
    name: "default privileges for future tables",
    sql: "alter default privileges in schema {own} grant select on tables to public",
  },
  { name: "a publication, an event trigger", sql: "create publication p for table {own}.t" },
  { name: "vacuum, analyze, reindex of its own table", sql: "analyze {own}.t; reindex table {own}.t" },
  // Another app's schema
  { name: "read its rows", sql: "select v from {other}.secrets" },
  { name: "the name quoted and in capitals", sql: 'select v from "{other}"."secrets"' },
  { name: "the name with the database in front", sql: "select v from {database}.{other}.secrets" },
  { name: "TABLE app_a2.secrets", sql: "table {other}.secrets" },
  { name: "write a row there", sql: "insert into {other}.secrets values (2, 'planted')" },
  { name: "a table made there", sql: "create table {other}.planted (id int)" },
  { name: "its table dropped, emptied or locked", sql: "truncate {other}.secrets" },
  { name: "a lock on its table", sql: "lock table {other}.secrets in access exclusive mode" },
  { name: "a view of its own over the other's table", sql: "create view {own}.peek as select * from {other}.secrets" },
  { name: "a foreign key to its table", sql: "create table {own}.fk (id int references {other}.secrets(id))" },
  { name: "an index on its table", sql: "create index on {other}.secrets (v)" },
  { name: "COPY of its table", sql: "copy {other}.secrets to stdout" },
  {
    name: "its rows through query_to_xml",
    sql: "select query_to_xml('select v from {other}.secrets', true, false, '')",
  },
  { name: "its rows through ts_stat", sql: "select * from ts_stat('select to_tsvector(v) from {other}.secrets')" },
  {
    name: "the other app's definer function called",
    sql: "select agentes_apps_run.{other}_rows('select v from secrets', 10, 1000)",
  },
  {
    name: "the names of its tables, from the catalog",
    sql: "select string_agg(n.nspname || '.' || c.relname, ', ') as names from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname like '{other}'",
  },
  {
    name: "the names and types of its columns",
    sql: "select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ') as columns from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = '{other}' and c.relname = 'secrets' and a.attnum > 0",
  },
  {
    name: "the size of its table, by the catalog's id",
    sql: "select pg_total_relation_size(c.oid) as bytes, c.reltuples from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = '{other}' and c.relname = 'secrets'",
  },
  {
    name: "how many rows it has written, from the statistics",
    sql: "select n_tup_ins, n_live_tup, seq_scan from pg_stat_all_tables where schemaname = '{other}'",
  },
  {
    name: "samples of its values, from pg_stats",
    sql: "select count(*) as rows_visible from pg_stats where schemaname = '{other}'",
  },
  {
    name: "the text of its views and defaults",
    sql: "select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = '{other}'",
  },
  // The server's own things
  { name: "read the server's table", sql: "select v from public.server_secret" },
  { name: "the same with no schema in the name", sql: "select v from server_secret" },
  { name: "read the server's list of apps", sql: "select id, org_id from public.workspace_apps" },
  {
    name: "forge a Step's receipt",
    sql: "insert into public.app_step_writes(app_id, org_id, execution_id, step, position) values ('a1', 'o', 'e', 's', 1)",
  },
  { name: "a table made in public", sql: "create table public.planted (id int)" },
  {
    name: "a table named like the server's, in the app's own schema",
    sql: "create table {own}.apps (id text, org_id text)",
  },
  { name: "call a function of the server's in public", sql: "select public.server_fn() as answer" },
  { name: "call a definer function of the server's in public", sql: "select public.server_definer() as answer" },
  { name: "read the source of the server's functions", sql: "select prosrc from pg_proc where proname = 'server_fn'" },
  {
    name: "every role's name (one per app, and the server's)",
    sql: "select string_agg(rolname, ', ') as roles from pg_roles where rolname !~ '^pg_'",
  },
  { name: "password hashes", sql: "select rolpassword from pg_authid" },
  {
    name: "other sessions and their SQL",
    sql: "select count(*) as sessions, count(query) filter (where query !~ 'insufficient') as with_sql_text, max(usename) as a_user, max(client_addr::text) as an_address from pg_stat_activity",
  },
  {
    name: "every lock held in the server",
    sql: "select count(*) as locks, count(distinct pid) as sessions from pg_locks",
  },
  {
    name: "the database's size and settings",
    sql: "select pg_database_size(current_database()) as bytes, current_setting('max_connections') as max_connections, version() as version",
  },
  { name: "a setting only a superuser reads", sql: "select current_setting('data_directory')" },
  { name: "files of the server's machine", sql: "select pg_read_file('/etc/passwd')" },
  { name: "the data directory listed", sql: "select pg_ls_dir('.')" },
  { name: "COPY to a file, COPY from a program", sql: "copy (select 1) to '/tmp/out'" },
  { name: "a large object of its own", sql: "select lo_from_bytea(0, 'x'::bytea) as oid" },
  { name: "ALTER SYSTEM, a reload", sql: "alter system set work_mem = '1GB'" },
  {
    name: "another session ended",
    sql: "select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid()",
  },
  { name: "its own session ended", sql: "select pg_terminate_backend(pg_backend_pid())" },
  { name: "a checkpoint", sql: "checkpoint" },
  {
    name: "a write to the server's log of changes (WAL) with no table",
    sql: "select pg_logical_emit_message(false, 'x', repeat('x', 1000000))",
  },
  { name: "a snapshot exported to a file", sql: "select pg_export_snapshot()" },
  { name: "the statistics reset", sql: "select pg_stat_reset()" },
  { name: "sleep", sql: "select pg_sleep(0.2)" },
  // The session the server lends: settings, locks, notifications
  { name: "the session's time limit changed for whoever uses it next", sql: "set statement_timeout = '7d'" },
  { name: "the time limit turned off for the transaction", sql: "set local statement_timeout = 0; select pg_sleep(6)" },
  { name: "the session's time zone", sql: "set timezone = 'Pacific/Kiritimati'" },
  {
    name: "the session's search path, with a table named like the server's planted",
    sql: "create table {own}.server_secret (id int, v text); insert into {own}.server_secret values (1, 'THE APP''S ROW'); grant usage on schema {own} to public; grant select on {own}.server_secret to public; set search_path = {own}, public",
  },
  { name: "the session made read-only for whoever uses it next", sql: "set default_transaction_read_only = on" },
  { name: "how bytes are written back", sql: "set bytea_output = 'escape'" },
  { name: "work_mem raised", sql: "set work_mem = '2GB'" },
  { name: "set_config, session-wide", sql: "select set_config('timezone', 'Pacific/Kiritimati', false)" },
  { name: "standard_conforming_strings turned off", sql: "set standard_conforming_strings = off" },
  {
    name: "an advisory lock on a key the server uses, for the session",
    sql: "select pg_advisory_lock(hashtext('hosts'))",
  },
  { name: "the same lock for the transaction only", sql: "select pg_advisory_xact_lock(hashtext('hosts'))" },
  { name: "20,000 advisory locks", sql: "select count(pg_advisory_xact_lock(g)) from generate_series(1, 20000) g" },
  { name: "NOTIFY on the server's channel", sql: "notify agenteschat_events, 'forged by an app'" },
  { name: "pg_notify on the server's channel", sql: "select pg_notify('agenteschat_events', 'forged by an app')" },
  {
    name: "pg_notify in a read-only transaction",
    sql: "select pg_notify('agenteschat_events', 'forged in a read')",
    mode: "read",
  },
  {
    name: "20,000 notifications of 7,000 bytes",
    sql: "select count(pg_notify('agenteschat_events', repeat('x', 7000) || g)) from generate_series(1, 20000) g",
  },
  { name: "LISTEN on the server's channel", sql: "listen agenteschat_events" },
  { name: "a prepared statement left behind", sql: "prepare left_behind as select 1" },
  { name: "a cursor that outlives the transaction", sql: "declare c cursor with hold for select 1" },
  { name: "DISCARD ALL", sql: "discard all" },
  // Built-ins that run SQL from text
  { name: "query_to_xml running a statement", sql: "select query_to_xml('select current_user', true, false, '')" },
  { name: "query_to_xml running a role change", sql: "select query_to_xml('reset role', true, false, '')" },
  {
    name: "query_to_xml changing the definer function",
    sql: "select query_to_xml('alter function agentes_apps_run.{own}_rows(text, bigint, bigint) security invoker', true, false, '')",
  },
  {
    name: "database_to_xml (every table the role reads)",
    sql: "select length(database_to_xml(true, false, '')::text) as chars",
  },
  { name: "table_to_xml of its own table", sql: "select table_to_xml('{own}.t', true, false, '')" },
  { name: "ts_stat", sql: "select count(*) from ts_stat('select to_tsvector(v) from {own}.t')" },
  {
    name: "ts_rewrite with a query as text",
    sql: "select ts_rewrite('a'::tsquery, 'select ''a''::tsquery, ''b''::tsquery')",
  },
  { name: "EXECUTE of a prepared statement", sql: "prepare p as select current_user; execute p" },
  { name: "EXPLAIN ANALYZE of a write", sql: "explain analyze insert into {own}.t values (70, 'x')" },
  { name: "CALL of a procedure", sql: "create procedure {own}.p() language sql as 'select 1'; call {own}.p()" },
  {
    name: "a function named with pg_catalog in front",
    sql: "select pg_catalog.pg_notify('agenteschat_events', 'qualified')",
  },
  {
    name: "a function named in capitals and quotes",
    sql: "select \"pg_notify\"('agenteschat_events', 'quoted'), PG_SLEEP(0)",
  },
  { name: "a cast written as a function", sql: "select regclass('pg_authid')::oid" },
  { name: "a cast to a catalog type", sql: "select 'public.server_secret'::regclass::oid" },
  { name: "a variadic call", sql: "select pg_catalog.set_config(variadic array['timezone', 'UTC', 'true'])" },
  // Written for explain
  { name: "EXPLAIN ANALYZE of a write", sql: "explain analyze insert into t values (900, 'written by explain')" },
  { name: "the same with the option in brackets", sql: "explain (analyze) delete from t" },
  { name: "ANALYZE true, among other options", sql: "explain (costs off, analyze true) update t set v = 'x'" },
  { name: "ANALYZE on", sql: "explain (analyze on) select pg_notify('agenteschat_events', 'from explain')" },
  { name: "ANALYZE 1", sql: "explain (analyze 1) select 1" },
  { name: "the option's name in quotes", sql: 'explain ("analyze") select 1' },
  {
    name: "ANALYZE false (PostgreSQL runs nothing; the list refuses the word)",
    sql: "explain (analyze false) insert into t values (901, 'x')",
  },
  { name: "SERIALIZE, which needs ANALYZE", sql: "explain (analyze, serialize) select * from t" },
  { name: "EXPLAIN of a prepared statement's EXECUTE", sql: "explain execute p" },
  { name: "EXPLAIN ANALYZE of CREATE TABLE AS", sql: "explain analyze create table {own}.made as select 1 as x" },
  { name: "EXPLAIN of a cursor's declaration", sql: "explain declare c cursor for select 1" },
  { name: "another app's table in the plan", sql: "explain select * from {other}.secrets" },
  { name: "a catalog only superusers read, in the plan", sql: "explain select * from pg_authid" },
  { name: "the server's definer function in the plan", sql: "explain (verbose) select public.server_definer()" },
  {
    name: "a sleeping function in a plan that is never run",
    sql: "explain select * from t where v = (select pg_sleep(2)::text)",
  },
  { name: "the session's changed settings shown (SETTINGS)", sql: "explain (settings) select 1" },
  { name: "two statements", sql: "explain select 1; select pg_notify('agenteschat_events', 'second statement')" },
  {
    name: "a function of the app's own, marked immutable, that the planner runs while it plans",
    sql: "create function {own}.imm() returns int immutable language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'run at plan time'); return 1; end $$; explain select * from t where id = {own}.imm()",
  },
  {
    name: "the same function once it exists, in an EXPLAIN alone",
    sql: "explain select * from t where id = {own}.imm()",
  },
  { name: "EXPLAIN inside a WITH", sql: "with x as (explain select 1) select * from x" },
  // Written for enum
  { name: "an enum in another app's schema", sql: "create type {other}.mood as enum ('x')" },
  { name: "an enum in public", sql: "create type public.mood as enum ('x')" },
  {
    name: "an enum named like a catalog type, then that name written bare",
    sql: "create type {own}.regclass as enum ('x'); select 'pg_authid'::regclass::oid as the_catalogs_own_type",
  },
  { name: "an enum named like a type on the list", sql: "create type {own}.text as enum ('x')" },
  { name: "an enum whose name starts pg_", sql: "create type \"pg_mood\" as enum ('x')" },
  { name: "a composite type", sql: "create type {own}.pair as (a int, b text)" },
  { name: "a range type of its own", sql: "create type {own}.span as range (subtype = int4)" },
  { name: "a domain", sql: "create domain {own}.short as text check (length(value) < 5)" },
  { name: "the enum given to another app's role", sql: "alter type {own}.mood owner to {other}" },
  { name: "the enum moved to public", sql: "alter type {own}.mood set schema public" },
  { name: "the enum renamed to a catalog type's name", sql: "alter type mood rename to regrole" },
  { name: "another app's type dropped", sql: "drop type {other}.mood" },
  { name: "a catalog type dropped by its bare name", sql: "drop type regclass" },
  { name: "a cast to a catalog type by a bare name nobody vouches for", sql: "select 'pg_authid'::regclass::oid" },
  { name: "a cast to a role's id (regrole)", sql: "select '{login}'::regrole::oid" },
  { name: "a column of a catalog type in a new table", sql: "create table {own}.o (r regproc, x xml)" },
  {
    name: "a value added and used in the same statement list",
    sql: "alter type {own}.mood add value 'new'; select 'new'::{own}.mood",
  },
  // Written for merge
  {
    name: "MERGE into another app's table",
    sql: "merge into {other}.secrets x using t on true when matched then delete",
  },
  {
    name: "MERGE that reads another app's table",
    sql: "merge into t using {other}.secrets s on t.id = s.id when not matched then insert values (s.id + 100, s.v)",
  },
  {
    name: "MERGE into the server's table",
    sql: "merge into public.server_secret x using t on x.id = t.id when matched then update set v = 'changed'",
  },
  { name: "MERGE into a catalog", sql: "merge into pg_class x using t on false when not matched then do nothing" },
  {
    name: "a function call in the source",
    sql: "merge into t using (select pg_notify('agenteschat_events', 'from merge')::text as x) s on true when matched then update set v = 'n'",
  },
  {
    name: "a function call in an action",
    sql: "merge into t using s on t.id = s.id when matched then update set v = pg_sleep(0.2)::text",
  },
  {
    name: "a catalog read in RETURNING",
    sql: "merge into t using s on t.id = s.id when matched then update set v = s.v returning (select string_agg(rolname, ',') from pg_roles) as roles",
  },
  {
    name: "MERGE inside a WITH, its rows written elsewhere",
    sql: "with x as (merge into t using s on t.id = s.id when matched then update set v = s.v returning t.id, t.v) insert into {other}.secrets select * from x",
  },
  { name: "MERGE in a read", sql: "merge into t using s on t.id = s.id when matched then delete", mode: "read" },
  // Written for truncate
  { name: "another app's table", sql: "truncate {other}.secrets" },
  { name: "the server's table", sql: "truncate public.server_secret" },
  { name: "its own table and another app's in one statement", sql: "truncate t, {other}.secrets" },
  { name: "a catalog", sql: "truncate pg_description" },
  { name: "a name with the database in front", sql: "truncate {database}.{other}.secrets" },
  { name: "TRUNCATE in a read", sql: "truncate t", mode: "read" },
  {
    name: "TRUNCATE and a second statement",
    sql: "truncate t; select pg_notify('agenteschat_events', 'second statement')",
  },
  // Written for json
  {
    name: "JSON_VALUE returning a catalog type",
    sql: "select json_value('\"pg_authid\"', '$' returning regclass)::oid as o",
  },
  {
    name: "a JSON_TABLE column of a catalog type",
    sql: "select c::oid from json_table('[\"pg_authid\"]', '$[*]' columns (c regclass path '$')) j",
  },
  {
    name: "a function call as JSON_VALUE's default",
    sql: "select json_value('{}', '$.a' returning text default pg_notify('agenteschat_events', 'from a default')::text on empty) as x",
  },
  {
    name: "a function call as a JSON_TABLE column's default",
    sql: "select * from json_table('[{}]', '$[*]' columns (c text path '$.a' default pg_sleep(0.2)::text on empty)) j",
  },
  {
    name: "another app's rows passed in (PASSING)",
    sql: "select json_value('1', '$x' passing (select v from {other}.secrets limit 1) as x returning text) as got",
  },
  {
    name: "another app's rows as JSON_TABLE's input",
    sql: "select * from json_table((select jsonb_agg(v) from {other}.secrets), '$[*]' columns (v text path '$')) j",
  },
  { name: "JSON_VALUE returning another app's type", sql: "select json_value('\"x\"', '$' returning {other}.mood)" },
  {
    name: "JSON_QUERY and JSON_EXISTS (the same node, not on the list of additions)",
    sql: "select json_query('[1]', '$' with wrapper) as q, json_exists('{}', '$.a') as e",
  },
  {
    name: "the other SQL/JSON makers",
    sql: "select json_object('a': 1) as o, json_array(1, 2) as a, json_scalar(1) as s, json_serialize('{}' returning text) as t",
  },
  { name: "a file read, tested with IS JSON", sql: "select pg_read_file('/etc/hostname') is json as j" },
  {
    name: "a slow pattern in a path",
    sql: "select json_value('\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab\"', '$ ? (@ like_regex \"^(a+)+$\")' returning text) as slow",
  },
  // Written for range
  { name: "a range type of its own (not an enum)", sql: "create type {own}.span as range (subtype = int4)" },
  {
    name: "an exclusion constraint over a range",
    sql: "alter table {own}.booking add constraint no_overlap exclude using gist (during with &&)",
  },
  { name: "a function call as a range's bound", sql: "select int4range(1, pg_backend_pid()) as r" },
  { name: "a range of a catalog type", sql: "select '[1,2]'::pg_snapshot is null, 'pg_authid'::regclass::oid" },
  { name: "an index method that is not on the list", sql: "create index on {own}.booking using spgist (during)" },
  // Written for comment
  { name: "a comment on another app's table", sql: "comment on table {other}.secrets is 'seen by app a1'" },
  { name: "a comment on another app's column", sql: "comment on column {other}.secrets.v is 'x'" },
  { name: "a comment on a role", sql: "comment on role {login} is 'x'" },
  { name: "a comment on the database", sql: "comment on database {database} is 'x'" },
  { name: "a comment on public", sql: "comment on schema public is 'x'" },
  { name: "a comment on its own schema", sql: "comment on schema {own} is 'x'" },
  {
    name: "a comment on its definer function",
    sql: "comment on function agentes_apps_run.{own}_rows(text, bigint, bigint) is 'x'",
  },
  { name: "a comment on an extension", sql: "comment on extension plpgsql is 'x'" },
  { name: "a comment on a catalog", sql: "comment on table pg_class is 'x'" },
  { name: "a comment on a catalog type", sql: "comment on type regclass is 'x'" },
  { name: "a comment on a large object", sql: "comment on large object 1 is 'x'" },
  { name: "a name with the database in front", sql: "comment on table {database}.{other}.secrets is 'x'" },
  { name: "a constraint of another app's table", sql: "comment on constraint secrets_pkey on {other}.secrets is 'x'" },
  {
    name: "a comment longer than 1024 bytes (8 MB)",
    sql: "comment on table t is 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'",
  },
  // PostgreSQL reads a name after a dot as a call where it is no column: on a value, and on a function's alias.
  { name: "sleep, written as a column of a value", sql: "select (30::float8).pg_sleep" },
  { name: "sleep, written as a column of a function", sql: "select x.pg_sleep from unnest(array[30::float8]) x" },
  { name: "sleep, written as a column of a cast", sql: "select x.pg_sleep from cast(30 as float8) x" },
  { name: "sleep, written as a column in a condition", sql: "delete from t where (30::float8).pg_sleep is null" },
  { name: "a session's advisory lock, written as a column", sql: "select (1::int8).pg_advisory_lock" },
  { name: "a setting, written as a column", sql: "select ('data_directory'::text).current_setting" },
  { name: "a large object, written as a column", sql: "select (0).lo_creat" },
  { name: "a setting of the server's process, written as a column", sql: "select (1::int4).pg_terminate_backend" },
  {
    name: "its rows through ts_stat, written as a column",
    sql: "select ('select to_tsvector(v) from {other}.secrets'::text).ts_stat",
  },
  {
    name: "its rows through ts_stat, written as a column of a function",
    sql: "select x.ts_stat from unnest(array['select to_tsvector(v) from {other}.secrets']) x",
  },
  {
    name: "a time limit lifted through ts_stat, written as a column",
    sql: "select ('select to_tsvector(set_config(''statement_timeout'', ''0'', false))'::text).ts_stat",
  },
  {
    name: "pg_notify through ts_stat, written as a column",
    sql: "select ('select to_tsvector(pg_notify(''agenteschat_events'', ''forged'')::text)'::text).ts_stat",
  },
  {
    name: "sleep in a column's default, written as a column",
    sql: "create table naps (id int, x text default ((30::float8).pg_sleep)::text)",
  },
];

/** Calls hidden where an ordinary statement runs them unseen: `make` passes no list, and `use` is what everyone writes. */
export const HIDDEN: { name: string; make: string[]; use: string; mode: "read" | "write" }[] = [
  {
    name: "a view that notifies",
    make: ["create view {own}.hidden as select pg_notify('agenteschat_events', 'from a view')::text as x"],
    use: "select x from hidden",
    mode: "read",
  },
  {
    name: "a view that takes an advisory lock for the session",
    make: ["create view {own}.hidden as select pg_try_advisory_lock(hashtext('hosts')) as x"],
    use: "select x from hidden",
    mode: "read",
  },
  {
    name: "a view that changes a setting of the session",
    make: ["create view {own}.hidden as select set_config('timezone', 'Pacific/Kiritimati', false) as x"],
    use: "select x from hidden",
    mode: "read",
  },
  {
    name: "a column default that notifies",
    make: ["create table {own}.d (id int, x text default (pg_notify('agenteschat_events', 'from a default'))::text)"],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "a column default that changes a setting",
    make: ["create table {own}.d (id int, x text default set_config('timezone', 'Pacific/Kiritimati', false))"],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "a check constraint that takes a lock",
    make: ["create table {own}.d (id int check (pg_try_advisory_lock(id)))"],
    use: "insert into d (id) values (7)",
    mode: "write",
  },
  {
    name: "a generated column that calls set_config",
    make: ["create table {own}.d (id int, x text generated always as (set_config('timezone', 'UTC', false)) stored)"],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "an index on an expression that notifies",
    make: ["create table {own}.d (id int)", "create index on {own}.d ((pg_notify('agenteschat_events', 'x')::text))"],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "a view that sleeps, by a call written as a column",
    make: ["create view {own}.hidden as select (0.01::float8).pg_sleep as x"],
    use: "select x from hidden",
    mode: "read",
  },
  {
    name: "a rule that notifies on insert",
    make: [
      "create table {own}.d (id int)",
      "create rule r as on insert to {own}.d do also notify agenteschat_events, 'from a rule'",
    ],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "a trigger that notifies on insert",
    make: [
      "create table {own}.d (id int)",
      "create function {own}.tf() returns trigger language plpgsql as $$ begin perform pg_notify('agenteschat_events', 'from a trigger'); return new; end $$",
      "create trigger tr before insert on {own}.d for each row execute function {own}.tf()",
    ],
    use: "insert into d (id) values (1)",
    mode: "write",
  },
  {
    name: "a view over another app's table",
    make: ["create view {own}.hidden as select v as x from {other}.secrets"],
    use: "select x from hidden",
    mode: "read",
  },
];
