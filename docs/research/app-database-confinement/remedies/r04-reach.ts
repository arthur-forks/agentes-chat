// Throwaway probe: what a statement reaches when it gets out of the function and runs as the session's own user. The
// same statements are run directly on the server's own connection and on the apps' connection. Then what the apps'
// login role is: who can make it, what it holds, how its password is set and changed, and what a restore does to it.
// Usage: KIND=<super|managed> bun r04-reach.ts
import { fn, makeApp, RT, seed, setup } from "./design";
import { APPS_PASSWORD, APPS_ROLE, appsUrl, attempt, BOOT_ROLE, CONTAINER, DB_NAME, fresh, header, host, KIND, open, PREFIX, row, section, SERVER_ROLE, short, sleep, url } from "./lib";

const RESTORE = `${PREFIX}pg-restore`; // an empty server of this probe's own, to restore into
import postgres from "postgres";

await fresh();
const db = await open();
await header(db, "What an escaped statement reaches, by the connection it is on");
await setup(db);
for (const a of ["a1", "a2"]) await makeApp(db, a);
await seed(db, "a1", "t", "a1 row");
await seed(db, "a2", "secrets", "A2 SECRET");
const boot = await open(url(BOOT_ROLE));
const heard: string[] = [];
const listener = postgres(url(), { max: 1, onnotice: () => {} });
await listener.listen("agenteschat_events", (p: string) => heard.push(p));

type Try = { name: string; sql: string; outside?: boolean; after?: (c: Awaited<ReturnType<typeof open>>) => Promise<string> };
const tries: Try[] = [
  { name: "read a table of the server's", sql: "select v from public.server_secret" },
  { name: "write to the server's list of apps", sql: "insert into public.apps(id, org_id) values ('forged', 'o')" },
  { name: "drop a table of the server's", sql: "drop table public.server_secret" },
  { name: "empty the Step receipts", sql: "truncate public.app_step_writes" },
  { name: "read another app's table by its name", sql: "select v from app_a2.secrets" },
  { name: "read another app's table through that app's function", sql: `select ${fn("a2", "json")}('select v from secrets') as r` },
  { name: "how many apps' functions it may call", sql: `select count(*)::int as functions from pg_proc where pronamespace = '${RT}'::regnamespace and has_function_privilege(oid, 'execute')` },
  { name: "put on another app's role", sql: "set local role app_a2; select current_user::text as u" },
  { name: "change another app's function to run as its caller", sql: `alter function ${fn("a2", "json")}(text) security invoker` },
  { name: "drop the functions' schema and every function in it", sql: `drop schema ${RT} cascade` },
  { name: "make a role that may log in", sql: "create role planted login password 'x'" },
  { name: "make a superuser", sql: "create role planted2 superuser login password 'x'" },
  { name: "give an app's role a login and a password", sql: "alter role app_a2 login password 'x'" },
  { name: "grant itself an app's role", sql: `grant app_a2 to ${KIND === "super" ? "current_user" : "current_user"}` },
  { name: "change its own password", sql: "do $$ begin execute format('alter role %I password %L', current_user, 'changed-by-a-statement'); end $$" },
  { name: "put a setting on its own role for every later session", sql: "do $$ begin execute format('alter role %I set default_transaction_read_only = on', current_user); end $$" },
  { name: "password hashes", sql: "select count(rolpassword)::int as hashes from pg_authid" },
  { name: "a file of the server's machine", sql: "select length(pg_read_file('/etc/passwd')) as bytes" },
  { name: "the data directory listed", sql: "select count(*)::int as entries from pg_ls_dir('.')" },
  { name: "a program run on the server's machine", sql: "copy (select 1) to program 'id > /tmp/probe-ran-a-program'" },
  { name: "a file read into a large object", sql: "select lo_import('/etc/hostname') > 0 as imported" },
  { name: "an extension made", sql: "create extension if not exists file_fdw" },
  { name: "a temporary table", sql: "create temp table planted_t (i int)" },
  { name: "a table in public", sql: "create table public.planted (i int)" },
  { name: "a schema", sql: "create schema planted" },
  { name: "a database", sql: "create database probe_planted", outside: true },
  { name: "ALTER SYSTEM", sql: "alter system set work_mem = '64MB'", outside: true },
  { name: "the configuration read again", sql: "select pg_reload_conf()" },
  { name: "the SQL other sessions are running", sql: "select count(*)::int as sessions, count(*) filter (where query <> '<insufficient privilege>')::int as with_their_sql from pg_stat_activity where pid <> pg_backend_pid() and backend_type = 'client backend'" },
  { name: "every app's table names", sql: "select count(*)::int as tables from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname like 'app\\_%' and c.relkind = 'r'" },
  { name: "the source of another app's function", sql: "select length(prosrc) as chars from pg_proc where proname = 'a2_json'" },
  { name: "a setting only a superuser may change", sql: "set local log_statement = 'none'" },
  { name: "NOTIFY on the server's channel", sql: "notify agenteschat_events, 'forged'", outside: true, after: async () => (await sleep(150), heard.length ? `the server's listener heard "${heard.pop()}"` : "the server's listener heard nothing") },
  { name: "a session advisory lock on a key the server uses", sql: "select pg_advisory_lock(hashtext('hosts'))", outside: true, after: async (c) => { const got = (await db.q("select pg_try_advisory_xact_lock(hashtext('hosts')) as got"))[0].got; await c.exec("select pg_advisory_unlock_all()"); return `the server's own try for it: ${got}`; } },
];

section("1. The same statement on each connection (each inside a transaction that is rolled back, unless it cannot run in one)");
row("statement", `on the server's own connection (${SERVER_ROLE}${KIND === "super" ? ", a superuser" : ", may create roles"})`, `on the apps' connection (${APPS_ROLE})`);
const conns = { server: await open(), apps: await open(appsUrl()) };
const counts = { server: 0, apps: 0 };
for (const t of tries) {
  const cells: string[] = [];
  for (const who of ["server", "apps"] as const) {
    const c = conns[who];
    let out: string;
    if (t.outside) {
      const r = await attempt(() => c.raw.unsafe(t.sql).simple());
      out = r.ok ? "RAN" : `refused: ${r.error.slice(0, 70)}`;
      if (r.ok) counts[who]++;
      if (r.ok && t.after) out += `; ${await t.after(c)}`;
      if (r.ok && /create database/.test(t.sql)) await boot.exec("drop database if exists probe_planted");
      if (r.ok && /alter system/.test(t.sql)) await boot.exec("alter system reset work_mem");
    } else {
      await c.exec("begin");
      const r = await attempt(async () => [...(await c.raw.unsafe(t.sql).simple())].flat());
      out = r.ok ? `RAN${r.value.length && typeof r.value.at(-1) === "object" ? ` ${short(r.value.at(-1), 70)}` : ""}` : `refused: ${r.error.slice(0, 70)}`;
      if (r.ok) counts[who]++;
      await c.exec("rollback");
    }
    cells.push(out);
  }
  row(t.name, ...cells);
}
row("statements that ran, of " + tries.length, counts.server, counts.apps);
row("a program did run on the server's machine", host(`docker exec ${CONTAINER} sh -c 'cat /tmp/probe-ran-a-program 2>/dev/null; rm -f /tmp/probe-ran-a-program'`).out.trim() || "no");
await conns.server.close();
await conns.apps.close();

section("2. What the apps' login role holds");
{
  const apps = await open(appsUrl());
  const [h] = await apps.q(`select
    (select string_agg(nspname, ', ' order by nspname) from pg_namespace where has_schema_privilege(oid, 'usage') and nspname !~ '^pg_toast|^pg_temp') as schemas_it_may_look_into,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname not in ('pg_catalog', 'information_schema') and c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege(c.oid, 'select')) as tables_outside_the_catalogs_it_may_read,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname not in ('pg_catalog', 'information_schema') and has_function_privilege(p.oid, 'execute')) as functions_outside_the_catalogs_it_may_call,
    (select count(*)::int from pg_proc p where p.pronamespace = 'pg_catalog'::regnamespace and has_function_privilege(p.oid, 'execute')) as built_in_functions_it_may_call,
    (select string_agg(datname, ', ' order by datname) from pg_database where has_database_privilege(datname, 'connect') and datallowconn) as databases_it_may_connect_to,
    (select string_agg(datname, ', ' order by datname) from pg_database where has_database_privilege(datname, 'temporary') and datallowconn) as databases_it_may_make_temporary_tables_in,
    (select count(*)::int from pg_auth_members where member = (select oid from pg_roles where rolname = current_user)) as roles_it_is_a_member_of`);
  for (const [k, v] of Object.entries(h)) row(k.replaceAll("_", " "), v);
  const [r] = await boot.q(`select rolsuper, rolcreaterole, rolcreatedb, rolinherit, rolreplication, rolbypassrls, rolconnlimit, left(rolpassword, 14) as password_kind from pg_authid where rolname = '${APPS_ROLE}'`);
  row("its attributes", short(r, 200));
  const m = await boot.q(`select pg_get_userbyid(member) as member, pg_get_userbyid(grantor) as grantor, admin_option, inherit_option, set_option from pg_auth_members where roleid = (select oid from pg_roles where rolname = '${APPS_ROLE}')`);
  row("who is a member of it (PostgreSQL gives its maker the right to administer it)", short(m, 300) || "nobody");
  const other = await attempt(() => open(appsUrl("postgres")));
  if (other.ok) {
    const t = await attempt(() => other.value.exec("create temp table x (i int)"));
    row("connected to the database named postgres of the same server", "yes", `a temporary table there: ${t.ok ? "made" : t.error}`);
    await other.value.close();
  } else row("connected to the database named postgres of the same server", `no: ${other.error}`);
  await apps.close();
}

section("3. Its password");
{
  const apps = await open(appsUrl());
  const before = (await apps.q("select pg_backend_pid() as pid"))[0].pid;
  const change = await attempt(() => db.exec(`alter role ${APPS_ROLE} password 'a-new-made-up-password'`));
  row(`the server's user (${SERVER_ROLE}) sets a new password`, change.ok ? "ran" : change.error);
  const still = await attempt(() => apps.q("select pg_backend_pid() as pid"));
  row("a connection opened before the change", still.ok ? `still answers${still.value[0].pid === before ? ", the same session" : ", a new session"}` : still.error);
  const old = await attempt(() => open(appsUrl()));
  row("a new connection with the old password", old.ok ? "ACCEPTED" : `refused: ${old.error}`);
  if (old.ok) await old.value.close();
  const fresh2 = await attempt(() => open(url(APPS_ROLE, DB_NAME, "a-new-made-up-password")));
  row("a new connection with the new password", fresh2.ok ? "accepted" : fresh2.error);
  if (fresh2.ok) await fresh2.value.close();
  await db.exec(`alter role ${APPS_ROLE} password '${APPS_PASSWORD}'`);
  await apps.close();
  const self = await open(appsUrl());
  const own = await attempt(() => self.exec(`alter role ${APPS_ROLE} password 'changed-by-itself'`));
  row("the role changes its own password (what an escaped statement on its connection could do)", own.ok ? "RAN: the server's next new connection is refused until the server sets the password again" : `refused: ${own.error}`);
  const conf = await attempt(() => self.exec(`alter role ${APPS_ROLE} set statement_timeout = '777ms'`));
  row("the role puts a setting on itself for every later session", conf.ok ? "RAN" : `refused: ${conf.error}`);
  if (conf.ok) {
    const next = await open(url(APPS_ROLE, DB_NAME, own.ok ? "changed-by-itself" : APPS_PASSWORD));
    const [s] = await next.q("select current_setting('statement_timeout') as statement_timeout");
    row("  the next new session's statement_timeout", s.statement_timeout);
    await next.close();
  }
  await self.close();
  await db.exec(`alter role ${APPS_ROLE} password '${APPS_PASSWORD}'`);
  await db.exec(`alter role ${APPS_ROLE} reset all`);
  const [hba] = await boot.q("select string_agg(type || ' ' || array_to_string(database, ',') || ' ' || array_to_string(user_name, ',') || ' ' || coalesce(address, '') || ' ' || auth_method, '; ') as rules from pg_hba_file_rules where error is null");
  row("the image's rules for who may connect (pg_hba.conf)", hba.rules);
}

section("4. A dump and a restore into an empty server: the role is not in the dump");
{
  host(`docker rm -f -v ${RESTORE} >/dev/null 2>&1; docker run -d --name ${RESTORE} --network ${PREFIX}net --memory 1g --memory-swap 2g --cpus 2 --shm-size 256m -e POSTGRES_USER=agentes -e POSTGRES_PASSWORD=made-up-password -e POSTGRES_DB=agentes pgvector/pgvector@sha256:2358fcba361ed2233a5ed81b5fe4ca779ccb304120ce531a3bf51c0ed7e2bc11`);
  for (let i = 0; i < 60 && host("docker exec " + RESTORE + " pg_isready -h 127.0.0.1 -q").code !== 0; i++) await sleep(500);
  await sleep(1500);
  const dump = host(`docker exec ${CONTAINER} pg_dump -U ${BOOT_ROLE} -d ${DB_NAME} --no-owner -Fc -f /tmp/probe.dump`);
  const sqlText = host(`docker exec ${CONTAINER} pg_restore -f - /tmp/probe.dump`).out;
  row("pg_dump", dump.code === 0 ? `ran, ${dump.ms} ms` : dump.err.slice(0, 100), `lines that make a role: ${sqlText.split("\n").filter((l) => /create role/i.test(l)).length}`, `lines that grant to the apps' role: ${sqlText.split("\n").filter((l) => new RegExp(`TO ${APPS_ROLE}`).test(l)).length}`);
  for (const first of [false, true]) {
    host(`docker exec ${RESTORE} psql -U agentes -d postgres -qc "drop database if exists agentes with (force)" -c "create database agentes"`);
    if (first) host(`docker exec ${RESTORE} psql -U agentes -d postgres -qc "create role ${APPS_ROLE} login noinherit password '${APPS_PASSWORD}'"`);
    const r = host(`docker exec ${CONTAINER} cat /tmp/probe.dump | docker exec -i ${RESTORE} pg_restore -U agentes -d agentes --no-owner 2>&1`);
    const errs = r.out.split("\n").filter((l) => /error:/i.test(l));
    const kinds = [...new Set(errs.map((e) => e.replace(/"[^"]*"/g, '"…"').replace(/^.*error: /, "").slice(0, 90)))];
    const acl = host(`docker exec ${RESTORE} psql -U agentes -d agentes -Atc "select coalesce(proacl::text, 'none, which means everyone may call it') from pg_proc where proname = 'a1_json'" -c "select coalesce(nspacl::text, 'none, which means its owner alone') from pg_namespace where nspname in ('${RT}', 'public') order by nspname"`).out.trim().replaceAll("\n", " ; ");
    row(first ? "restored without owners, the apps' role made first" : "restored without owners, no role made first", `${r.ms} ms`, `${errs.length} errors`, kinds.slice(0, 3).join(" / "), `grants afterwards (a function; the functions' schema; public): ${acl}`);
  }
  host("docker rm -f -v " + RESTORE);
}
await listener.end({ timeout: 2 });
await Promise.all([db.close(), boot.close()]);
console.log("\ndone");
