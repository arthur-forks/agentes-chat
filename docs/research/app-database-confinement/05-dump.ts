// Throwaway probe: a dump and a restore without owners into a server that has none of the roles, then the rebuild of
// roles, ownership and functions from the server's own list of apps.
// Usage: bun 05-dump.ts pg   (needs a second, empty PostgreSQL at PG2_PORT, container PG2_CONTAINER)
//        bun 05-dump.ts pglite
import { pgDump } from "@electric-sql/pglite-tools/pg_dump";
import { call, raw } from "./call";
import { fn, provision, rebuild, runSteps } from "./design";
import { attempt, type Db, openPg, openPglite, row, section, SERVER_DB, SERVER_PASSWORD, SERVER_ROLE, serverUrl, SUPER_URL } from "./lib";
import { open } from "./setup";

const engine = process.argv[2] ?? "pg";
const N = engine === "pg" ? 50 : 5;
const apps = Array.from({ length: N }, (_, i) => `d${i}`);
const C1 = process.env.PG_CONTAINER ?? "appdb-pg";
const C2 = process.env.PG2_CONTAINER ?? "appdb-pg2";
const P2 = Number(process.env.PG2_PORT ?? 55441);
const host = (cmd: string) => {
  const t0 = performance.now();
  const p = Bun.spawnSync(["sh", "-c", cmd], { stdout: "pipe", stderr: "pipe" });
  return { ms: Math.round(performance.now() - t0), code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const errorsIn = (text: string) => text.split("\n").filter((l) => /error:/i.test(l));

const db = await open(engine, { apps: [] });
console.log(`engine: ${engine}; ${N} apps`);
const shape = [
  "create table people (id bigint generated always as identity primary key, name text not null, meta jsonb not null default '{}', made timestamptz not null default now())",
  "create table notes (id bigserial primary key, person bigint not null references people(id) on delete cascade, body text, key bytea)",
  "create index notes_by_person on notes (person)",
  "create index people_meta on people using gin (meta)",
  "create view people_with_notes as select p.id, p.name, count(n.id) as notes from people p left join notes n on n.person = p.id group by p.id",
];
const sumOf = async (d: Db, app: string) => {
  const a = await call(d, app, "select md5(string_agg(p.id::text || p.name || p.meta::text || coalesce(n.body, '') || coalesce(encode(n.key, 'hex'), ''), '|' order by p.id, n.id)) as sum, count(*) as rows from people p left join notes n on n.person = p.id", [], "read");
  return a.ok ? JSON.stringify(a.rows![0]) : `FAILED: ${a.reason}`;
};
const t0 = performance.now();
for (const app of apps) {
  const refused = await runSteps(db, provision(app));
  if (refused.length) throw new Error(refused.join("; "));
  for (const s of shape) {
    const a = await call(db, app, s, [], "migration");
    if (!a.ok) throw new Error(`${s}: ${a.reason}`);
  }
  await call(db, app, "insert into people (name, meta) select 'Pessoa ' || g || ' de ' || $1, jsonb_build_object('n', g) from generate_series(1, 100) g", [app]);
  await call(db, app, "insert into notes (person, body, key) select id, 'nota de ' || name, sha256(convert_to(name, 'UTF8')) from people");
}
await db.exec("create table if not exists public.server_secret(id int primary key, v text); insert into public.server_secret values (1, 'THE SERVER''S ROW') on conflict do nothing");
row("apps made, with two tables, two indexes, a view and 200 rows each", `${Math.round(performance.now() - t0)} ms`);
const sums = new Map<string, string>();
for (const app of apps) sums.set(app, await sumOf(db, app));

/** Checks made on a database after the rebuild. */
async function verify(d: Db, label: string) {
  let same = 0;
  for (const app of apps) if ((await sumOf(d, app)) === sums.get(app)) same++;
  row(`${label}: apps whose rows read back the same through their functions`, `${same} of ${N}`);
  const ins = await call(d, "d0", "insert into people (name) values ($1) returning id", ["Nova Pessoa"]);
  const ser = await call(d, "d0", "insert into notes (person, body) values ($1, 'x') returning id", [1]);
  row(`${label}: an insert that takes the next identity and the next serial`, JSON.stringify(ins.ok ? ins.rows : ins.reason), JSON.stringify(ser.ok ? ser.rows : ser.reason));
  const view = await call(d, "d1", "select count(*) as n from people_with_notes", [], "read");
  row(`${label}: a view read`, JSON.stringify(view.ok ? view.rows : view.reason));
  const mig = await call(d, "d2", "alter table people add column extra text", [], "migration");
  row(`${label}: a migration on a restored table`, mig.ok ? "ran" : mig.reason);
  const who = await raw(d, "d3", "select current_user::text as u", { rows: true });
  const srv = await raw(d, "d3", "select v from public.server_secret", { rows: true });
  const oth = await raw(d, "d3", "select count(*) from app_d4.people", { rows: true });
  const alt = await raw(d, "d3", `alter function ${fn("d3", "rows")}(text) security invoker`);
  row(`${label}: with no allow-list, a call runs as`, who.ok ? (who.rows![0] as any).u : who.reason, `the server's table: ${srv.ok ? "READ" : srv.reason.slice(0, 50)}`, `another app's table: ${oth.ok ? "READ" : oth.reason.slice(0, 50)}`, `its function changed: ${alt.ok ? "RAN" : alt.reason.slice(0, 50)}`);
  const [own] = await d.q(`select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ~ '^app_d' and pg_get_userbyid(c.relowner) <> n.nspname)::int as "relations in an app's schema not owned by its role",
    (select count(*) from pg_namespace n where n.nspname ~ '^app_d' and pg_get_userbyid(n.nspowner) <> n.nspname)::int as "app schemas not owned by their role",
    (select count(*) from pg_namespace n where n.nspname ~ '^app_' and not exists (select 1 from public.apps a where 'app_' || a.id = n.nspname))::int as "app schemas with no app on the server's list",
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where pg_get_userbyid(c.relowner) ~ '^app_' and n.nspname <> pg_get_userbyid(c.relowner) and n.nspname <> 'pg_toast')::int as "relations an app's role owns outside its schema (its TOAST tables aside)",
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'apprt' and (not p.prosecdef or pg_get_userbyid(p.proowner) !~ '^app_' or p.proacl::text ~ '(^|,|\\{)=X'))::int as "functions that are not a definer owned by an app's role and closed to everyone"`);
  row(`${label}: ownership`, JSON.stringify(own));
}

if (engine === "pg") {
  const pgUrl2 = SUPER_URL.replace(/:\d+\//, `:${P2}/`);
  const fresh2 = async (name: string) => {
    const su = await openPg(pgUrl2);
    await su.exec(`drop database if exists ${name} with (force)`);
    if (name === SERVER_DB) for (const r of await su.q("select rolname from pg_roles where rolname like 'app\\_%'")) await su.exec(`drop role "${r.rolname}"`);
    if ((await su.q("select 1 from pg_roles where rolname = $1", [SERVER_ROLE])).length === 0) await su.exec(`create role ${SERVER_ROLE} login createrole password '${SERVER_PASSWORD}'`);
    await su.exec(`create database ${name} owner ${SERVER_ROLE}`);
    const roles = (await su.q("select count(*)::int as n from pg_roles where rolname like 'app\\_%'"))[0].n;
    await su.close();
    return roles;
  };

  section("1. Who can take the dump");
  const asServer = host(`docker exec ${C1} pg_dump -U ${SERVER_ROLE} -d ${SERVER_DB} --no-owner -Fc -f /tmp/server.dump`);
  row("pg_dump as the server's role (it may become each app's role, inherits none)", asServer.code === 0 ? `ran in ${asServer.ms} ms` : `failed: ${asServer.err.trim().split("\n")[0]?.slice(0, 120)}`);
  const predefined = await attempt(() => db.exec(`grant pg_read_all_data to ${SERVER_ROLE}`));
  row("the server gives itself pg_read_all_data", predefined.ok ? "ran" : predefined.error);
  const t1 = performance.now();
  for (const app of apps) await db.exec(`grant app_${app} to ${SERVER_ROLE} with inherit true`);
  row("the server gives itself each app's role with INHERIT", `ran, ${Math.round(performance.now() - t1)} ms for ${N}`);
  const inherited = host(`docker exec ${C1} pg_dump -U ${SERVER_ROLE} -d ${SERVER_DB} --no-owner -Fc -f /tmp/server.dump`);
  row("pg_dump as the server's role after that", inherited.code === 0 ? `ran in ${inherited.ms} ms` : `failed: ${inherited.err.trim().split("\n")[0]?.slice(0, 120)}`);
  const direct = await attempt(() => db.q("select count(*)::int as n from app_d0.people"));
  row("what INHERIT also gives: the server reads an app's table with no role change", direct.ok ? `reads ${direct.value[0].n} rows` : direct.error);
  for (const app of apps) await db.exec(`grant app_${app} to ${SERVER_ROLE} with inherit false`);
  const asSuper = host(`docker exec ${C1} pg_dump -U postgres -d ${SERVER_DB} --no-owner -Fc -f /tmp/super.dump`);
  row("pg_dump as the superuser (the Docker install's own user is one)", asSuper.code === 0 ? `ran in ${asSuper.ms} ms, ${host(`docker exec ${C1} stat -c %s /tmp/super.dump`).out.trim()} bytes` : `failed: ${asSuper.err.slice(0, 120)}`);

  section("2. Restore without owners into a server with none of the roles");
  row("app roles in the second server before", await fresh2(SERVER_DB));
  const restore = host(`docker exec ${C1} cat /tmp/super.dump | docker exec -i ${C2} pg_restore -U ${SERVER_ROLE} -d ${SERVER_DB} --no-owner 2>&1`);
  const errs = errorsIn(restore.out);
  row("pg_restore --no-owner as the server's role", `${restore.ms} ms`, `exit ${restore.code}`, `${errs.length} errors`, [...new Set(errs.map((e) => e.replace(/"[^"]*"/g, '"…"').slice(0, 90)))].slice(0, 3).join(" / "));
  const db2 = await openPg(serverUrl(P2));
  const [after] = await db2.q(`select (select count(*) from pg_namespace where nspname ~ '^app_d')::int as schemas, (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ~ '^app_d' and c.relkind = 'r')::int as tables,
    (select count(distinct pg_get_userbyid(c.relowner)) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ~ '^app_d')::int as owners,
    (select string_agg(distinct pg_get_userbyid(p.proowner), ',') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'apprt') as function_owner,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'apprt' and p.proacl is null)::int as functions_open_to_everyone, (select count(*) from pg_roles where rolname like 'app\\_%')::int as app_roles`);
  row("what the restore left", JSON.stringify(after));
  const early = await attempt(() => db2.q(`select ${fn("d0", "rows")}('select current_user::text as u, (select v from public.server_secret) as s') as r`));
  row("a call through an app's function BEFORE the rebuild", early.ok ? `RUNS as ${JSON.stringify(early.value[0].r)}` : early.error);

  const withOwners = async (label: string) => {
    await fresh2("agentes_owners");
    const r = host(`docker exec ${C1} pg_dump -U postgres -d ${SERVER_DB} -Fc | docker exec -i ${C2} pg_restore -U ${SERVER_ROLE} -d agentes_owners 2>&1`);
    const e = errorsIn(r.out);
    const d = await openPg(serverUrl(P2).replace(SERVER_DB, "agentes_owners"));
    const [left] = await d.q(`select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ~ '^app_d' and c.relkind = 'r')::int as tables,
      (select string_agg(distinct pg_get_userbyid(c.relowner), ',') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname ~ '^app_d0$') as owner_of_one_apps_tables`);
    await d.close();
    row(label, `${r.ms} ms`, `exit ${r.code}`, `${e.length} errors`, [...new Set(e.map((x) => x.replace(/"[^"]*"/g, '"…"').replace(/^.*ERROR:\s*/, "").slice(0, 60)))].slice(0, 3).join(" / "), `what arrived: ${JSON.stringify(left)}`);
    const su = await openPg(pgUrl2);
    await su.exec("drop database if exists agentes_owners with (force)");
    await su.close();
  };
  await withOwners("the same dump restored WITH its owners and grants, the roles missing");

  section("3. The rebuild from the server's list of apps");
  const list = (await db2.q("select id from public.apps order by id")).map((r) => r.id as string);
  let t = performance.now();
  const r1 = await rebuild(db2, list);
  row("rebuild", `${Math.round(performance.now() - t)} ms`, `${r1.statements} statements`, `${r1.failed.length} failed`, r1.failed.slice(0, 2).join(" / "));
  await verify(db2, "after the rebuild");
  t = performance.now();
  const r2 = await rebuild(db2, list);
  row("the rebuild run again on the healthy database", `${Math.round(performance.now() - t)} ms`, `${r2.statements} statements`, `${r2.failed.length} failed`, r2.failed.slice(0, 2).join(" / "));
  await db2.exec(`drop function ${fn("d5", "rows")}(text); revoke app_d6 from ${SERVER_ROLE}`);
  const broken = await call(db2, "d5", "select 1 as x", [], "read");
  const r3 = await rebuild(db2, list);
  const mended = await call(db2, "d5", "select 1 as x", [], "read");
  const mended6 = await call(db2, "d6", "select count(*) as n from people", [], "read");
  row("a function dropped and a membership lost, then the rebuild", `before: ${broken.ok ? "works" : broken.reason.slice(0, 50)}`, `${r3.failed.length} failed`, `after: ${mended.ok && mended6.ok ? "both apps answer" : "STILL BROKEN"}`);
  await db2.close();
  await withOwners("the dump restored WITH its owners by the server's role, the roles present (after the rebuild)");
} else {
  section("1. Dump and restore on PGlite (its own pg_dump, --no-owner --no-acl)");
  {
    // Tried on an instance of its own: a pg_dump that fails leaves PGlite's session unusable for the next one.
    const scratch = await open("pglite", { apps: ["s0"] });
    await call(scratch, "s0", "create table p (id int primary key)", [], "migration");
    const first = await attempt(() => pgDump({ pg: scratch.raw, args: ["--no-owner", "--no-acl"] }));
    row("pg_dump with the server's role as the design leaves it", first.ok ? "ran" : `failed (${first.error.slice(0, 60)}): PGlite's log says its LOCK TABLE was refused, permission denied for the app's schema`);
    await attempt(() => scratch.close());
  }
  for (const app of apps) await db.exec(`grant app_${app} to ${SERVER_ROLE} with inherit true`);
  const t1 = performance.now();
  const file = await pgDump({ pg: db.raw, args: ["--no-owner", "--no-acl"] });
  row("after the server gives itself each app's role with INHERIT", "ran");
  const text = await file.text();
  row("pg_dump", `${Math.round(performance.now() - t1)} ms`, `${text.length} characters`);
  const db2 = await openPglite();
  await db2.exec(`create role ${SERVER_ROLE} login createrole; alter database postgres owner to ${SERVER_ROLE}; alter schema public owner to ${SERVER_ROLE}; set session authorization ${SERVER_ROLE}`);
  const restored = await attempt(() => db2.exec(text));
  await db2.exec(`reset session authorization; set session authorization ${SERVER_ROLE}`);
  row("restore as the server's role", restored.ok ? "ran" : restored.error);
  const early = await attempt(() => db2.q(`select ${fn("d0", "rows")}('select current_user::text as u') as r`));
  row("a call through an app's function BEFORE the rebuild", early.ok ? `RUNS as ${JSON.stringify(early.value[0].r)}` : early.error);
  const list = (await db2.q("select id from public.apps order by id")).map((r) => r.id as string);
  const t = performance.now();
  const r1 = await rebuild(db2, list);
  row("rebuild", `${Math.round(performance.now() - t)} ms`, `${r1.statements} statements`, `${r1.failed.length} failed`, r1.failed.slice(0, 2).join(" / "));
  await verify(db2, "after the rebuild");
  await db2.close();
}
await db.close();
console.log("\ndone");
