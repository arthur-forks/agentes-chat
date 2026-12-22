// Throwaway probe: deleting an app in batches of tables. How many locks a batch holds, by the shape of the tables; the
// time for apps of 500 and 5,000 tables and for the largest app the Guards allow; what other apps' calls see meanwhile;
// a step that fails halfway and is tried again; and a dump taken at the same time.
// Usage: ./run.sh d1-delete <super|managed>     SMALL=1 runs it small, to see that it works.
import { app, AppsPool, attempt, BOOT_ROLE, container, type Db, dist, done, dropApp, errorsText, fresh, header, heldLocks, id, median, ms, open, PASSWORD, restart, roleOf, part, row, schemaOf, section, setup, sleep, SMALL, stat, timed, traffic, tx, url } from "./lib";

const REPS = SMALL ? 2 : 5;
const POLITE = "waits while a dump is connected", SHARED = "the dump holds one advisory lock while it runs, each batch takes it", AGAIN = "a dump that failed runs again at once, 3 times at most";
const OTHERS = Array.from({ length: 20 }, (_, i) => `o${i}`);
let db: Db, boot: Db;
const connect = async () => {
  db = await open();
  boot = await open(url(BOOT_ROLE));
};
await fresh();
await connect();
await header(db, "Deleting an app in batches");
await setup(db);
for (const o of OTHERS) await app(db, o, ["create table t (id bigint generated always as identity primary key, v text)", "insert into t (v) select 'row ' || g from generate_series(1, 200) g"]);

const room64 = (per: number) => per * 100;
type Shape = "plain" | "guards" | "wide";
/** plain: 3 columns and a key. guards: two indexes, a foreign key to the table before. wide: 200 columns, each NOT NULL with a default. */
const tableOf = (shape: Shape, i: number): string[] =>
  shape === "plain"
    ? [`create table t${i} (id bigint primary key, body text, at timestamptz not null default now())`]
    : shape === "guards"
      ? [`create table t${i} (id bigint generated always as identity primary key, body text not null, parent bigint${i % 100 ? ` references t${i - 1}(id)` : ""}, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]
      : [`create table t${i} (id bigint primary key, ${Array.from({ length: 199 }, (_, c) => `c${c} text not null default ''`).join(", ")})`];
const build = async (name: string, shape: Shape, tables: number, ofApp?: string) => {
  await app(db, name, [], ofApp);
  for (let i = 0; i < tables; i += 50)
    await tx(db, [`set local role ${id(roleOf(name))}`, `set local search_path = ${id(schemaOf(name))}`, ...Array.from({ length: Math.min(50, tables - i) }, (_, k) => tableOf(shape, i + k)).flat()]);
};
const left = async (name: string) => (await db.q("select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r' order by c.oid", [schemaOf(name)])).map((r) => r.relname as string);

/** One step of a deletion: its tables by name, in one transaction, as the app's role. */
const dropBatch = (name: string, tables: string[], more: { extra?: string[]; lockMs?: number } = {}) =>
  [`set local lock_timeout = ${more.lockMs ?? 10000}`, `set local role ${id(roleOf(name))}`, `drop table if exists ${tables.map((t) => `${id(schemaOf(name))}.${id(t)}`).join(", ")} cascade`, ...(more.extra ?? [])];
/** The whole deletion of one database: its tables in batches, read again from the catalog before each, then the rest. */
async function remove(name: string, batch: number, each?: (msTaken: number, tables: number) => void): Promise<number> {
  const t0 = performance.now();
  for (;;) {
    const tables = (await left(name)).slice(0, batch);
    if (!tables.length) break;
    const t = performance.now();
    await tx(db, dropBatch(name, tables));
    each?.(performance.now() - t, tables.length);
  }
  for (const s of dropApp(name)) await db.exec(s);
  return performance.now() - t0;
}
/** The locks one batch holds at its end: they only grow inside a transaction. */
async function locksOf(name: string, tables: string[]): Promise<{ n: number; relations: number; objects: number; ok: string }> {
  let held = { n: 0, relations: 0, objects: 0 };
  const r = await attempt(() =>
    db.tx(async (t) => {
      await t.exec(dropBatch(name, tables).join(";"));
      const [{ p }] = await t.q("select pg_backend_pid() as p");
      held = await heldLocks(t, p);
      throw new Error("kept");
    }),
  );
  return { ...held, ok: r.ok || r.error === "kept" ? "ran" : `FAILED: ${r.error}` };
}
const room = async () => {
  const [r] = await boot.q("select current_setting('max_locks_per_transaction')::int as per, current_setting('max_connections')::int as conns");
  return `${r.per} a transaction × ${r.conns} connections = ${r.per * r.conns}`;
};

/** What dropping each table of a schema would lock, read from the catalog before. */
const estimate = `select c.relname, 1 + (select count(*) from pg_index i where i.indrelid = c.oid) + 2 + (case when c.reltoastrelid <> 0 then 2 else 0 end)
      + (select count(*) from pg_constraint k where k.conrelid = c.oid or k.confrelid = c.oid) + (select count(*) from pg_attrdef d where d.adrelid = c.oid)
      + (select count(*) from pg_trigger g where g.tgrelid = c.oid) + 2 * (select count(*) from pg_depend s where s.refclassid = 'pg_class'::regclass and s.refobjid = c.oid and s.classid = 'pg_class'::regclass and s.deptype = 'i' and s.refobjsubid > 0) as locks
    from pg_class c where c.relnamespace = $1::regnamespace and c.relkind = 'r' order by c.oid`;

if (part(1)) {
section("1. Locks a batch holds, by the shape of its tables");
row("lock room", await room());
row("table", "tables in the batch", "locks held at the end", "of which on relations / on other objects", "locks a table", "outcome");
const perTable: Record<string, number> = {};
for (const shape of ["plain", "guards", "wide"] as Shape[]) {
  await build(`shape_${shape}`, shape, SMALL ? 40 : 200);
  const all = await left(`shape_${shape}`);
  for (const n of [1, 25, 50, 100, 200]) {
    const l = await locksOf(`shape_${shape}`, all.slice(0, n));
    if (n > all.length) continue;
    row(shape, n, l.n, `${l.relations} / ${l.objects}`, l.ok === "ran" ? (l.n / n).toFixed(1) : "", l.ok);
    if (l.ok === "ran") perTable[shape] = l.n / n;
  }
}
// What can be read from the catalog before a batch, against what the batch then holds.
{
  row("counted from the catalog beforehand", "table", "counted for 50 tables", "held by a batch of the same 50");
  for (const shape of ["plain", "guards", "wide"] as Shape[]) {
    const e = (await db.q(estimate, [schemaOf(`shape_${shape}`)])).slice(0, 50);
    const l = await locksOf(`shape_${shape}`, e.map((r) => r.relname));
    row("", shape, e.reduce((a, r) => a + Number(r.locks), 0), `${l.n} ${l.ok}`);
  }
  for (const shape of ["plain", "guards", "wide"]) await remove(`shape_${shape}`, 10);
}
}

const pool = await new AppsPool(10, 500).start();
const others = async () => {
  const c = await open(url(BOOT_ROLE));
  const [r] = await c.q(`select ${OTHERS.map((o) => `(select count(*) from app_${o}.t where v like 'row %')`).join(" + ")} as n`);
  await c.close();
  return Number(r.n);
};

if (part(2)) {
  section("2. How long a deletion takes, and what other apps' calls see (20 other apps, 4 callers at once, a pool of 10)");
  const t = traffic(pool, OTHERS);
  await sleep(SMALL ? 500 : 5000);
  const base = t.take();
  row("other apps' calls with no deletion", dist(base.times), errorsText(base.errors));
  row("tables", "tables a batch", "the whole deletion", "one batch", "other apps' calls meanwhile", "calls that failed");
  for (const tables of SMALL ? [100] : [500, 5000])
    for (const batch of SMALL ? [50] : [25, 100, 400]) {
      const whole: number[] = [];
      const one: number[] = [];
      const seen: number[] = [];
      const errors: Record<string, number> = {};
      for (let i = 0; i < REPS; i++) {
        await build("big", "plain", tables);
        t.take();
        whole.push(await remove("big", batch, (m, n) => n === batch && one.push(m)));
        const s = t.take();
        seen.push(...s.times);
        for (const [k, n] of Object.entries(s.errors)) errors[k] = (errors[k] ?? 0) + n;
      }
      row(tables, batch, stat(whole), stat(one), dist(seen), errorsText(errors));
    }
  // In one transaction, for contrast.
  for (const tables of SMALL ? [100] : [500, 5000]) {
    const whole: number[] = [];
    const seen: number[] = [];
    let said = "ran";
    const errors: Record<string, number> = {};
    for (let i = 0; i < REPS; i++) {
      await build("big", "plain", tables);
      t.take();
      const at = performance.now();
      const r = await attempt(() => tx(db, [`set local role ${id(roleOf("big"))}`, `drop schema ${id(schemaOf("big"))} cascade`]));
      whole.push(performance.now() - at);
      if (!r.ok) said = `FAILED: ${r.error}`;
      const s = t.take();
      seen.push(...s.times);
      for (const [k, n] of Object.entries(s.errors)) errors[k] = (errors[k] ?? 0) + n;
      await remove("big", 100);
    }
    row(tables, `all, in one transaction: ${said}`, stat(whole), "", dist(seen), errorsText(errors));
  }
  // The largest app the Guards allow: 200 tables and 400 indexes, live and in each of three Test databases.
  const n = SMALL ? 20 : 200;
  const whole: number[] = [];
  const seen: number[] = [];
  const errors: Record<string, number> = {};
  for (let i = 0; i < REPS; i++) {
    await build("full", "guards", n);
    for (const k of [1, 2, 3]) await build(`full_t${k}`, "guards", n, "full");
    t.take();
    whole.push(await timed(async () => {
      for (const x of ["full_t1", "full_t2", "full_t3", "full"]) await remove(x, 100);
    }));
    const s = t.take();
    seen.push(...s.times);
    for (const [k, c] of Object.entries(s.errors)) errors[k] = (errors[k] ?? 0) + c;
  }
  row(`${n * 4}: the largest app (${n} tables, ${n * 2} indexes) and its three Test databases`, 100, stat(whole), "", dist(seen), errorsText(errors));
  await t.end();
}

if (part(3)) {
  section("3. A step that fails halfway and is tried again");
  const kept = await others();
  const N = SMALL ? 60 : 500;
  const B = SMALL ? 20 : 100;
  row("what went wrong", "what the step said", "tables left after it (whole batches only)", "tried again", "left of the app", "other apps' rows");
  const leftOf = async () => {
    const [r] = await db.q("select (select count(*) from pg_namespace where nspname = 'app_big')::int + (select count(*) from pg_roles where rolname = 'app_big')::int + (select count(*) from pg_proc where proname like 'big\\_%')::int + (select count(*) from public.apps where id = 'big')::int as n");
    return r.n === 0 ? "nothing" : `${r.n} things`;
  };
  const again = async (name: string, said: string) => {
    const still = (await left("big")).length;
    const r = await attempt(() => remove("big", B));
    row(name, said, `${still} of ${N}`, r.ok ? `ran in ${ms(r.value)} ms` : `FAILED: ${r.error}`, await leftOf(), (await others()) === kept ? "all there" : "MISSING");
  };
  const names = Array.from({ length: B }, (_, k) => `t${B + k}`);
  await build("big", "guards", N);
  await tx(db, dropBatch("big", (await left("big")).slice(0, B)));
  {
    const c = await open();
    const [{ p }] = await c.q("select pg_backend_pid() as p");
    const work = attempt(() => tx(c, dropBatch("big", names, { extra: ["select pg_sleep(20)"] })));
    // Ended once its tables are dropped and it sleeps before the commit.
    while (!(await boot.q("select 1 from pg_stat_activity where pid = $1 and wait_event = 'PgSleep'", [p])).length) await sleep(20);
    await boot.q("select pg_terminate_backend($1)", [p]);
    const r = await work;
    await c.close().catch(() => {});
    await again("the connection ended inside the second batch, after its tables were dropped and before the commit", r.ok ? "ran" : r.error);
  }

  // A statement of the app still running on one of its tables: the batch waits, then gives up.
  await build("big", "guards", N);
  await tx(db, dropBatch("big", (await left("big")).slice(0, B)));
  {
    const c = await open(url(BOOT_ROLE));
    let release = () => {};
    const held = c.tx(async (t) => {
      await t.exec(`lock table app_big.t${B + 5} in access share mode`);
      await new Promise<void>((r) => (release = r));
    });
    await sleep(200);
    const at = performance.now();
    const r = await attempt(() => tx(db, dropBatch("big", names, { lockMs: 2000 })));
    const said = `${r.ok ? "ran" : r.error}, after ${ms(performance.now() - at)} ms (a wait of 2 s allowed)`;
    release();
    await held;
    await c.close();
    await again("a statement of the app was still reading one of the tables", said);
  }
  // The lock table full, as a dump of many tables fills it: another session takes locks until there are none.
  await build("big", "guards", N);
  await tx(db, dropBatch("big", (await left("big")).slice(0, B)));
  {
    const c = await open(url(BOOT_ROLE));
    let release = () => {};
    let ready = () => {};
    const filled = new Promise<void>((r) => (ready = r));
    let taken = 0;
    // The driver rejects a transaction in which any statement failed, also one rolled back to a savepoint.
    const held = attempt(() => c.tx(async (t) => {
      for (;;) {
        await t.exec("savepoint s");
        const r = await attempt(() => t.q("select count(pg_advisory_xact_lock(778, g)) from generate_series($1::int, $2::int) g", [taken, taken + 99]));
        if (!r.ok) {
          await t.exec("rollback to s");
          break;
        }
        taken += 100;
      }
      ready();
      await new Promise<void>((r) => (release = r));
    }));
    await filled;
    const r = await attempt(() => tx(db, dropBatch("big", names)));
    release();
    await held;
    await c.close();
    await again(`another session held all the lock room there was (${taken} locks)`, r.ok ? "ran" : r.error);
  }
  // Two workers on the same deletion at once, as a job taken twice.
  {
    const said: string[] = [];
    let bad = 0;
    for (let i = 0; i < REPS; i++) {
      await build("big", "guards", N);
      const c = await open();
      const one = async (d: Db) => {
        for (;;) {
          const t = (await left("big")).slice(0, B);
          if (!t.length) return;
          await tx(d, dropBatch("big", t));
        }
      };
      const rs = await Promise.all([attempt(() => one(db)), attempt(() => one(c))]);
      for (const r of rs) if (!r.ok) {
        bad++;
        said.push(r.error);
      }
      await c.close();
      if (i < REPS - 1) await remove("big", B);
    }
    await again(`two workers deleting the same app at once, ${REPS} times`, bad ? `${bad} of ${REPS * 2} workers failed: ${[...new Set(said)].join("; ")}` : `neither failed in ${REPS} times`);
  }
}

if (part(4)) {
  section("4. A dump at the same time (pg_dump, as the backup service runs it)");
  const N = SMALL ? 100 : 1000;
  const dumpOnce = () =>
    Bun.spawn(["docker", "exec", "-e", `PGPASSWORD=${PASSWORD}`, container, "sh", "-c", `pg_dump -h 127.0.0.1 -U ${BOOT_ROLE} -d agentes -Fc -f /tmp/d.dump 2>&1`], { stdout: "pipe", stderr: "pipe" });
  const tries = SMALL ? 3 : 20;
  // Under a rule, a dump may hold a lock the batches take too, or be tried again at once when it failed.
  const DUMP_LOCK = 4040404;
  const holder = await open(url(BOOT_ROLE));
  const dump = (rule = "as decided") => {
    let runs = 0;
    const work = (async () => {
      if (rule === SHARED) await holder.q("select pg_advisory_lock($1)", [DUMP_LOCK]);
      for (;;) {
        const d = dumpOnce();
        const out = await new Response(d.stdout).text();
        const code = await d.exited;
        runs++;
        if (code === 0 || rule !== AGAIN || runs === 3) {
          if (rule === SHARED) await holder.q("select pg_advisory_unlock($1)", [DUMP_LOCK]);
          return { out, code, runs };
        }
      }
    })();
    return work;
  };
  // Enough other tables that the dump has work before and after it takes its locks.
  await build("still", "guards", SMALL ? 50 : 200);
  const alone: number[] = [];
  for (let i = 0; i < REPS; i++) {
    const t = performance.now();
    await dump();
    alone.push(performance.now() - t);
  }
  row("a dump with no deletion", stat(alone));
  const wrong = (out: string) => (out.split("\n").filter((l) => /error/i.test(l))[0] ?? "no words").replace(/\d+/g, "N").replace(/"[^"]*"/g, '"…"').slice(0, 160);
  // As decided, then with one rule more at a time.
  row("which goes first", "the rule", "dumps that ended well", "dumps that failed", "batches that gave up waiting for the dump's locks at 2 s, and were tried again", "the app gone after");
  for (const rule of ["as decided", POLITE, SHARED, AGAIN])
    for (const first of ["the dump", "the deletion"] as const) {
      const failed: Record<string, number> = {};
      let ok = 0, gaveUp = 0, runs = 0;
      const took: number[] = [];
      for (let i = 0; i < tries; i++) {
        await build("big", "plain", N);
        // The second one starts at another moment of the first each time.
        const moment = first === "the dump" ? (median(alone) * i) / tries : i * 10;
        let d = first === "the dump" ? dump(rule) : null;
        if (d) await sleep(moment);
        const work = (async () => {
          const t0 = performance.now();
          for (;;) {
            while (rule === POLITE && (await db.q("select 1 from pg_stat_activity where application_name = 'pg_dump' limit 1")).length) await sleep(50);
            const tables = (await left("big")).slice(0, first === "the dump" ? 100 : 25);
            if (!tables.length) break;
            if (!(await attempt(() => tx(db, [...(rule === SHARED ? [`select pg_advisory_xact_lock(${DUMP_LOCK})`] : []), ...dropBatch("big", tables, { lockMs: 2000 })]))).ok) gaveUp++;
          }
          took.push(performance.now() - t0);
        })();
        if (!d) {
          await sleep(moment);
          d = dump(rule);
        }
        const { out, code, runs: n } = await d;
        runs += n;
        if (code === 0) ok++;
        else failed[wrong(out)] = (failed[wrong(out)] ?? 0) + 1;
        await work;
        await remove("big", 100);
      }
      row(first, rule, `${ok} of ${tries}${rule === AGAIN ? ` (${runs} runs of pg_dump)` : ""}`, errorsText(failed), gaveUp, stat(took));
    }
  await holder.close();
  await remove("still", 100);
}

await pool.close();
await db.close();
await boot.close();
if (part(5)) {
  section("5. The widest tables the Guards allow, with a lock room of 256");
  restart(256);
  await connect();
  row("lock room", await room());
  await build("wide", "wide", SMALL ? 40 : 200);
  const all = await left("wide");
  row("tables in the batch", "locks held", "outcome");
  for (const n of [25, 50, 100, 200]) {
    if (n > all.length) continue;
    const l = await locksOf("wide", all.slice(0, n));
    row(n, l.n, l.ok);
  }
  const r = await attempt(() => remove("wide", 100));
  row("the deletion in batches of 100", r.ok ? `ran in ${ms(r.value)} ms` : `FAILED: ${r.error}`);
  if (!r.ok) {
    const again = await attempt(() => remove("wide", 20));
    row("in batches of 20", again.ok ? `ran in ${ms(again.value)} ms` : `FAILED: ${again.error}`);
  }
}
if (part(6)) {
  section("6. Batches counted in locks: at most 100 tables, and no more than so many locks counted beforehand");
  // The same as remove(), but a batch ends at the table that would take it past the limit. One table alone always goes.
  const removeByLocks = async (name: string, limit: number) => {
    const t0 = performance.now();
    let batches = 0, most = 0;
    for (;;) {
      const all = await db.q(estimate, [schemaOf(name)]);
      if (!all.length) break;
      const tables: string[] = [];
      let sum = 0;
      for (const r of all) {
        sum += Number(r.locks);
        if (tables.length && (sum > limit || tables.length === 100)) break;
        tables.push(r.relname);
      }
      await db.tx(async (t) => {
        await t.exec(dropBatch(name, tables).join(";"));
        const [{ p }] = await t.q("select pg_backend_pid() as p");
        most = Math.max(most, (await heldLocks(t, p)).n);
      });
      batches++;
    }
    for (const s of dropApp(name)) await db.exec(s);
    return { took: performance.now() - t0, batches, most };
  };
  row("lock room", "beside it", "the app", "a batch ends at", "outcome", "batches", "locks one held at most", "the whole deletion");
  for (const locks of [64, 256]) {
    restart(locks);
    await connect();
    // A dump's locks on 20,000 tables, in number: as many advisory locks, which take the same places in the lock table.
    const c = await open(url(BOOT_ROLE));
    if (locks === 256) await c.q("select count(pg_advisory_lock(7, g)) from generate_series(1, 20000) g");
    for (const [shape, n] of [["guards", SMALL ? 60 : 500], ["wide", SMALL ? 20 : 200]] as [Shape, number][])
      for (const limit of [1000, 2000, 4000, Infinity]) {
        const took: number[] = [];
        let said = "ran", batches = 0, most = 0;
        for (let i = 0; i < REPS; i++) {
          await build("big", shape, n);
          const r = await attempt(() => removeByLocks("big", limit));
          if (r.ok) (took.push(r.value.took), ({ batches, most } = r.value));
          else {
            said = `FAILED: ${r.error}`;
            await removeByLocks("big", 500);
            break;
          }
        }
        row(room64(locks), locks === 256 ? "20,000 locks held, as by a dump" : "nothing", `${n} ${shape} tables`, limit === Infinity ? "100 tables, as decided" : `${limit} locks`, said, batches, most, took.length ? stat(took) : "");
      }
    await c.close();
  }
}
done();
