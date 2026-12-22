// Throwaway probe: how long a quiet app waits for a connection of the apps' pool while busy ones fill their share.
// Ten connections, each call reset and each connection retired after 500 calls, as decided; the calls are SQL through the
// apps' functions, on PostgreSQL. Who is served next is the setting under test (pool.ts).
// Usage: ./run.sh p3-pool <5ms|500ms|5s|batch|cpu-500ms|cpu-5s|batch-10|5s-wait>
import { app, appCall, appsUrl, complete, done, errOf, fresh, GROUP, header, machineCpu, median, numbers, open, repeats, result, round, row, section, setup, shuffled, sleep, SMALL } from "./lib";
import { fn } from "../remedies/design";
import { Pool, type Rules, WaitedTooLong } from "./pool";
import { poolTables } from "./tables";

const base: Rules = { size: 10, perApp: 4, retire: 500, order: "gate" };
const RULES: Record<string, { rules: Rules; txLimit?: number }> = {
  "as decided, an app's gate then one line": { rules: base },
  "as decided, one line for every call": { rules: { ...base, order: "line" } },
  "2 at once per app, gate then one line": { rules: { ...base, perApp: 2 } },
  "a line per app, in turn": { rules: { ...base, order: "turn" } },
  "in turn, and 2 connections kept for an app that holds none": { rules: { ...base, order: "turn", reserve: 2 } },
  "as decided, a whole call held to 5 s": { rules: base, txLimit: 5000 },
  "in turn, 2 kept, a whole call held to 5 s": { rules: { ...base, order: "turn", reserve: 2 }, txLimit: 5000 },
  "as decided, refused after waiting 5 s": { rules: { ...base, waitMs: 5000 } },
  "in turn, 2 kept, refused after waiting 6 s": { rules: { ...base, order: "turn", reserve: 2, waitMs: 6000 } },
};
const [gate, line, two, turn, kept, txLimit, keptTx, gateWait, keptWait] = Object.keys(RULES) as [string, string, string, string, string, string, string, string, string];
type Group = { stmtMs: number; how: "sleep" | "cpu" | "batch"; busy: number[]; rules: string[]; forMs: number; reps: number };
const GROUPS: Record<string, Group> = {
  "5ms": { stmtMs: 5, how: "sleep", busy: [0, 2, 3, 10], rules: [gate, line, two, turn, kept], forMs: 8_000, reps: 5 },
  "500ms": { stmtMs: 500, how: "sleep", busy: [2, 3, 10], rules: [gate, line, two, turn, kept], forMs: 40_000, reps: 5 },
  "5s": { stmtMs: 5000, how: "sleep", busy: [2, 3, 10], rules: [gate, two, turn, kept], forMs: 110_000, reps: 5 },
  "cpu-500ms": { stmtMs: 500, how: "cpu", busy: [3, 10], rules: [gate, kept], forMs: 40_000, reps: 5 },
  "cpu-5s": { stmtMs: 5000, how: "cpu", busy: [3, 10], rules: [gate, kept], forMs: 110_000, reps: 5 },
  // A batch is up to 50 statements in one transaction, and each has the 5 s to itself: one call can hold a connection 250 s.
  batch: { stmtMs: 4900, how: "batch", busy: [3], rules: [gate, kept, txLimit], forMs: 560_000, reps: 3 },
  "batch-10": { stmtMs: 4900, how: "batch", busy: [10], rules: [kept, keptTx], forMs: 560_000, reps: 3 },
  // A time limit on the wait itself: who is refused, and what the others wait.
  "5s-wait": { stmtMs: 5000, how: "sleep", busy: [3, 10], rules: [gateWait, keptWait], forMs: 110_000, reps: 5 },
};
const g = GROUPS[GROUP];
if (!g) throw new Error(`no group ${GROUP}`);
if (SMALL) Object.assign(g, { forMs: Math.min(g.forMs, 6000), reps: 1, busy: g.busy.slice(-1) });
const statements = SMALL ? 3 : 50;

await fresh();
const db = await open();
await setup(db);
await header(db, `The apps' pool: a quiet app beside busy ones, statements of ${GROUP}`);
const QUIET = ["quiet1", "quiet2", "quiet3"];
const FIVE = "quiet5"; // an app whose call is five statements one after another, as a page's read is
const BUSY = Array.from({ length: 10 }, (_, i) => `busy${i + 1}`);
for (const a of [...QUIET, FIVE, ...BUSY]) await app(db, a, ["create table t (id int generated always as identity primary key, v text)", "insert into t (v) select 'row ' || g from generate_series(1, 1000) g"]);

/** The statement a busy app runs. `cpu`: work that takes about that long alone on this machine. */
let sql = `select pg_sleep(${g.how === "sleep" && g.stmtMs >= 5000 ? 60 : g.stmtMs / 1000})`;
if (g.how === "cpu") {
  let n = 1_000_000;
  await db.exec("set max_parallel_workers_per_gather = 0");
  const time = async () => {
    const t = performance.now();
    await db.q(`select count(*) from generate_series(1, ${n}) x where x % 7 = 0`);
    return performance.now() - t;
  };
  await time();
  n = Math.round((n * 500) / median([await time(), await time(), await time()]));
  row("the CPU statement, alone", `${n} rows`, `${Math.round(await time())} ms`);
  sql = `select count(*) from generate_series(1, ${g.stmtMs >= 5000 ? n * 100 : n}) x where x % 7 = 0`;
}

async function one(rule: string, busy: number, rep: number) {
  const { rules, txLimit: limit } = RULES[rule]!;
  const pool = await new Pool(rules, appsUrl()).start();
  const machine = machineCpu();
  let stop = false;
  let busyDone = 0;
  const errors: Record<string, number> = {};
  const said = (e: unknown) => {
    const m = errOf(e);
    errors[m] = (errors[m] ?? 0) + 1;
  };
  // Every busy app has 100 calls in flight, the most an app may have (ADR 0413), each starting its next at once. The
  // first ones start spread over one statement's time, so their ends do not fall together.
  const spreadMs = g!.how === "batch" ? statements * g!.stmtMs : g!.stmtMs;
  const callers = BUSY.slice(0, busy).flatMap((a) =>
    Array.from({ length: 100 }, async (_, i) => {
      if (i < 4) await sleep(Math.random() * spreadMs);
      while (!stop) {
        try {
          await pool.use(a, async (c) => {
            if (stop) return;
            if (g!.how !== "batch") return appCall(c, a, sql, "jrows");
            await c.tx(async (t) => {
              await t.exec(`set local statement_timeout = 5000; set local lock_timeout = 2000${limit ? `; set local transaction_timeout = ${limit}` : ""}`);
              for (let k = 0; k < statements && !stop; k++) await t.q(`select ${fn(a, "jrows")}($1)`, [`select pg_sleep(${g!.stmtMs / 1000})`]);
            });
          });
          busyDone++;
        } catch (e) {
          said(e);
          if (!(e instanceof WaitedTooLong)) busyDone++;
        }
      }
    }),
  );
  await sleep(Math.min(spreadMs * 1.2 + 300, SMALL ? 1500 : 300_000));
  busyDone = 0;
  const t0 = performance.now();
  const waits: number[] = [];
  const totals: number[] = [];
  const fives: number[] = [];
  let refused = 0;
  let fivesRefused = 0;
  const read = "select v from t order by id desc limit 5";
  const pause = Math.min(400, Math.max(20, g!.stmtMs / 3));
  // Asked for until the time is up; a call still waiting then is waited for, so a long wait is not lost from the figures.
  const quiet = [
    ...QUIET.map(async (a) => {
      while (performance.now() - t0 < g!.forMs) {
        await sleep(Math.random() * 2 * pause);
        const t = performance.now();
        try {
          await pool.use(a, (c) => appCall(c, a, read, "jrows"), (w) => waits.push(w));
          totals.push(performance.now() - t);
        } catch (e) {
          if (e instanceof WaitedTooLong) refused++;
          else throw e;
        }
      }
    }),
    (async () => {
      while (performance.now() - t0 < g!.forMs) {
        await sleep(Math.random() * 2 * pause);
        const t = performance.now();
        try {
          for (let i = 0; i < 5; i++) await pool.use(FIVE, (c) => appCall(c, FIVE, read, "jrows"));
          fives.push(performance.now() - t);
        } catch (e) {
          if (e instanceof WaitedTooLong) fivesRefused++;
          else throw e;
        }
      }
    })(),
  ];
  await Promise.all(quiet);
  const took = performance.now() - t0;
  const doneThen = busyDone;
  stop = true;
  // What still runs or waits is cut off: the sessions are ended, and the callers stop at their next turn.
  const cut = setInterval(() => void db.exec("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'agentes_apps' and state = 'active' and query_start < now() - interval '1 second'").catch(() => {}), 500);
  await Promise.all(callers);
  clearInterval(cut);
  await pool.close();
  const over = (s: number) => round(waits.filter((w) => w > s * 1000).length / Math.max(1, waits.length), 3);
  const r = { group: GROUP, rule, busy, rep, wait: numbers(waits), total: numbers(totals), five: numbers(fives), over2s: over(2), over5s: over(5), over10s: over(10), refused, refusedShare: round(refused / Math.max(1, refused + totals.length), 3), fivesRefused, busyPerS: round(doneThen / (took / 1000)), machine: machine(), errors };
  result(r);
  row(`${busy} busy`, rule, `run ${rep}`, `waited ${JSON.stringify(r.wait)}`, `the whole call ${JSON.stringify(r.total)}`, `five in a row ${JSON.stringify(r.five)}`, `busy calls ended ${r.busyPerS}/s`, `machine ${r.machine}`, JSON.stringify(errors));
}

section("Every run");
const cases = g.busy.flatMap((b) => (b === 0 ? [g.rules[0]!] : g.rules).map((r) => [r, b] as const));
const reps = repeats(g.reps);
for (const rep of reps) for (const [r, b] of shuffled(cases)) await one(r, b, rep);

poolTables();
complete(cases.length * reps.length);
done();
