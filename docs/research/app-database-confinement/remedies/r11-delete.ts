// Throwaway probe: deleting a large app for good. The app has 500 tables holding about 5 GB (one of them 2 GB, so it
// has more than one file), three Test databases of 500 small tables each, and a million Step receipts among two
// million of other apps. Measured: the time of each step, the locks its transaction holds, what other apps' calls
// wait meanwhile, and when the disk comes back (at commit, when an idle connection lets go, at the next checkpoint).
// Usage: KIND=<super|managed> bun r11-delete.ts
import { ARGS, fn, KINDS, makeApp, seed, setup } from "./design";
import { appsUrl, attempt, BOOT_ROLE, CONTAINER, fresh, header, host, mb, median, ms, open, pct, row, section, sleep, url } from "./lib";

// REUSE=1: what an earlier run built is still there (it stopped before deleting anything); do not build it again.
const REUSE = process.env.REUSE === "1";
if (!REUSE) await fresh();
const db = await open();
await header(db, "Deleting a large app");
if (!REUSE) await setup(db);
const boot = await open(url(BOOT_ROLE));
const [{ oid }] = await boot.q("select oid::int from pg_database where datname = current_database()");
const [dirs] = await boot.q("select current_setting('data_directory') as d");
const du = (path: string) => Number(host(`docker exec ${CONTAINER} du -sb ${dirs.d}/${path}`).out.split(/\s/)[0] ?? 0);
const disk = () => ({ base: du(`base/${oid}`), wal: du("pg_wal") });
const lsn = async () => (await boot.q("select pg_current_wal_lsn()::text as l"))[0].l as string;
const walSince = async (from: string) => Number((await boot.q("select pg_wal_lsn_diff(pg_current_wal_lsn(), $1::pg_lsn) as b", [from]))[0].b);

section("1. What is built");
const TABLES = 500;
const others = Array.from({ length: 20 }, (_, i) => `o${i}`);
let t0 = performance.now();
let builtMs = 0, receiptsMs = 0;
const tests = ["huge_t1", "huge_t2", "huge_t3"];
if (!REUSE) {
for (const a of others) {
  await makeApp(db, a);
  await seed(db, a, "t", `${a} row`);
}
t0 = performance.now();
await makeApp(db, "huge");
const row100 = "repeat(md5(g::text), 3)"; // 96 characters that do not compress away
// 499 tables of about 6 MB and one of about 2 GB.
for (let i = 0; i < TABLES - 1; i += 25) {
  const batch = Array.from({ length: Math.min(25, TABLES - 1 - i) }, (_, k) => i + k);
  await db.exec(`begin; set local role app_huge; ${batch.map((n) => `create table app_huge.t${n} (id bigint primary key, body text, at timestamptz not null default now()); insert into app_huge.t${n} (id, body) select g, ${row100} from generate_series(1, 36000) g`).join("; ")}; commit`);
}
await db.exec("begin; set local role app_huge; create table app_huge.big (id bigint primary key, body text, at timestamptz not null default now()); commit");
for (let i = 0; i < 12; i++) await db.exec(`begin; set local role app_huge; insert into app_huge.big (id, body) select g, ${row100} from generate_series(${i * 1_000_000 + 1}, ${(i + 1) * 1_000_000}) g; commit`);
builtMs = performance.now() - t0;
for (const t of tests) {
  await makeApp(db, t, { kindOf: "test", ofApp: "huge", org: "org_huge" });
  for (let i = 0; i < TABLES; i += 50)
    await db.exec(`begin; set local role app_${t}; ${Array.from({ length: 50 }, (_, k) => `create table app_${t}.t${i + k} (id bigint primary key, body text, at timestamptz not null default now()); insert into app_${t}.t${i + k} (id, body) select g, 'x' from generate_series(1, 100) g`).join("; ")}; commit`);
}
t0 = performance.now();
for (const [app, n] of [["o1", 1_000_000], ["huge", 1_000_000], ["o2", 1_000_000]] as const)
  await db.exec(`insert into public.app_step_writes (app_id, org_id, execution_id, step, position, result) select '${app}', 'org_${app}', 'exec_' || (g / 20), 'step_' || (g % 20), 0, jsonb_build_object('rows', g, 'note', md5(g::text)) from generate_series(1, ${n}) g`);
for (const t of tests) await db.exec(`insert into public.app_step_writes (app_id, org_id, execution_id, step, position, result) select '${t}', 'org_huge', 'exec_' || (g / 20), 'step_' || (g % 20), 0, jsonb_build_object('rows', g) from generate_series(1, 10000) g`);
receiptsMs = performance.now() - t0;
}
await boot.exec("checkpoint");
await boot.exec("analyze public.app_step_writes");
const sizeOf = async (schema: string) => (await boot.q("select coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint as b, count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r'", [schema]))[0];
const live = await sizeOf("app_huge");
const [files] = await boot.q("select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app_huge' and c.relfilenode <> 0");
row("the live database", `${live.n} tables, ${mb(Number(live.b))}`, `relations with a file of their own: ${files.n}`, REUSE ? "built by the run before" : `built in ${Math.round(builtMs / 1000)} s`);
row("its largest table", mb(Number((await boot.q("select pg_total_relation_size('app_huge.big') as b"))[0].b)), "files of its heap", host(`docker exec ${CONTAINER} sh -c 'ls ${dirs.d}/base/${oid}/'$(docker exec ${CONTAINER} psql -U ${BOOT_ROLE} -d agentes -Atc "select relfilenode from pg_class where oid = 'app_huge.big'::regclass")'* | wc -l'`).out.trim());
for (const t of tests) {
  const s = await sizeOf(`app_${t}`);
  row(`Test database ${t}`, `${s.n} tables, ${mb(Number(s.b))}`);
}
const receipts = async () => (await boot.q("select pg_total_relation_size('public.app_step_writes') as b, (select count(*) from public.app_step_writes)::int as n, (select count(*) from public.app_step_writes where app_id = 'huge')::int as mine"))[0];
const r0 = await receipts();
row("Step receipts", `${r0.n} rows, ${mb(Number(r0.b))}`, `of this app: ${r0.mine}`, REUSE ? "" : `written in ${Math.round(receiptsMs / 1000)} s`);
const d0 = disk();
row("on disk", `the database's folder ${mb(d0.base)}`, `the write-ahead log ${mb(d0.wal)}`);
const [limits] = await boot.q("select current_setting('max_locks_per_transaction')::int as per, current_setting('max_connections')::int as conns, current_setting('max_wal_size') as wal, current_setting('checkpoint_timeout') as cp");
row("the server's settings", `locks one transaction can count on: ${limits.per} × ${limits.conns} = ${limits.per * limits.conns}`, `max_wal_size ${limits.wal}`, `checkpoint_timeout ${limits.cp}`);

// A connection of the apps' pool that has read the largest table and now sits idle, as a pooled connection does.
const idle = await open(appsUrl());
await idle.q(`select ${fn("huge", "json")}($1)`, ["select count(*) as n, max(length(body)) as l from big"]);
const [{ pid: idlePid }] = await idle.q("select pg_backend_pid() as pid");
const openFiles = () => host(`docker exec -u postgres ${CONTAINER} sh -c 'ls -l /proc/${idlePid}/fd 2>/dev/null | grep -c "base/${oid}/" || true'`).out.trim();
const deletedOpen = () => host(`docker exec -u postgres ${CONTAINER} sh -c 'ls -l /proc/${idlePid}/fd 2>/dev/null | grep -c "(deleted)" || true'`).out.trim();

// While a step runs: the locks its session holds, other apps' calls, other apps' receipts.
const watch = async (deleter: number, run: () => Promise<unknown>) => {
  let stop = false;
  let peak = 0, peakX = 0, waiting = 0, everyone = 0;
  const lockWatch = (async () => {
    const w = await open(url(BOOT_ROLE));
    while (!stop) {
      const got = await attempt(() => w.q("select count(*)::int as n, count(*) filter (where mode = 'AccessExclusiveLock')::int as x, (select count(*) from pg_locks where not granted)::int as waiting, (select count(*) from pg_locks)::int as everyone from pg_locks where pid = $1", [deleter]));
      if (got.ok) {
        const l = got.value[0];
        peak = Math.max(peak, l.n);
        peakX = Math.max(peakX, l.x);
        waiting = Math.max(waiting, l.waiting);
        everyone = Math.max(everyone, l.everyone);
      }
      await sleep(10);
    }
    await w.close();
  })();
  const calls: number[] = [];
  let failed = 0;
  let why = "";
  const callWatch = (async () => {
    const c = await open(appsUrl());
    let i = 0;
    while (!stop) {
      const a = others[i++ % others.length]!;
      const t = performance.now();
      const r = await attempt(() => c.q(`select ${fn(a, "json")}($1)`, ["select v from t where id = 1"]));
      if (!r.ok) {
        failed++;
        why ||= r.error.slice(0, 70);
      }
      calls.push(performance.now() - t);
      await sleep(2);
    }
    await c.close();
  })();
  const writes: number[] = [];
  let writesFailed = 0;
  const receiptWatch = (async () => {
    const c = await open();
    let i = 0;
    while (!stop) {
      const t = performance.now();
      const r = await attempt(() => c.q("insert into public.app_step_writes (app_id, org_id, execution_id, step, position, result) values ('o3', 'org_o3', $1, 's', 0, '{}')", [`live_${performance.now()}_${i++}`]));
      if (!r.ok) {
        writesFailed++;
        why ||= r.error.slice(0, 70);
      }
      writes.push(performance.now() - t);
      await sleep(2);
    }
    await c.close();
  })();
  await sleep(150);
  const t = performance.now();
  const r = await attempt(run);
  const took = performance.now() - t;
  await sleep(50);
  stop = true;
  await Promise.all([lockWatch, callWatch, receiptWatch]);
  return { took, ok: r.ok, error: r.ok ? "" : r.error, peak, peakX, waiting, everyone, calls: `${ms(median(calls))} / ${ms(pct(calls, 99))} / ${ms(Math.max(...calls))} ms over ${calls.length}${failed ? `, ${failed} FAILED: ${why}` : ""}`, writes: `${ms(median(writes))} / ${ms(Math.max(...writes))} ms over ${writes.length}${writesFailed ? `, ${writesFailed} FAILED: ${why}` : ""}` };
};
const del = await open();
const [{ pid: delPid }] = await del.q("select pg_backend_pid() as pid");
const quiet = await watch(delPid, () => sleep(1500));
const dropFns = (app: string) => KINDS.map((k) => `drop function if exists ${fn(app, k)}${ARGS[k]}`).join("; ");

section("2. Everything in one transaction (functions, the four schemas, the roles, the receipts, the list's rows), then rolled back");
{
  const all = ["huge", ...tests];
  const r = await watch(delPid, () =>
    del.exec(`begin; ${all.map((a) => `${dropFns(a)}; set local role app_${a}; drop schema app_${a} cascade; reset role`).join("; ")}; delete from public.app_step_writes where app_id in (${all.map((a) => `'${a}'`).join(", ")}); delete from public.apps where id in (${all.map((a) => `'${a}'`).join(", ")}); select pg_sleep(0.3); rollback`),
  );
  if (!r.ok) await attempt(() => del.exec("rollback"));
  row("result", r.ok ? `it would have run: ${ms(r.took - 300)} ms to the end` : `REFUSED after ${ms(r.took)} ms: ${r.error.slice(0, 160)}`, `locks its session held at most: ${r.peak} (of them exclusive on a table or index: ${r.peakX})`, `locks held on the whole server at most: ${r.everyone}`);
  row("other apps' calls meanwhile (median / 99th / slowest)", r.calls, "with nothing going on", quiet.calls);
  row("other apps' receipts written meanwhile (median / slowest)", r.writes, "with nothing going on", quiet.writes);
  row("still there afterwards", `${(await sizeOf("app_huge")).n} tables of the live database`);
}

section("3. Step by step, each its own transaction");
row("step", "time", "locks its session held at most (exclusive ones)", "other apps' calls meanwhile (median / 99th / slowest)", "other apps' receipts meanwhile (median / slowest)", "the database's folder afterwards", "the write-ahead log it wrote");
const step = async (name: string, sql: string) => {
  const from = await lsn();
  const r = await watch(delPid, () => del.exec(sql));
  if (!r.ok) await attempt(() => del.exec("rollback"));
  const d = disk();
  row(name, r.ok ? `${ms(r.took)} ms` : `REFUSED: ${r.error.slice(0, 120)}`, `${r.peak} (${r.peakX})`, r.calls, r.writes, mb(d.base), mb(await walSince(from)));
  return r;
};
row("before", "", "", quiet.calls, quiet.writes, mb(disk().base), "");
for (const t of tests) await step(`Test database ${t}: its functions and its schema`, `begin; ${dropFns(t)}; set local role app_${t}; drop schema app_${t} cascade; commit`);
row("the idle connection that read the largest table", `files of the database it holds open: ${openFiles()}`);
await step("the live database: its functions and its schema (500 tables, 5 GB)", `begin; ${dropFns("huge")}; set local role app_huge; drop schema app_huge cascade; commit`);
const afterCommit = disk();
row("the idle connection now", `files of the database it holds open: ${openFiles()}`, `of them already deleted: ${deletedOpen()}`);
await idle.q("select 1");
const afterIdleQuery = disk();
row("after that connection's next statement", `it holds open: ${openFiles()}, deleted: ${deletedOpen()}`, "the database's folder", mb(afterIdleQuery.base));
await idle.close();
await sleep(300);
const afterIdleClosed = disk();
await boot.exec("checkpoint");
const afterCheckpoint = disk();
await step("the roles", `drop role app_huge, ${tests.map((t) => `app_${t}`).join(", ")}`);
await step("the list's rows", `delete from public.apps where id in ('huge', ${tests.map((t) => `'${t}'`).join(", ")})`);
const rBefore = await receipts();
await step("the Step receipts of the app and its tests (1,030,000 rows), one statement", `delete from public.app_step_writes where app_id in ('huge', ${tests.map((t) => `'${t}'`).join(", ")})`);
const rAfter = await receipts();
t0 = performance.now();
await boot.exec("vacuum public.app_step_writes");
const vacMs = performance.now() - t0;
const rVac = await receipts();
// The same number of receipts again, deleted in batches, to see the other way.
await db.exec("insert into public.app_step_writes (app_id, org_id, execution_id, step, position, result) select 'gone', 'org_gone', 'exec_' || (g / 20), 'step_' || (g % 20), 0, jsonb_build_object('rows', g, 'note', md5(g::text)) from generate_series(1, 1000000) g");
const rRefill = await receipts();
{
  const from = await lsn();
  const r = await watch(delPid, async () => {
    for (;;) {
      const n = await del.q("with gone as (delete from public.app_step_writes where ctid in (select ctid from public.app_step_writes where app_id = 'gone' limit 20000) returning 1) select count(*)::int as n from gone");
      if (n[0].n === 0) break;
    }
  });
  row("a million receipts again, deleted 20,000 at a time", `${ms(r.took)} ms`, `${r.peak} (${r.peakX})`, r.calls, r.writes, mb(disk().base), mb(await walSince(from)));
}

section("4. When the disk came back");
row("moment", "the database's folder", "given back since the start");
row("before anything", mb(d0.base), "");
row("at the commit that dropped the live schema", mb(afterCommit.base), mb(d0.base - afterCommit.base));
row("after the idle connection ran its next statement", mb(afterIdleQuery.base), mb(d0.base - afterIdleQuery.base));
row("after that connection closed", mb(afterIdleClosed.base), mb(d0.base - afterIdleClosed.base));
row("after the next checkpoint", mb(afterCheckpoint.base), mb(d0.base - afterCheckpoint.base));
row("the receipts' table", `before the delete ${mb(Number(rBefore.b))} (${rBefore.n} rows)`, `after it ${mb(Number(rAfter.b))} (${rAfter.n} rows)`, `after VACUUM (${ms(vacMs)} ms) ${mb(Number(rVac.b))}`, `after a million more rows went in: ${mb(Number(rRefill.b))} (the room was used again)`);
row("the write-ahead log", `at the start ${mb(d0.wal)}`, `now ${mb(disk().wal)}`);
row("left of the app", JSON.stringify((await boot.q("select (select count(*) from pg_namespace where nspname like 'app\\_huge%')::int as schemas, (select count(*) from pg_roles where rolname like 'app\\_huge%')::int as roles, (select count(*) from pg_proc where proname like 'huge%')::int as functions, (select count(*) from public.apps where id like 'huge%')::int as rows_of_the_list, (select count(*) from public.app_step_writes where app_id like 'huge%')::int as receipts"))[0]));

console.log("\ndone");
process.exit(0);
