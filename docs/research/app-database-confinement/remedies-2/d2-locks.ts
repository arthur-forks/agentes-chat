// Throwaway probe: room for locks. 500 apps with three Test databases each (20,000 tables), dumped at several values of
// max_locks_per_transaction: which lets the dump pass, how many locks one session can really take at each, what shared
// memory each costs, what else fits while a dump holds its locks, and the server's report at start.
// Usage: ./run.sh d2-locks <super|managed>
import { app, attempt, BOOT_ROLE, container, type Db, done, dropApp, fresh, header, id, mb, ms, open, part, PASSWORD, restart, roleOf, row, schemaOf, section, setup, sleep, SMALL, stat, timed, tx, url } from "./lib";

const REPS = SMALL ? 2 : 5;
const APPS = SMALL ? 25 : 500;
let db: Db, boot: Db;
const connect = async () => {
  db = await open();
  boot = await open(url(BOOT_ROLE));
};
await fresh();
await connect();
await header(db, "Room for locks");
await setup(db);

section("1. What is built");
{
  const ten = Array.from({ length: 10 }, (_, i) => [`create table t${i} (id bigint primary key, body text, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]).flat();
  const took = await timed(async () => {
    const names = Array.from({ length: APPS }, (_, i) => [`a${i}`, `a${i}_t1`, `a${i}_t2`, `a${i}_t3`].map((n) => [n, n.includes("_") ? `a${i}` : undefined] as const)).flat();
    // Three at once: each hand-over takes the one lock, so more would only wait.
    const cs = await Promise.all([1, 2, 3].map(() => open()));
    await Promise.all(cs.map(async (c, k) => {
      for (let i = k; i < names.length; i += cs.length) await app(c, names[i]![0], ten, names[i]![1]);
      await c.close();
    }));
  });
  const [n] = await boot.q("select (select count(*) from pg_class where relkind in ('r','p') and relnamespace <> 'pg_catalog'::regnamespace and relnamespace <> 'information_schema'::regnamespace and relnamespace <> 'pg_toast'::regnamespace)::int as tables, (select count(*) from public.apps)::int as databases, pg_database_size(current_database()) as size");
  row(`${n.databases} databases`, `${n.tables} tables`, mb(Number(n.size)), `built in ${ms(took / 1000)} s`);
}

/** How many locks one session gets before "out of shared memory", with nobody else at work. */
const capacity = async () => {
  const c = await open(url(BOOT_ROLE));
  const [{ n }] = await c.q("select 0 as n");
  let taken = Number(n);
  await attempt(() => c.tx(async (t) => {
    for (;;) {
      await t.q("select count(pg_advisory_xact_lock(778, g)) from generate_series($1::int, $2::int) g", [taken, taken + 99]);
      taken += 100;
    }
  }));
  await c.close();
  return taken;
};
const dumpCmd = (file = "d.dump") => ["docker", "exec", "-e", `PGPASSWORD=${PASSWORD}`, container, "sh", "-c", `pg_dump -h 127.0.0.1 -U ${BOOT_ROLE} -d agentes -Fc -f /tmp/${file} 2>&1`];
/** A dump, and the most locks its session held, looked at from outside while it ran. */
async function dump(look = false): Promise<{ ok: boolean; ms: number; said: string; locks: number }> {
  const t = performance.now();
  const p = Bun.spawn(dumpCmd(), { stdout: "pipe", stderr: "pipe" });
  let running = true, locks = 0;
  const watch = (async () => {
    while (look && running) {
      const [r] = await boot.q("select count(*)::int as n from pg_locks l join pg_stat_activity a using (pid) where a.application_name = 'pg_dump'");
      locks = Math.max(locks, r.n);
      await sleep(100);
    }
  })();
  const out = await new Response(p.stdout).text();
  const code = await p.exited;
  const took = performance.now() - t;
  running = false;
  await watch;
  return { ok: code === 0, ms: took, said: out.split("\n").find((l) => /error/i.test(l))?.slice(0, 120) ?? "", locks };
}

if (part(1) || part(4)) {
  section("2. The dump at each value, and what each costs");
  row("max_locks_per_transaction", "room by the documented rule (× connections)", "locks one session really got, nobody else at work", `dumps that ended well, of ${REPS}`, "a dump took", "locks the dump held at most", "shared memory of the whole server", "of which each connection's own fast slots");
  for (const locks of [...(part(1) ? [64, 96, 128, 192] : []), ...(part(4) ? [256, 512, 1024] : [])]) {
    await db.close();
    await boot.close();
    restart(locks);
    await connect();
    const [s] = await boot.q("select current_setting('max_locks_per_transaction')::int * (current_setting('max_connections')::int + current_setting('max_prepared_transactions')::int) as room, pg_size_bytes(current_setting('shared_memory_size')) as shared");
    const [a] = await boot.q("select coalesce(sum(allocated_size), 0)::bigint as fast from pg_shmem_allocations where name ilike '%fast-path%'");
    const rs = [];
    for (let i = 0; i < REPS; i++) rs.push(await dump(i === 0));
    const got = await capacity(); // last: what it takes from the free shared memory stays with the lock tables
    const good = rs.filter((r) => r.ok);
    row(locks, s.room, got, `${good.length}${good.length < REPS ? ` (${rs.find((r) => !r.ok)?.said})` : ""}`, stat(good.slice(good.length > 1 ? 1 : 0).map((r) => r.ms)), rs[0]!.locks, mb(Number(s.shared)), mb(Number(a.fast)));
  }
}

if (part(2)) {
  section("3. What else fits while a dump holds its locks (256)");
  await db.close();
  await boot.close();
  restart(256);
  await connect();
  // A dump that has taken its locks and goes no further: the same LOCK TABLE statements in a session of our own.
  const c = await open(url(BOOT_ROLE));
  let release = () => {};
  let ready = () => {};
  const locked = new Promise<void>((r) => (ready = r));
  const held = attempt(() => c.tx(async (t) => {
    const tables = (await t.q("select format('%I.%I', n.nspname, c.relname) as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'")).map((r) => r.t as string);
    for (let i = 0; i < tables.length; i += 500) await t.exec(`lock table ${tables.slice(i, i + 500).join(", ")} in access share mode`);
    ready();
    await new Promise<void>((r) => (release = r));
  }));
  await Promise.race([locked, held]);
  row("locks held in the place of a dump", (await boot.q("select count(*)::int as n from pg_locks l where mode = 'AccessShareLock' and pid <> pg_backend_pid()"))[0].n);
  // The largest app the Guards allow, made while the dump holds: 200 tables, 400 indexes, in one App migration; then deleted.
  const guards = Array.from({ length: 200 }, (_, i) => [`create table t${i} (id bigint generated always as identity primary key, body text not null, parent bigint${i % 100 ? ` references t${i - 1}(id)` : ""}, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]).flat();
  const wide = Array.from({ length: 200 }, (_, i) => `create table t${i} (id bigint primary key, ${Array.from({ length: 199 }, (_, k) => `c${k} text not null default ''`).join(", ")})`);
  const names = (n: number) => Array.from({ length: n }, (_, i) => `app_new.t${i}`).join(", ");
  row("what", "outcome", "locks it held");
  for (const [what, migration, batch] of [["an App migration of 200 tables, 400 indexes and their foreign keys", guards, 100], ["an App migration of 200 tables of 200 columns, each NOT NULL with a default", wide, 100]] as const) {
    let n = 0;
    const count = async (t: Db) => (await t.q("select count(*)::int as n from pg_locks where pid = pg_backend_pid()"))[0].n as number;
    await app(db, "new");
    const made = await attempt(() => db.tx(async (t) => {
      await t.exec([`set local role ${id(roleOf("new"))}`, `set local search_path = ${id(schemaOf("new"))}`, ...migration].join(";"));
      n = await count(t);
    }));
    row(what, made.ok ? "ran" : `FAILED: ${made.error}`, n);
    if (made.ok) {
      const gone = await attempt(() => db.tx(async (t) => {
        await t.exec(`set local role ${id(roleOf("new"))}; drop table ${names(batch)} cascade`);
        n = await count(t);
      }));
      row(`  a deletion batch of ${batch} of them`, gone.ok ? "ran" : `FAILED: ${gone.error}`, n);
    }
    // Dropped a few at a time: it may not fit otherwise.
    for (let i = 0; i < 200; i += 10) await tx(db, [`set local role ${id(roleOf("new"))}`, `drop table if exists ${Array.from({ length: 10 }, (_, k) => `app_new.t${i + k}`).join(", ")} cascade`]);
    for (const s of dropApp("new")) await db.exec(s);
  }
  release();
  await held;
  await c.close();
}

if (part(3)) {
  section("4. The server's report at start");
  // What a server's user can read, and what it takes to read it with 20,000 tables.
  const REPORT = `select count(*)::int as tables, current_setting('max_locks_per_transaction')::int * (current_setting('max_connections')::int + current_setting('max_prepared_transactions')::int) as room
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'`;
  row("max_locks_per_transaction", "tables a dump would lock", "the documented room", "tables against the room", "the report as decided (past half the room)", "the dump", "the report took");
  for (const locks of [64, 128, 256, 512]) {
    await db.close();
    await boot.close();
    restart(locks);
    await connect();
    const times: number[] = [];
    let r: any;
    for (let i = 0; i < REPS * 2; i++) times.push(await timed(async () => ([r] = await db.q(REPORT))));
    const d = await dump();
    row(locks, r.tables, r.room, `${Math.round((100 * r.tables) / r.room)}%`, r.tables * 2 > r.room ? "said" : "not said", d.ok ? "passed" : "FAILED", stat(times));
  }
}
done();
