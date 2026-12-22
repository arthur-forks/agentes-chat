// Throwaway probe: retiring a connection of the apps' pool. How its memory grows with the databases it has served and
// with the calls it has run; what one large answer leaves behind; and what closing it after 100, 500, 1,000 and 10,000
// calls costs, in new connections and in the calls' own time.
// Usage: ./run.sh d3-retire <super|managed>
import { app, appCall, AppsPool, appsUrl, BOOT_ROLE, type Db, dist, done, fresh, header, mb, median, memory, ms, open, part, resetCall, row, section, setup, SMALL, stat, timed, url } from "./lib";

const REPS = SMALL ? 2 : 5;
const DATABASES = SMALL ? 40 : 2000;
await fresh();
const db = await open();
const boot = await open(url(BOOT_ROLE));
await header(db, "Retiring a connection of the apps' pool");
await setup(db);
const names = Array.from({ length: DATABASES }, (_, i) => `a${i}`);
{
  // Ten tables, each with a key, an index and a text column, as the first remedies' Test databases had.
  const ten = Array.from({ length: 10 }, (_, i) => [`create table t${i} (id bigint generated always as identity primary key, body text, at timestamptz not null default now())`, `create index t${i}_at on t${i} (at)`]).flat();
  const took = await timed(async () => {
    const cs = await Promise.all([1, 2, 3].map(() => open()));
    await Promise.all(cs.map(async (c, k) => {
      for (let i = k; i < names.length; i += cs.length) await app(c, names[i]!, [...ten, "insert into t0 (body) select 'row ' || g from generate_series(1, 20) g"]);
      await c.close();
    }));
  });
  row(`${DATABASES} databases of 10 tables`, `made in ${ms(took / 1000)} s`);
}
await boot.exec("analyze pg_class; analyze pg_attribute; analyze pg_proc; analyze pg_index; analyze pg_namespace; checkpoint");

/** The statements an app's calls send, its values written in the text, so no two texts are the same. */
const statement = (i: number) =>
  [
    `select id, body, at from t${i % 10} where id = ${i}`,
    `insert into t${i % 10} (body) values ('call ${i}')`,
    `select a.body, count(*) as n from t${i % 10} a left join t${(i + 3) % 10} b on b.id = a.id where a.id < ${i} group by a.body order by 2 desc limit 20`,
    `update t${i % 10} set body = 'changed ${i}' where id = ${i % 20}`,
  ][i % 4]!;
const pidOf = async (c: Db) => (await c.q("select pg_backend_pid() as p"))[0].p as number;
/** The same spread of apps in every run. */
const pick = (i: number, of: number) => Math.floor((((i * 2654435761) >>> 0) / 2 ** 32) * of);

if (part(1)) {
  section("1. Memory of one connection's own, by the databases it has served (one call in each, the reset after every call)");
  const steps = [0, 1, 10, 50, 100, 250, 500, 1000, 2000].filter((n) => n <= DATABASES);
  row("databases served", ...steps, "again through all of them");
  for (let rep = 0; rep < (SMALL ? 1 : 3); rep++) {
    const c = await open(appsUrl());
    const pid = await pidOf(c);
    const cells: string[] = [];
    let served = 0;
    for (const n of steps) {
      for (; served < n; served++) await appCall(c, names[served]!, statement(served)), await resetCall(c);
      cells.push(mb(memory(pid).own));
    }
    for (let i = 0; i < served; i++) await appCall(c, names[i]!, statement(i)), await resetCall(c);
    cells.push(mb(memory(pid).own));
    row(`connection ${rep + 1}`, ...cells);
    await c.close();
  }

  section("2. Memory of one connection's own, by the calls it has run");
  const calls = [0, 100, 250, 500, 1000, 2500, 5000, 10000].filter((n) => !SMALL || n <= 250);
  row("calls over", ...calls, "databases met in the first 500 calls");
  for (const spread of [1, 10, 100, 500, 2000].filter((n) => n <= DATABASES)) {
    const c = await open(appsUrl());
    const pid = await pidOf(c);
    const cells: string[] = [];
    const met = new Set<number>();
    let i = 0;
    for (const n of calls) {
      for (; i < n; i++) {
        const k = pick(i, spread);
        if (i < 500) met.add(k);
        await appCall(c, names[k]!, statement(i));
        await resetCall(c);
      }
      cells.push(mb(memory(pid).own));
    }
    row(`${spread} databases`, ...cells, met.size);
    await c.close();
  }
}

if (part(2)) {
  section("3. What one large call leaves behind on its connection, after the reset");
  row("the call", "memory of its own before", "after the call and its reset", "after 100 small calls more");
  for (const [what, sql] of [
    ["an answer of 4 MiB in 10,000 rows (the Guard)", "select g as id, repeat('x', 400) as body from generate_series(1, 10000) g"],
    ["one value of 16 MB", "select repeat('x', 16000000) as body"],
    ["a sort of 2 million rows", "select g from generate_series(1, 2000000) g order by md5(g::text) limit 5"],
    ["300 MB gathered in one array", "select cardinality(array_agg(repeat('x', 1000) || g)) as n from generate_series(1, 300000) g"],
  ] as const) {
    const c = await open(appsUrl());
    const pid = await pidOf(c);
    await appCall(c, "a0", statement(0));
    await resetCall(c);
    const before = memory(pid).own;
    let said = "";
    await appCall(c, "a0", sql).catch((e) => (said = ` (${String(e.message).slice(0, 60)})`));
    await resetCall(c);
    const after = memory(pid).own;
    for (let i = 0; i < 100; i++) await appCall(c, "a0", statement(i)), await resetCall(c);
    row(what + said, mb(before), mb(after), mb(memory(pid).own));
    await c.close();
  }

  section("4. What a new connection costs");
  const connect: number[] = [], firstCall: number[] = [], later: number[] = [];
  for (let i = 0; i < (SMALL ? 20 : 200); i++) {
    const t = performance.now();
    const c = await open(appsUrl());
    connect.push(performance.now() - t);
    const name = names[pick(i, DATABASES)]!;
    firstCall.push(await timed(() => appCall(c, name, statement(i))));
    await resetCall(c);
    later.push(await timed(() => appCall(c, name, statement(i + 4))));
    await c.close();
  }
  row("opening one, with its password", dist(connect));
  row("the first call on it", dist(firstCall));
  row("the next call, in the same database", dist(later));
}

if (part(3) || part(4)) {
  section("5. 10,000 calls through a pool of 10, a connection closed after so many");
  const CALLS = SMALL ? 400 : 10000;
  const order = SMALL ? [100, 0] : [100, 250, 500, 1000, 10000, 0];
  for (const [n, what, spread, callers] of [[3, "10 callers at once over every database", DATABASES, 10], [4, "10 callers at once over 50 databases", Math.min(50, DATABASES), 10]] as const) {
    if (!part(n)) continue;
    const got = new Map(order.map((n) => [n, { whole: [] as number[], calls: [] as number[], opened: 0, own: [] as number[] }]));
    // Turn about, so a slow minute of the machine meets every value.
    for (let rep = 0; rep < REPS; rep++)
      for (const retire of order) {
        const pool = await new AppsPool(10, retire).start();
        const g = got.get(retire)!;
        let next = 0;
        g.whole.push(await timed(() => Promise.all(Array.from({ length: callers }, async () => {
          for (let i = next++; i < CALLS; i = next++) {
            const t = performance.now();
            await pool.use((c) => appCall(c, names[pick(i + rep * CALLS, spread)]!, statement(i)));
            g.calls.push(performance.now() - t);
          }
        }))));
        g.opened = pool.opened - 10;
        g.own.push((await pool.pids()).reduce((a, p) => a + memory(p).own, 0));
        await pool.close();
      }
    const never = median(got.get(0)!.whole);
    row(what, `closed after`, `${CALLS} calls took`, "against never closing", "new connections", "a call with its reset", "memory of their own of the 10 connections at the end");
    for (const retire of order) {
      const g = got.get(retire)!;
      row("", retire || "never", stat(g.whole), `${(((median(g.whole) - never) / never) * 100).toFixed(1)}%`, g.opened, dist(g.calls), `${mb(median(g.own))} (${mb(Math.min(...g.own))} to ${mb(Math.max(...g.own))})`);
    }
  }
}
done();
