// Throwaway probe: a server role that may create roles and is no superuser makes an app's role, schema and functions.
// Every statement it takes, what is refused, what the app's role ends up holding, and permanent deletion.
// Usage: bun 01-provision.ts <pg|pglite>
import { call } from "./call";
import { dropApp, fn, functionsOf, provision, RT, runSteps, serverSetup } from "./design";
import { attempt, errOf, median, row, section, SERVER_DB, SERVER_ROLE } from "./lib";
import { open } from "./setup";

const engine = process.argv[2] ?? "pg";
const db = await open(engine, { apps: [] });
const dbName = engine === "pg" ? SERVER_DB : "postgres";
console.log(`engine: ${engine}; ${(await db.q("select version() as v"))[0].v.slice(0, 40)}`);
const [me] = await db.q("select current_user as u, session_user as s, (select rolsuper from pg_roles where rolname = current_user) as super, (select rolcreaterole from pg_roles where rolname = current_user) as createrole");
row("the server's role", me.u, `session user ${me.s}`, `superuser ${me.super}`, `createrole ${me.createrole}`);

section("1. Once for the server");
for (const s of serverSetup(dbName)) {
  const r = await attempt(() => db.exec(s.sql));
  row(r.ok ? "ran" : `REFUSED: ${r.error}`, s.why, s.sql.replace(/\s+/g, " ").slice(0, 90));
}

section("2. One app, statement by statement");
await runSteps(db, provision("a1"), true);
const count = provision("a1").length;
row("statements for one app", count);

section("3. Orders and shortcuts that do not work");
const tryOn = async (name: string, sqls: string[]) => {
  let out = "ran";
  for (const s of sqls) {
    const r = await attempt(() => db.exec(s));
    if (!r.ok) {
      out = `refused at "${s.replace(/\s+/g, " ").slice(0, 60)}": ${r.error}`;
      await attempt(() => db.exec("rollback"));
      break;
    }
  }
  row(name, out);
};
await db.exec("create role app_zz nologin noinherit");
await tryOn("the schema made for the role before the server may become it", ["create schema app_zz authorization app_zz"]);
await db.exec(`grant app_zz to ${SERVER_ROLE} with set true, inherit false`);
await db.exec("create schema app_zz authorization app_zz");
const f = functionsOf("zz")[0]!;
await db.exec(f.create);
await tryOn("the function handed over while the role may not create in the server's schema", [`alter function ${f.name}${f.args} owner to app_zz`]);
await db.exec(`grant create on schema ${RT} to app_zz`);
await db.exec(`revoke all on function ${f.name}${f.args} from public; grant execute on function ${f.name}${f.args} to ${SERVER_ROLE}`);
await db.exec(`alter function ${f.name}${f.args} owner to app_zz`);
await tryOn("the server calls a function it was granted before the hand-over", [`select ${f.name}('select 1')`]);
await tryOn("the new owner grants on it with no USAGE on the server's schema", [`begin; set local role app_zz; grant execute on function ${f.name}${f.args} to ${SERVER_ROLE}; commit`]);
await tryOn("an event trigger (the guard the first measurement used)", [
  "create function public.et() returns event_trigger language plpgsql as $$ begin end $$",
  "create event trigger probe_et on ddl_command_end execute function public.et()",
]);
await attempt(() => db.exec("drop function if exists public.et()"));
await tryOn("a function that pins temp_file_limit", [`create function ${RT}.pin_tfl() returns int language sql set temp_file_limit = '100MB' as 'select 1'`]);
await tryOn("a function that pins work_mem and statement_timeout", [`create function ${RT}.pin_wm() returns int language sql set work_mem = '4MB' set statement_timeout = '2s' as 'select 1'`]);
await tryOn("a setting on the app's role (temp_file_limit)", ["alter role app_zz set temp_file_limit = '100MB'"]);
await tryOn("a setting on the app's role (work_mem)", ["alter role app_zz set work_mem = '4MB'"]);
await tryOn("USAGE on schema public taken from everyone", ["revoke usage on schema public from public", "grant usage on schema public to public"]);
await tryOn("the role made a superuser, or given the server's role", ["alter role app_zz superuser"]);
await tryOn("a second login role for app calls, with nothing of the server's", ["create role agentes_apps login noinherit password 'made-up-password'", "drop role agentes_apps"]);
await runSteps(db, [{ why: "", sql: `drop function if exists ${RT}.pin_wm(); drop function if exists ${RT}.pin_tfl()` }, ...dropApp("zz")]);

section("4. What the roles are afterwards");
for (const r of await db.q("select rolname, rolsuper, rolcreaterole, rolcanlogin, rolinherit from pg_roles where rolname in ($1, 'app_a1') order by 1", [SERVER_ROLE]))
  row(r.rolname, `superuser ${r.rolsuper}`, `createrole ${r.rolcreaterole}`, `login ${r.rolcanlogin}`, `inherit ${r.rolinherit}`);
for (const m of await db.q(
  "select r.rolname as role, m.rolname as member, g.rolname as grantor, a.admin_option, a.inherit_option, a.set_option from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member join pg_roles g on g.oid = a.grantor where r.rolname = 'app_a1' order by g.rolname",
))
  row(`membership: ${m.member} in ${m.role}`, `granted by ${m.grantor}`, `admin ${m.admin_option}`, `inherit ${m.inherit_option}`, `set ${m.set_option}`);

section("5. What the app's role holds");
await call(db, "a1", "create table t (id int primary key, v text)", [], "migration");
await db.exec("create or replace function public.server_fn() returns text language sql as $$ select 'a function of the server' $$");
const holds: [string, string][] = [
  ["USAGE on its own schema", "has_schema_privilege('app_a1', 'app_a1', 'USAGE')"],
  ["CREATE in its own schema", "has_schema_privilege('app_a1', 'app_a1', 'CREATE')"],
  ["USAGE on the server's function schema", `has_schema_privilege('app_a1', '${RT}', 'USAGE')`],
  ["CREATE in the server's function schema", `has_schema_privilege('app_a1', '${RT}', 'CREATE')`],
  ["USAGE on public", "has_schema_privilege('app_a1', 'public', 'USAGE')"],
  ["CREATE in public", "has_schema_privilege('app_a1', 'public', 'CREATE')"],
  ["CONNECT to the database", `has_database_privilege('app_a1', '${dbName}', 'CONNECT')`],
  ["CREATE in the database (new schemas)", `has_database_privilege('app_a1', '${dbName}', 'CREATE')`],
  ["TEMP in the database", `has_database_privilege('app_a1', '${dbName}', 'TEMP')`],
  ["SELECT on the server's table of apps", "has_table_privilege('app_a1', 'public.apps', 'SELECT')"],
  ["EXECUTE on a function of the server in public", "has_function_privilege('app_a1', 'public.server_fn()', 'EXECUTE')"],
  ["EXECUTE on its own definer function", `has_function_privilege('app_a1', '${fn("a1", "rows")}(text)', 'EXECUTE')`],
  ["USAGE on the language plpgsql", "has_language_privilege('app_a1', 'plpgsql', 'USAGE')"],
  ["the server: SELECT on the app's table without becoming its role", `has_table_privilege('${SERVER_ROLE}', 'app_a1.t', 'SELECT')`],
  ["the server: EXECUTE on the app's definer function", `has_function_privilege('${SERVER_ROLE}', '${fn("a1", "rows")}(text)', 'EXECUTE')`],
];
for (const [name, expr] of holds) {
  const r = await attempt(async () => (await db.q(`select ${expr} as v`))[0].v);
  row(name, r.ok ? r.value : `error: ${r.error}`);
}
for (const p of await db.q(`select p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig, p.proacl::text as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = '${RT}' order by 1`))
  row(`function ${p.proname}`, `owner ${p.owner}`, `definer ${p.prosecdef}`, `pins ${JSON.stringify(p.proconfig)}`, `acl ${p.acl}`);

section("6. What the server can do with the app's data itself");
await call(db, "a1", "insert into t values (1, 'x')");
for (const [name, sql] of [
  ["read a row with no role change", "select count(*) from app_a1.t"],
  ["read a row after SET LOCAL ROLE", "begin; set local role app_a1; select count(*) from app_a1.t; commit"],
  ["its size, the table named", "select pg_total_relation_size('app_a1.t')"],
  ["its size, by the catalog's id", "select sum(pg_total_relation_size(c.oid)) from pg_class c where c.relnamespace = 'app_a1'::regnamespace and c.relkind = 'r'"],
  ["its estimated rows from the catalog", "select c.relname, c.reltuples from pg_class c where c.relnamespace = 'app_a1'::regnamespace"],
  ["an exact count of rows through the definer function", `select ${fn("a1", "rows")}('select count(*) from t')`],
  ["every table an app has", "select relname from pg_class where relnamespace = 'app_a1'::regnamespace"],
] as const) {
  const r = await attempt(() => db.exec(sql));
  if (!r.ok) await attempt(() => db.exec("rollback"));
  row(name, r.ok ? "ran" : `refused: ${r.error}`);
}

section("7. Permanent deletion");
async function tryOnDrop() {
  await tryOn("the schema dropped by the server as itself", ['drop schema "app_a2" cascade']);
  await tryOn("DROP OWNED BY the app's role, by the server", ['drop owned by "app_a2"']);
  await tryOn("the role dropped while it owns things", ['drop role "app_a2"']);
}
await runSteps(db, provision("a2"));
await call(db, "a2", "create table big (id int primary key, v text)", [], "migration");
await call(db, "a2", "insert into big select g, repeat('x', 100) from generate_series(1, 1000) g", [], "write");
await tryOnDrop();
await runSteps(db, dropApp("a2"), true);
const [left] = await db.q(`select (select count(*) from pg_roles where rolname = 'app_a2')::int as roles, (select count(*) from pg_namespace where nspname = 'app_a2')::int as schemas,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = '${RT}' and p.proname like 'a2\\_%')::int as functions`);
row("left of the app", `roles ${left.roles}`, `schemas ${left.schemas}`, `functions ${left.functions}`);

section("8. Time to make and to drop an app (20 of each, ms)");
const make: number[] = [];
const drop: number[] = [];
for (let i = 0; i < 20; i++) {
  let t0 = performance.now();
  for (const s of provision(`t${i}`)) await db.exec(s.sql);
  make.push(performance.now() - t0);
}
for (let i = 0; i < 20; i++) {
  const t0 = performance.now();
  for (const s of dropApp(`t${i}`)) await db.exec(s.sql);
  drop.push(performance.now() - t0);
}
row("make, median", median(make).toFixed(1), "drop, median", median(drop).toFixed(1));
await db.close();
console.log("\ndone");
