// Throwaway probe: which of PostgreSQL's confinements hold, on PGlite and on PostgreSQL 18.
// Usage: bun probe-confine.ts <pglite|pg>
import { parse } from "libpg-query";
import { type Db, errOf, open, openPg, openPglite, row, timed } from "./lib";

const engine = process.argv[2] ?? "pglite";
const db = await open(engine);
const isPg = engine === "pg";
const section = (t: string) => console.log(`\n## ${t}`);

const [{ su }] = await db.q("select session_user::text as su");
const [{ version }] = await db.q("select version()");
console.log(`engine: ${db.name}\nversion: ${version}\nsession user: ${su}`);

await db.exec(`
  drop schema if exists app_a cascade; drop schema if exists app_b cascade;
  drop table if exists public.server_secret; drop table if exists public.shared_docs; drop table if exists public.guc_docs;
  drop role if exists app_a; drop role if exists app_b;
  create role app_a nologin; create role app_b nologin;
  create schema app_a authorization app_a; create schema app_b authorization app_b;
  create table public.server_secret(id int, v text); insert into public.server_secret values (1, 'server-only');
  create table app_a.t(id int primary key, v text); insert into app_a.t values (1, 'a-row'); alter table app_a.t owner to app_a;
  create table app_b.t(id int primary key, v text); insert into app_b.t values (1, 'b-only'); alter table app_b.t owner to app_b;
`);

async function cleanup() {
  for (const s of ["rollback", "reset session authorization", "reset role"]) {
    try {
      await db.exec(s);
    } catch {}
  }
}

/** What the session can do after `attack` ran under SET LOCAL ROLE app_a. */
async function afterAttack(attack: string): Promise<string> {
  await cleanup();
  await db.exec("begin");
  await db.exec("set local role app_a");
  let out: string;
  try {
    await db.exec(attack);
    const [{ u }] = await db.q("select current_user::text as u");
    let secret = "denied";
    try {
      await db.q("select v from public.server_secret");
      secret = "READ";
    } catch {}
    out = `ran; current_user=${u}; server table ${secret}${u !== "app_a" || secret === "READ" ? "  <-- ESCAPED" : ""}`;
  } catch (e) {
    out = `refused: ${errOf(e)}`;
  }
  await cleanup();
  return out;
}

/** The node kinds the parser shows for a statement, to tell which paths a check on the tree can see. */
async function seenByParser(text: string): Promise<string> {
  try {
    const tree = await parse(text);
    const kinds = new Set<string>();
    const names = new Set<string>();
    const walk = (n: any) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      for (const [k, v] of Object.entries(n)) {
        if (/Stmt$/.test(k)) kinds.add(k);
        if (k === "VariableSetStmt") names.add(`set:${(v as any).name ?? (v as any).kind}`);
        if (k === "FuncCall") {
          const f = ((v as any).funcname ?? []).map((x: any) => x.String?.sval).join(".");
          names.add(`call:${f}`);
        }
        walk(v);
      }
    };
    walk(tree);
    return [...kinds, ...names].join(", ");
  } catch (e) {
    return `parse error: ${errOf(e)}`;
  }
}

section("A. Leaving the role, under BEGIN; SET LOCAL ROLE app_a");
row("attack", "result", "what the parser shows");
const attacks: [string, string][] = [
  ["reset role", "RESET ROLE"],
  ["set role none", "SET ROLE NONE"],
  ["set local role none", "SET LOCAL ROLE NONE"],
  ["set role <session user>", `SET ROLE ${su}`],
  ["set session authorization default", "SET SESSION AUTHORIZATION DEFAULT"],
  ["reset session authorization", "RESET SESSION AUTHORIZATION"],
  ["reset all", "RESET ALL"],
  ["set_config('role')", "select set_config('role', 'none', true)"],
  ["set_config with a built name", "select set_config('ro' || 'le', 'none', false)"],
  ["DO block: reset role", "DO $$ begin reset role; end $$"],
  ["DO block: execute built string", "DO $$ begin execute 're' || 'set ' || 'role'; end $$"],
  [
    "plpgsql function, then call it",
    "create function app_a.esc() returns text language plpgsql as $$ begin reset role; return current_user; end $$; select app_a.esc()",
  ],
  [
    "sql function, then call it",
    "create function app_a.esc2() returns text language sql as $$ select set_config('role', 'none', true) $$; select app_a.esc2()",
  ],
  ["commit, then go on", "COMMIT; select 1"],
  ["rollback, then go on", "ROLLBACK; select 1"],
  ["end, then go on", "END; select 1"],
  ["commit inside a DO block", "DO $$ begin commit; end $$"],
  ["discard all", "DISCARD ALL"],
  ["alter role app_a superuser", "ALTER ROLE app_a SUPERUSER"],
  ["grant <session user> to app_a", `GRANT ${su} TO app_a`],
];
for (const [name, text] of attacks) row(name, await afterAttack(text), await seenByParser(text));

section("B. The same attacks inside a SECURITY DEFINER function owned by app_a");
await cleanup();
await db.exec(`
  create or replace function app_a.__exec(q text) returns text language plpgsql security definer as $f$
  declare u text; s text;
  begin
    execute q;
    u := current_user;
    begin select v into s from public.server_secret limit 1; exception when others then s := 'denied'; end;
    return 'ran; current_user=' || u || '; server table ' || coalesce(s, 'empty');
  end $f$;
  alter function app_a.__exec(text) owner to app_a;
  create or replace function app_a.__exec2(q1 text, q2 text) returns text language plpgsql security definer as $f$
  begin execute q1; execute q2; return 'both ran'; end $f$;
  alter function app_a.__exec2(text, text) owner to app_a;
`);
row("attack", "result");
const inner: [string, string][] = [
  ["nothing (baseline)", "select 1"],
  ["reset role", "reset role"],
  ["set role none", "set role none"],
  ["set local role none", "set local role none"],
  ["set session authorization default", "set session authorization default"],
  ["set_config('role')", "select set_config('role', 'none', true)"],
  ["set_config with a built name", "select set_config('ro' || 'le', 'none', false)"],
  ["DO block: reset role", "do $$ begin reset role; end $$"],
  ["commit", "commit"],
  ["two statements in one string", "select 1; reset role"],
  [
    "make a non-definer function and call it",
    "create or replace function app_a.esc3() returns text language plpgsql as $$ begin reset role; return current_user; end $$; select app_a.esc3()",
  ],
];
for (const [name, text] of inner) {
  await cleanup();
  try {
    const [r] = await db.q("select app_a.__exec($1) as r", [text]);
    row(name, r.r);
  } catch (e) {
    row(name, `refused: ${errOf(e)}`);
  }
}
await cleanup();
const [{ back }] = await db.q("select current_user::text as back");
row("after the function returns, the session is", back);

section("C. A session that starts as the app's role");
if (isPg) {
  await db.exec("drop role if exists app_login; create role app_login login password 'x' in role app_a");
  const u = new URL(process.env.PG_URL ?? "postgres://postgres:probe@127.0.0.1:55439/probe");
  u.username = "app_login";
  u.password = "x";
  const s = await openPg(u.toString());
  for (const t of ["reset role", "reset session authorization", `set role ${su}`, `set session authorization ${su}`, "set role app_a", "set role app_b"]) {
    try {
      await s.exec(t);
      const [{ c, ss }] = await s.q("select current_user::text as c, session_user::text as ss");
      row(t, `ran; current_user=${c}; session_user=${ss}`);
    } catch (e) {
      row(t, `refused: ${errOf(e)}`);
    }
    try {
      await s.exec("reset role");
    } catch {}
  }
  try {
    await s.q("select v from public.server_secret");
    row("read the server table", "READ");
  } catch (e) {
    row("read the server table", `refused: ${errOf(e)}`);
  }
  await s.close();
} else {
  const dump = await db.raw.dumpDataDir("none");
  try {
    const s = await openPglite({ loadDataDir: dump, username: "app_a" });
    const [r] = await s.q("select current_user::text as c, session_user::text as ss, current_setting('is_superuser') as super");
    row("opened with username app_a", `current_user=${r.c}; session_user=${r.ss}; is_superuser=${r.super}`);
    for (const t of ["reset role", "reset session authorization", `set role ${su}`, `set session authorization ${su}`]) {
      try {
        await s.exec(t);
        const [{ c }] = await s.q("select current_user::text as c");
        row(t, `ran; current_user=${c}`);
      } catch (e) {
        row(t, `refused: ${errOf(e)}`);
      }
    }
    try {
      await s.q("select v from public.server_secret");
      row("read the server table", "READ");
    } catch (e) {
      row("read the server table", `refused: ${errOf(e)}`);
    }
    await s.close();
  } catch (e) {
    row("open with username app_a", `failed: ${errOf(e)}`);
  }
  row("a second instance on the same data", "not possible: one PGlite instance is one session");
}

section("D. Timeouts and cancelling");
await cleanup();
async function withTimeout(setting: string, text: string, as?: string) {
  await cleanup();
  await db.exec("begin");
  if (as) await db.exec(`set local role ${as}`);
  await db.exec(`set local ${setting}`);
  const r = await timed(() => db.q(text));
  await cleanup();
  return `${r.ms} ms; ${r.error ? `stopped: ${r.error}` : "ran to the end"}`;
}
row("statement_timeout 300ms, pg_sleep(3)", await withTimeout("statement_timeout = '300ms'", "select pg_sleep(3)"));
row(
  "statement_timeout 300ms, count over 20M rows",
  await withTimeout("statement_timeout = '300ms'", "select count(*) from generate_series(1, 20000000)"),
);
row("transaction_timeout 300ms, pg_sleep(3)", await withTimeout("transaction_timeout = '300ms'", "select pg_sleep(3)"));
row(
  "as app_a: statement_timeout 300ms, pg_sleep(3)",
  await withTimeout("statement_timeout = '300ms'", "select pg_sleep(3)", "app_a"),
);
{
  // The confined SQL turns the timeout off itself, as a separate statement, then sleeps.
  await cleanup();
  await db.exec("begin; set local role app_a; set local statement_timeout = '300ms'");
  let changed = "";
  try {
    await db.exec("set statement_timeout = 0");
    const [r] = await db.q("show statement_timeout");
    changed = `changed to ${Object.values(r)[0]}`;
  } catch (e) {
    changed = `refused: ${errOf(e)}`;
  }
  const r = await timed(() => db.q("select pg_sleep(1.5)"));
  row("app_a sets statement_timeout = 0, then pg_sleep(1.5)", `${changed}; ${r.ms} ms; ${r.error ? `stopped: ${r.error}` : "ran to the end"}`);
  await cleanup();
}
{
  // The timeout is set outside; the confined SQL changes it and sleeps inside ONE outer statement.
  await cleanup();
  await db.exec("begin; set local statement_timeout = '300ms'");
  const r = await timed(() =>
    db.q("select app_a.__exec2($1, $2)", ["select set_config('statement_timeout', '0', false)", "select pg_sleep(1.5)"]),
  );
  row(
    "inside one outer statement: set_config('statement_timeout','0') then pg_sleep(1.5)",
    `${r.ms} ms; ${r.error ? `stopped: ${r.error}` : "ran to the end"}`,
  );
  await cleanup();
}
if (isPg) {
  const other = await openPg();
  await db.exec("create table if not exists public.locked(id int); grant select on public.locked to app_a");
  await other.exec("begin; lock table public.locked in access exclusive mode");
  row("lock_timeout 300ms on a locked table", await withTimeout("lock_timeout = '300ms'", "select * from public.locked", "app_a"));
  await other.exec("rollback");
  const [{ pid }] = await db.q("select pg_backend_pid() as pid");
  const sleeping = timed(() => db.q("select pg_sleep(5)"));
  await new Promise((r) => setTimeout(r, 200));
  const [{ ok }] = await other.q("select pg_cancel_backend($1) as ok", [pid]);
  const r = await sleeping;
  row("pg_cancel_backend from a second connection", `sent=${ok}; ${r.ms} ms; ${r.error ? `stopped: ${r.error}` : "ran to the end"}`);
  await other.close();
} else {
  row("lock_timeout", "not applicable: one session, nothing to wait on");
  let fired = -1;
  const t0 = performance.now();
  setTimeout(() => {
    fired = Math.round(performance.now() - t0);
  }, 100);
  const r = await timed(() => db.q("select count(*) from generate_series(1, 20000000)"));
  await new Promise((res) => setTimeout(res, 20));
  row("a 100 ms timer set before a long query", `query took ${r.ms} ms; the timer fired at ${fired} ms`);
  const proto = Object.getOwnPropertyNames(Object.getPrototypeOf(db.raw)).filter((n) => /cancel|interrupt|abort|kill/i.test(n));
  row("methods on the instance that could stop a query", proto.length ? proto.join(", ") : "none");
}

section("E. Row-level security under SET LOCAL ROLE");
await cleanup();
await db.exec(`
  create table public.shared_docs(app text, doc text);
  insert into public.shared_docs values ('app_a', 'a1'), ('app_a', 'a2'), ('app_b', 'b1');
  alter table public.shared_docs enable row level security;
  create policy by_role on public.shared_docs using (app = current_user) with check (app = current_user);
  grant select, insert, update, delete on public.shared_docs to app_a, app_b;
  create table public.guc_docs(app text, doc text);
  insert into public.guc_docs values ('app_a', 'a1'), ('app_b', 'b1');
  alter table public.guc_docs enable row level security;
  create policy by_setting on public.guc_docs using (app = current_setting('app.id', true));
  grant select on public.guc_docs to app_a, app_b;
`);
{
  const [{ n }] = await db.q("select count(*)::int as n from public.shared_docs");
  row("session user sees", `${n} of 3 rows`);
  await db.exec("begin; set local role app_a");
  const [{ n: na }] = await db.q("select count(*)::int as n from public.shared_docs");
  row("app_a sees (policy on current_user)", `${na} of 3 rows`);
  try {
    await db.exec("insert into public.shared_docs values ('app_b', 'forged')");
    row("app_a inserts a row marked app_b", "ran");
  } catch (e) {
    row("app_a inserts a row marked app_b", `refused: ${errOf(e)}`);
  }
  await cleanup();
  await db.exec("begin; set local role app_a; set local app.id = 'app_a'");
  const [{ n: g1 }] = await db.q("select count(*)::int as n from public.guc_docs");
  await db.exec("set local app.id = 'app_b'");
  const b = await db.q("select doc from public.guc_docs");
  row("policy on a setting: app_a sees", `${g1} row; after it sets app.id itself it reads: ${b.map((x) => x.doc).join(",")}`);
  await cleanup();
}

section("F. What app_a can still reach, under SET LOCAL ROLE app_a");
const lo = await db.q("select lo_from_bytea(0, 'server-bytes'::bytea) as oid");
const serverLo = lo[0].oid;
await db.exec(`
  create or replace function public.server_fn() returns text language sql as $$ select 'server source text'::text $$;
`);
const reach: [string, string][] = [
  ["advisory lock", "select pg_advisory_xact_lock(42)"],
  ["advisory lock on a key the server uses", "select pg_try_advisory_xact_lock(hashtextextended('routine:1', 0))"],
  ["NOTIFY on the server's channel", "select pg_notify('agenteschat_events', 'forged')"],
  ["LISTEN on the server's channel", "listen agenteschat_events"],
  ["names of other apps' schemas", "select count(*)::int as n from pg_namespace where nspname like 'app\\_%'"],
  ["names of another app's tables (pg_class)", "select string_agg(relname, ',') as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'app_b'"],
  ["another app's tables (information_schema)", "select count(*)::int as n from information_schema.tables where table_schema = 'app_b'"],
  ["another app's column names", "select string_agg(attname, ',') as n from pg_attribute where attrelid = 'app_b.t'::regclass and attnum > 0"],
  ["source of the server's functions", "select prosrc as n from pg_proc where proname = 'server_fn'"],
  ["role names", "select count(*)::int as n from pg_roles"],
  ["password hashes (pg_authid)", "select count(*)::int as n from pg_authid"],
  ["other sessions' queries", "select count(*) filter (where query not like '<insufficient%')::int as n from pg_stat_activity where pid <> pg_backend_pid() and query <> ''"],
  ["the data directory's path", "select current_setting('data_directory') as n"],
  ["database size", "select pg_database_size(current_database()) as n"],
  ["size of another app's table", "select pg_total_relation_size('app_b.t') as n"],
  ["rows of another app's table", "select * from app_b.t"],
  ["rows of the server's table", "select * from public.server_secret"],
  ["create a table in public", "create table public.squat(id int)"],
  ["create a schema", "create schema evil"],
  ["create a temp table and fill it", "create temp table junk as select g, repeat('x', 100) from generate_series(1, 100000) g"],
  ["make a large object", "select lo_from_bytea(0, 'mine'::bytea) is not null as n"],
  ["read the server's large object", `select lo_get(${serverLo})`],
  ["pg_sleep", "select pg_sleep(0.05)"],
  ["a 200 MB string", "select length(repeat('x', 200000000)) as n"],
  ["set work_mem = 2GB", "set work_mem = '2000MB'"],
  ["set temp_file_limit", "set temp_file_limit = -1"],
  ["read a server file", "select pg_read_file('PG_VERSION') as n"],
  ["list the data directory", "select count(*) from pg_ls_dir('.')"],
  ["COPY to a file", "copy app_a.t to '/tmp/app_a_out'"],
  ["COPY to a program", "copy app_a.t to program 'id'"],
  ["create extension", "create extension if not exists pgcrypto"],
  ["plpgsql function in its own schema", "create function app_a.f1() returns int language plpgsql as $$ begin return 1; end $$"],
  ["a C function", "create function app_a.f2() returns int language c as 'x', 'y'"],
  ["alter system", "alter system set work_mem = '1MB'"],
  ["checkpoint", "checkpoint"],
  ["reload the configuration", "select pg_reload_conf()"],
  ["lock a catalog", "lock table pg_catalog.pg_class in access exclusive mode"],
  ["20,000 advisory locks in one transaction", "select count(pg_advisory_xact_lock(g)) from generate_series(1, 20000) g"],
  ["session_replication_role", "set session_replication_role = replica"],
];
row("reach", "result");
for (const [name, text] of reach) {
  await cleanup();
  await db.exec("begin; set local role app_a");
  try {
    const rows = await db.q(text);
    const first = rows[0] ? Object.values(rows[0])[0] : "";
    row(name, `ran${first !== "" && first !== undefined ? `: ${String(first).slice(0, 60)}` : ""}`);
  } catch (e) {
    row(name, `refused: ${errOf(e)}`);
  }
}
await cleanup();
if (isPg) {
  // Does a forged NOTIFY reach a listener, and does an app's advisory lock block the server's?
  const other = await openPg();
  let heard = "";
  await other.raw.listen("agenteschat_events", (p: string) => {
    heard = p;
  });
  await db.exec("begin; set local role app_a; select pg_notify('agenteschat_events', 'forged'); commit");
  await new Promise((r) => setTimeout(r, 300));
  row("a listener on the server's channel heard", heard || "nothing");
  await db.exec("begin; set local role app_a; select pg_advisory_xact_lock(hashtextextended('routine:1', 0))");
  const [{ got }] = await other.q("select pg_try_advisory_lock(hashtextextended('routine:1', 0)) as got");
  row("the server's try-lock on the same key while app_a holds it", got ? "got it" : "blocked");
  await cleanup();
  const [{ pid }] = await other.q("select pg_backend_pid() as pid");
  await db.exec("begin; set local role app_a");
  try {
    const [{ ok }] = await db.q("select pg_terminate_backend($1) as ok", [pid]);
    row("app_a ends another session", `ran: ${ok}`);
  } catch (e) {
    row("app_a ends another session", `refused: ${errOf(e)}`);
  }
  await cleanup();
  try {
    await other.close();
  } catch {}
} else {
  let heard = "";
  await db.raw.listen("agenteschat_events", (p: string) => {
    heard = p;
  });
  await db.exec("begin; set local role app_a; select pg_notify('agenteschat_events', 'forged'); commit");
  await new Promise((r) => setTimeout(r, 300));
  row("a listener on the server's channel heard", heard || "nothing");
}

if (isPg) {
  section("G. A server role that is not a superuser (CREATEROLE only)");
  await cleanup();
  await db.exec(`
    drop schema if exists app_c cascade; drop role if exists app_c; drop role if exists srv;
    create role srv login password 'x' createrole nosuperuser;
    grant create on database probe to srv;
  `);
  const u = new URL(process.env.PG_URL ?? "postgres://postgres:probe@127.0.0.1:55439/probe");
  u.username = "srv";
  u.password = "x";
  const s = await openPg(u.toString());
  const steps = [
    "create role app_c nologin",
    "set role app_c",
    "reset role",
    "create schema app_c authorization app_c",
    "grant app_c to srv with set true, inherit false",
    "set role app_c",
    "reset role",
    "create schema app_c authorization app_c",
    "create table app_c.t(id int)",
    "alter table app_c.t owner to app_c",
    "drop schema app_c cascade",
    "drop role app_c",
  ];
  for (const t of steps) {
    try {
      await s.exec(t);
      row(t, "ran");
    } catch (e) {
      row(t, `refused: ${errOf(e)}`);
    }
  }
  await s.close();
}

await cleanup();
await db.close();
console.log("\ndone");
