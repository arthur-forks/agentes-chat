// Throwaway probe: a burst of Durable executions of one app on the product's real server and outbox: what the starts,
// the claims and the Steps cost the database, how long the last one waits, and what everyone else waits meanwhile.
// Usage: PRODUCT_DIR=… ./run.sh p1-burst <group>     REP=<n> runs only that repeat (one machine each for the long ones)
import { complete, done, GROUP, machineCpu, numbers, pgCpu, pgMemory, proc, repeats, result, round, row, section, shuffled, sleep, SMALL } from "./lib";
import { header, lanes, neighbours, sizes, walOf, watch, world } from "./world";
import { burstTables } from "./tables";

type Shape = { env: Record<string, string>; atOnce: number };
const outbox: Shape = { env: { SHAPE: "outbox", APP_CAP: "10" }, atOnce: 10 };
const line: Shape = { env: { SHAPE: "line", AT_ONCE: "10" }, atOnce: 10 };
const line30: Shape = { env: { SHAPE: "line", AT_ONCE: "30" }, atOnce: 30 };
const SHAPES: Record<string, Shape> = { "every execution a job of the outbox": outbox, "a line of its own, 10 in the outbox": line, "a line of its own, 30 in the outbox": line30 };
const [asJobs, asLine, asLine30] = Object.keys(SHAPES) as [string, string, string];
/** `list`: how many one call starts. `overS`: the starts are spread over so many seconds. `watchS`: ends there, drained or not. */
type Group = { n: number; list: number; overS: number; steps: number; stepMs: number; shapes: string[]; reps: number; watchS: number };
const GROUPS: Record<string, Group> = {
  "10000-50ms": { n: 10_000, list: 1000, overS: 60, steps: 1, stepMs: 50, shapes: [asJobs, asLine], reps: 5, watchS: 3600 },
  "5000-50ms": { n: 5_000, list: 1, overS: 30, steps: 1, stepMs: 50, shapes: [asJobs, asLine], reps: 5, watchS: 3600 },
  "5000-3x50ms": { n: 5_000, list: 1, overS: 30, steps: 3, stepMs: 50, shapes: [asJobs, asLine], reps: 5, watchS: 3600 },
  "5000-1s": { n: 5_000, list: 1, overS: 30, steps: 1, stepMs: 1000, shapes: [asJobs, asLine, asLine30], reps: 5, watchS: 5400 },
  "10000-1s": { n: 10_000, list: 1000, overS: 60, steps: 1, stepMs: 1000, shapes: [asJobs, asLine], reps: 3, watchS: 7200 },
  "20000-1s": { n: 20_000, list: 1000, overS: 120, steps: 1, stepMs: 1000, shapes: [asJobs, asLine], reps: 3, watchS: 9000 },
  // Not drained: 10,000 Steps of 30 s take hours. Watched for ten minutes with the whole backlog there.
  "10000-30s": { n: 10_000, list: 1000, overS: 60, steps: 1, stepMs: 30_000, shapes: [asJobs, asLine], reps: 3, watchS: 600 },
};
const g = GROUPS[GROUP];
if (!g) throw new Error(`no group ${GROUP}`);
if (SMALL) Object.assign(g, { n: 300, list: Math.min(g.list, 100), overS: 5, reps: 1, watchS: Math.min(g.watchS, 60) });
const TABLES = ["outbox", "app_executions", "app_execution_steps", "app_step_writes"];
const BASE_S = SMALL ? 5 : 30;

async function one(shape: string, rep: number, first: boolean) {
  const w = await world(SHAPES[shape]!.env);
  if (first) await header(w.db, `A burst of Durable executions: ${g!.n} in ${g!.overS} s, ${g!.list} a call, ${g!.steps} Step(s) of ${g!.stepMs} ms`);
  await w.ready();
  const others = await neighbours(w);
  await sleep(3000);
  await others.look();
  // Everyone else alone.
  let from = { t: performance.now(), pg: pgCpu(), server: proc(w.pid).cpu, wal: await walOf(w.db) };
  await sleep(BASE_S * 1000);
  const alone = await others.look();
  const s = (performance.now() - from.t) / 1000;
  const base = { pg: (pgCpu() - from.pg) / s, server: (proc(w.pid).cpu - from.server) / s, wal: ((await walOf(w.db)) - from.wal) / s };
  const before = await sizes(w.db, TABLES);

  // The burst.
  const seen = watch(w, TABLES);
  const machine = machineCpu();
  from = { t: performance.now(), pg: pgCpu(), server: proc(w.pid).cpu, wal: await walOf(w.db) };
  const calls: number[] = [];
  const counts: number[] = [];
  let failed = 0;
  const making: Promise<void>[] = [];
  const total = g!.n / g!.list;
  for (let i = 0; i < total; i++) {
    const due = from.t + (i * g!.overS * 1000) / total;
    const wait = due - performance.now();
    if (wait > 0) await sleep(wait);
    making.push(
      w.start("burst", w.orgs.burst, g!.list, g!.steps, g!.stepMs).then(
        (r) => void (calls.push(r.ms), counts.push(r.countMs)),
        (e) => (failed++, failed < 4 && row("a start failed", String(e.message).slice(0, 200)), undefined),
      ),
    );
  }
  await Promise.all(making);
  const startedS = (performance.now() - from.t) / 1000;
  const whileStarting = await others.look();
  const cpuStart = { pg: pgCpu() - from.pg - base.pg * startedS, server: proc(w.pid).cpu - from.server - base.server * startedS };
  const walStart = (await walOf(w.db)) - from.wal - base.wal * startedS;
  const progress = async () => (await w.db.q("select count(*)::int as n, count(ended_at)::int as ended, (select count(*)::int from app_execution_steps s join app_executions x on x.id = s.execution_id where x.app_id = 'burst') as steps from app_executions where app_id = 'burst'"))[0] as { n: number; ended: number; steps: number };
  const inFlight = await progress();
  const mid = performance.now();
  let p = inFlight;
  while (p.ended < p.n && (performance.now() - from.t) / 1000 < g!.watchS) {
    await sleep(p.n - p.ended > 500 ? 3000 : 200);
    p = await progress();
  }
  const tookS = (performance.now() - from.t) / 1000;
  const whileDraining = await others.look();
  const cpu = { pg: pgCpu() - from.pg - base.pg * tookS, server: proc(w.pid).cpu - from.server - base.server * tookS };
  const wal = (await walOf(w.db)) - from.wal - base.wal * tookS;
  const machineBusy = machine();
  const memory = pgMemory();
  const peak = await seen.end();
  const after = await sizes(w.db, TABLES);
  const [d] = await w.db.q(`select 1000 * extract(epoch from max(ended_at) - min(created_at))::float8 as all_ms,
      1000 * extract(epoch from max(started_at - created_at))::float8 as last_wait, 1000 * extract(epoch from percentile_cont(0.5) within group (order by started_at - created_at))::float8 as mid_wait,
      1000 * extract(epoch from max(ended_at - created_at))::float8 as last_end from app_executions where app_id = 'burst'`);
  const drained = p.ended === p.n;
  const steps = p.steps;
  const r = {
    group: GROUP, shape, rep, n: g!.n, made: p.n, failed, drained, ended: p.ended,
    startMs: numbers(calls), countMs: numbers(counts), startedS: round(startedS), inFlightAfterStarts: inFlight.n - inFlight.ended,
    allS: round(d.all_ms / 1000), lastWaitS: round(d.last_wait / 1000), midWaitS: round(d.mid_wait / 1000), lastEndS: round(d.last_end / 1000),
    stepsPerS: round(steps / tookS), atOnce: round((steps * g!.stepMs) / 1000 / tookS), drainPerS: round((steps - inFlight.steps) / Math.max(0.1, (performance.now() - mid) / 1000)),
    cpuPerStartMs: { pg: round((cpuStart.pg * 1000) / g!.n), server: round((cpuStart.server * 1000) / g!.n) },
    cpuS: { pg: round(cpu.pg), server: round(cpu.server) }, pgCpus: round(cpu.pg / tookS), serverCpus: round(cpu.server / tookS), machine: machineBusy,
    walPerStart: round(walStart / g!.n), walMB: round(wal / 1048576), growthMB: Object.fromEntries(TABLES.map((t) => [t, round((after[t]! - (before[t] ?? 0)) / 1048576)])),
    dead: peak.dead, connections: peak.connections, activeAtOnce: peak.byName, serverRssMB: Math.round(peak.rss / 1048576), pgAnonMB: Math.round(peak.pgAnon / 1048576), pgShmemMB: Math.round(memory.shmem / 1048576),
    alone, whileStarting, whileDraining, lanes: lanes(w),
  };
  result(r);
  section(`${shape}, run ${rep}`);
  for (const [k, v] of Object.entries(r)) if (!["group", "shape", "rep"].includes(k)) row(k, typeof v === "object" ? JSON.stringify(v) : v);
  await others.end();
  const errors = w.log().filter((l) => /"level":"error"/.test(l));
  if (errors.length) row("errors in the server's log", errors.length, errors[0]!.slice(0, 300));
  await w.stop();
  if (p.n !== g!.n || failed > 0) throw new Error(`${p.n} executions made of ${g!.n}, ${failed} calls failed`);
}

const reps = repeats(g.reps);
let first = true;
for (const rep of reps) for (const shape of shuffled(g.shapes)) await one(shape, rep, first), (first = false);

burstTables();
complete(reps.length * g.shapes.length);

done();
