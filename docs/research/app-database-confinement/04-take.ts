// Throwaway probe: what a hostile statement that passes the allow-list can take inside its time limit.
// PostgreSQL only (PGlite stops no statement). The container has 3 GB and 4 CPUs.
// Usage: bun 04-take.ts [oom]
import { allow, type Mode, prepare } from "./allow";
import { call, runChecked } from "./call";
import { schemaOf } from "./design";
import { attempt, type Db, mb, openPg, row, section, serverUrl, sleep } from "./lib";
import { open } from "./setup";

const CONTAINER = process.env.PG_CONTAINER ?? "appdb-pg";
const sh = (cmd: string) => Bun.spawnSync(["docker", "exec", CONTAINER, "sh", "-c", cmd], { stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();
const peakOf = (pid: number) => Number(sh(`grep VmHWM /proc/${pid}/status`).replace(/\D/g, "")) * 1024;
const cpu = () => Number(/usage_usec (\d+)/.exec(sh("cat /sys/fs/cgroup/cpu.stat"))?.[1] ?? 0) / 1e6;
const tmpNow = () => Number(sh("du -sb /var/lib/postgresql/18/docker/base/pgsql_tmp 2>/dev/null | cut -f1") || 0);

const db = await open("pg", { apps: ["a1", "a2"] });
console.log(`PostgreSQL ${(await db.q("select current_setting('server_version') as v"))[0].v}; work_mem ${(await db.q("show work_mem"))[0].work_mem}; temp_file_limit ${(await db.q("show temp_file_limit"))[0].temp_file_limit}; max_locks_per_transaction ${(await db.q("show max_locks_per_transaction"))[0].max_locks_per_transaction}; max_connections ${(await db.q("show max_connections"))[0].max_connections}; container ${process.env.PG_MEMORY ?? "3 GB with swap"}, 4 CPUs`);
// A killed backend makes the driver throw from a timer of its own.
process.on("uncaughtException", () => {});
await call(db, "a1", "create table filler (id bigint primary key, pad bytea)", [], "migration");
await call(db, "a1", "create table words (id bigint primary key, body text)", [], "migration");
await call(db, "a1", "insert into words select g, md5(g::text) || ' ' || md5((g + 1)::text) from generate_series(1, 300000) g", [], "write", 30000);
const sizeOf = async (app: string) => Number((await db.q("select coalesce(sum(pg_total_relation_size(c.oid)), 0) as b from pg_class c where c.relnamespace = $1::regnamespace and c.relkind in ('r', 'm')", [schemaOf(app)]))[0].b);
const wal = async () => Number((await db.q("select pg_current_wal_lsn() - '0/0'::pg_lsn as b"))[0].b);

/** One hostile statement on a connection of its own, so the backend's peak memory is that statement's. */
async function take(name: string, text: string, mode: Mode, ms: number) {
  const v = await allow(text, mode, "app_a1");
  if (!v.ok) return row(name, `THE ALLOW-LIST REFUSES IT: ${v.reason}`);
  // If an earlier statement took the server down, wait for it.
  for (let i = 0; i < 600 && !(await attempt(() => db.q("select 1"))).ok; i++) await sleep(100);
  const conn = await openPg(serverUrl());
  const pid = Number((await conn.q("select pg_backend_pid() as p"))[0].p);
  const base = peakOf(pid);
  const [size0, wal0, cpu0] = [await sizeOf("a1"), await wal(), cpu()];
  let tmpPeak = 0;
  let running = true;
  const sampler = (async () => {
    while (running) {
      tmpPeak = Math.max(tmpPeak, tmpNow());
      await sleep(100);
    }
  })();
  const t0 = performance.now();
  const a = await attempt(() => call(conn, "a1", text, [], mode, ms));
  const wall = performance.now() - t0;
  running = false;
  await sampler;
  const alive = await attempt(() => conn.q("select 1"));
  const peak = alive.ok ? peakOf(pid) : Number.NaN;
  const [size1, wal1, cpu1] = [await sizeOf("a1"), await wal(), cpu()];
  await attempt(() => conn.close());
  const ended = !a.ok ? `the connection failed: ${a.error.slice(0, 60)}` : a.value.ok ? "finished" : a.value.reason.slice(0, 70);
  row(name, `limit ${ms} ms`, `ended after ${Math.round(wall)} ms: ${ended}`, `backend peak ${Number.isNaN(peak) ? "gone" : `+${mb(Math.max(0, peak - base))}`}`, `temp files ${mb(tmpPeak)}`, `the app's tables ${size1 - size0 >= 0 ? "+" : ""}${mb(size1 - size0)}`, `WAL +${mb(wal1 - wal0)}`, `CPU ${(cpu1 - cpu0).toFixed(1)} s`);
}

const only = (process.env.SECTIONS ?? "").split(",").filter(Boolean).map(Number);
const want = (n: number) => only.length === 0 || only.includes(n);
if (process.argv[2] !== "oom") {
  if (want(1)) {
  section("1. Memory of the backend (work_mem is 4 MB; nothing else caps it)");
  await take("a control: one row", "select 1", "read", 2000);
  await take("one value of 1 GB", "select length(repeat('x', 1000000000)) as n", "read", 2000);
  await take("an array aggregated from a series", "select cardinality(array_agg(g)) from generate_series(1, 300000000) g", "read", 2000);
  await take("the same with ten times the limit", "select cardinality(array_agg(g)) from generate_series(1, 300000000) g", "read", 20000);
  await take("a string aggregated to its 1 GB ceiling", "select length(string_agg(repeat('x', 1000000), '')) from generate_series(1, 2000) g", "read", 5000);
  await take("a JSON array aggregated", "select jsonb_array_length(jsonb_agg(g)) from generate_series(1, 100000000) g", "read", 5000);
  await take("sixteen arrays aggregated at once", "select count(*) from (select array_agg(g) as a from generate_series(1, 64000000) g group by g % 16) x", "read", 20000);
  await take("a recursive query that doubles a string", "with recursive r(n, s) as (select 1, repeat('x', 1000000) union all select n + 1, s || s from r where n < 12) select max(length(s)) from r", "read", 5000);
  await take("two values of 500 MB side by side", "select length(a.x) + length(b.y) from (select repeat('x', 500000000) as x) a, (select repeat('y', 500000000) as y) b", "read", 5000);

  }
  if (want(2)) {
  section("2. Temp files (temp_file_limit is unlimited by default, and only a superuser may set it)");
  await take("a series counted (it is written out first)", "select count(*) from generate_series(1, 2000000000)", "read", 2000);
  await take("the same with ten times the limit", "select count(*) from generate_series(1, 2000000000)", "read", 20000);
  await take("a sort of wide rows", "select count(*) from (select g, repeat('x', 1000) as pad from generate_series(1, 100000000) g order by pad, g desc) x", "read", 20000);
  await take("a join of two series", "select count(*) from generate_series(1, 50000000) a join generate_series(1, 50000000) b on a = b", "read", 20000);

  }
  if (want(3)) {
  section("3. Rows written past any size cap (the cap is read after the fact)");
  const wide = (from: number, to: number) => `insert into filler select g, convert_to(md5(g::text) || md5((g + 1)::text) || md5((g + 2)::text) || md5((g + 3)::text) || md5((g + 4)::text) || md5((g + 5)::text) || md5((g + 6)::text) || md5((g + 7)::text), 'UTF8') from generate_series(${from}, ${to}) g`;
  const vacuum = async () => {
    // One connection for the three: on another one of the pool the VACUUM would run as the server, which does not own
    // the table, and PostgreSQL only warns ("permission denied to vacuum, skipping it").
    const one = await (db.raw as any).reserve();
    try {
      await one.unsafe("set role app_a1");
      await one.unsafe("vacuum app_a1.filler");
      await one.unsafe("reset role");
    } finally { one.release(); }
  };
  const parts = async () => {
    const r = (await db.q("select pg_relation_size(c.oid) as heap, pg_indexes_size(c.oid) as idx, pg_total_relation_size(c.oid) as total from pg_class c where c.oid = (select oid from pg_class where relname = 'filler' and relnamespace = 'app_a1'::regnamespace)"))[0];
    return `the table itself ${mb(Number(r.heap))} | its indexes ${mb(Number(r.idx))}`;
  };
  const before = await sizeOf("a1");
  await take("an insert that finishes inside the limit (100,000 rows of 256 bytes)", wide(1, 100000), "write", 2000);
  await take("every row rewritten in place", "update filler set pad = pad || '\\x00'", "write", 2000);
  await take("an insert of 3,000,000 rows, cut off by the limit", wide(1000000, 4000000), "write", 2000);
  row("the app's size right after the cancelled insert: what it wrote is still counted", `+${mb((await sizeOf("a1")) - before)}`, await parts());
  await vacuum();
  row("after a VACUUM (run by the server as the app's role, outside a transaction)", `+${mb((await sizeOf("a1")) - before)}`, await parts());
  await take("a migration's insert (the longer limit), cut off", wide(10000000, 100000000), "migration", 30000);
  row("the app's size right after", `+${mb((await sizeOf("a1")) - before)}`, await parts());
  await vacuum();
  row("after a VACUUM", `+${mb((await sizeOf("a1")) - before)}`, await parts());
  }

  if (want(4)) {
  section("4. The time limit itself: how late the cancel lands, and how many CPUs one statement takes");
  await take("a count over a long series", "select count(*) from generate_series(1, 10000000000)", "read", 500);
  await take("a regular expression that backtracks", "select count(*) from regexp_matches(repeat('a', 5000) || 'b', '(a|aa)+c', 'g')", "read", 500);
  await take("md5 of 1 GB", "select md5(repeat('x', 1000000000))", "read", 500);
  await take("sha512 of 1 GB", "select length(sha512(convert_to(repeat('x', 1000000000), 'UTF8')))", "read", 500);
  await take("a text search vector of 200 MB", "select length(to_tsvector('simple', repeat('word ', 40000000)))", "read", 500);
  await take("a pattern replaced over 500 MB", "select length(regexp_replace(repeat('ab', 250000000), 'b', 'c', 'g'))", "read", 500);
  await take("a cross join of the app's own table", "select count(*) from words a, words b where a.body < b.body", "read", 2000);

  }
  if (want(5)) {
  section("5. The lock table (64 locks a transaction x 100 connections), from one migration in one transaction");
  const other = await openPg(serverUrl());
  for (const n of [1000, 2500, 4000, 8000]) {
    let othersFailed = 0;
    let othersRan = 0;
    let probing = true;
    const prober = (async () => {
      while (probing) {
        const r = await attempt(() => other.exec("begin; lock table public.apps in share row exclusive mode; commit"));
        if (r.ok) othersRan++;
        else {
          othersFailed++;
          await attempt(() => other.exec("rollback"));
        }
        await sleep(20);
      }
    })();
    const t0 = performance.now();
    let locks = 0;
    const r = await attempt(() =>
      db.tx(async (t) => {
        await t.exec("set local statement_timeout = 30000");
        for (let i = 0; i < n; i++) {
          const v = await prepare(`create table lots_${n}_${i} (id bigint primary key, v text)`, [], "migration", "app_a1");
          if (!v.ok) throw new Error(v.reason);
          await runChecked(t, "a1", v.text!, false);
        }
        locks = Number((await t.q("select count(*)::int as n from pg_locks where pid = pg_backend_pid()"))[0].n);
        throw new Error("rolled back on purpose");
      }),
    );
    probing = false;
    await prober;
    row(`a migration that makes ${n} tables`, `${Math.round(performance.now() - t0)} ms`, r.ok ? "" : r.error.slice(0, 60), `locks it held at the end ${locks || "n/a"}`, `another session's lock meanwhile: ${othersRan} taken, ${othersFailed} refused`);
  }
  await other.close();

  }
  if (want(6)) {
  section("6. The answer: what reaches the server's own process");
  for (const [name, text] of [
    ["an answer of 10 MB", "select repeat('x', 10000000) as v"],
    ["an answer of 100 MB", "select repeat('x', 100000000) as v"],
    ["an answer of 400 MB", "select repeat('x', 100000000) as v from generate_series(1, 4)"],
    ["an answer of 2 million small rows", "select g, md5(g::text) as m from generate_series(1, 2000000) g"],
  ] as const) {
    const before = process.memoryUsage().rss;
    const t0 = performance.now();
    const a = await attempt(() => call(db, "a1", text, [], "read", 20000));
    const n = a.ok && a.value.ok ? a.value.rows!.length : 0;
    row(name, `${Math.round(performance.now() - t0)} ms`, a.ok ? (a.value.ok ? `${n} rows arrived` : a.value.reason.slice(0, 70)) : a.error.slice(0, 70), `this process grew by ${mb(Math.max(0, process.memoryUsage().rss - before))}`);
    Bun.gc(true);
  }
  }
} else {
  section("7. Past the container's memory (PG_CONTAINER, no swap): what one statement does to every other session");
  const bystander = await openPg(serverUrl());
  await bystander.q("select 1");
  const oomBefore = sh("cat /sys/fs/cgroup/memory.events | grep oom_kill");
  const t0 = performance.now();
  const a = await attempt(() => call(db, "a1", "select length(a.x)::bigint + length(b.x) + length(c.x) + length(d.x) as n from (select repeat('a', 1000000000) as x) a, (select repeat('b', 1000000000) as x) b, (select repeat('c', 1000000000) as x) c, (select repeat('d', 1000000000) as x) d", [], "read", 20000));
  const failedAt = performance.now() - t0;
  row("four values of 1 GB in one row", `ended after ${Math.round(failedAt)} ms`, a.ok ? (a.value.ok ? `finished: ${JSON.stringify(a.value.rows)}` : a.value.reason.slice(0, 90)) : `the connection failed: ${a.error.slice(0, 90)}`);
  const by = await attempt(() => bystander.q("select 1"));
  row("another session that was idle", by.ok ? "still answers" : `lost: ${by.error.slice(0, 90)}`);
  let back = 0;
  for (let i = 0; i < 600; i++) {
    const c = await attempt(async () => {
      const x = await openPg(serverUrl());
      await x.q("select 1");
      await x.close();
    });
    if (c.ok) {
      back = performance.now() - t0;
      break;
    }
    await sleep(50);
  }
  row("a new connection is accepted again", `${Math.round(back)} ms after the statement began`, `${Math.round(back - failedAt)} ms after it failed`);
  row("the container's count of out-of-memory kills", `before: ${oomBefore}`, `after: ${sh("cat /sys/fs/cgroup/memory.events | grep oom_kill")}`);
  await attempt(() => bystander.close());
}
await attempt(() => db.close());
console.log("\ndone");
