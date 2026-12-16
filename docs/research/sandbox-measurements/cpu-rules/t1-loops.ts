// Holding the thread, the loops: how long after an endless loop starts its process is ended, for each hold limit,
// alone and when the CPUs are short, and the loops the rule as written does not see.
import { start, stop, call, out, sleep, now, f0, f2, med, spread, type App } from "./sbx";
import { Supervisor, type Of, type Proc } from "./sup";
const QUICK = !!process.env.QUICK, CLOSE = 0.9;
const share = (p: Proc, from: number, to: number) => { const s = p.samples.filter((x) => x.t >= from && x.t <= to); if (s.length < 2) return [NaN, NaN]; const a = s[0], b = s[s.length - 1], w = b.t - a.t; return [(b.cpu - a.cpu) / w, (b.ran - a.ran + b.waited - a.waited) / (w - (b.stopped - a.stopped))]; };
const ended = (a: App, t0: number, limit: number) => Promise.race([a.gone.then(() => now() - t0), sleep(limit).then(() => NaN)]);

// 1. one process alone
for (const [limit, runs] of [[1000, 10], [2000, 10], [5000, 6]] as const) {
  const took: number[] = [], shares: number[] = [];
  for (let k = 0; k < (QUICK ? 2 : runs); k++) {
    const a = await start("l"); const sup = new Supervisor({ hold: { limit, close: CLOSE, of: "wall", kill: true } }); const p = sup.add(a); sup.start();
    await sleep(limit + 200 + Math.random() * 200);
    const t0 = now(); void sup.call(p, "/?mode=forever"); took.push(await ended(a, t0, limit + 8000)); shares.push(share(p, t0 + 100, now())[0]);
    await sup.stop(); await stop(a);
  }
  out(`endless loop, alone, hold limit ${limit} ms: ended after, ms`, `${spread(took)}; share of a thread it showed ${f2(Math.min(...shares))} to ${f2(Math.max(...shares))}`);
}

// 2. the same loop when the CPUs are short: eight neighbours computing beside it on four CPUs
for (const of of ["wall", "runnable"] as Of[]) {
  const took: number[] = [], cpu: number[] = [], run: number[] = [];
  for (let k = 0; k < (QUICK ? 1 : 5); k++) {
    const nb: App[] = []; for (let i = 0; i < 8; i++) nb.push(await start("n" + i)); const a = await start("l");
    const sup = new Supervisor({ hold: { limit: 1000, close: CLOSE, of, kill: true } }); const p = sup.add(a); sup.start();
    const spins = nb.map((x) => call(x, "/?mode=spin&ms=12000")); await sleep(1300 + Math.random() * 200);
    const t0 = now(); void sup.call(p, "/?mode=forever"); took.push(await ended(a, t0, 7000)); const [c, r] = share(p, t0 + 100, now()); cpu.push(c); run.push(r);
    await sup.stop(); await stop(a); for (const x of nb) await stop(x); await Promise.all(spins);
  }
  const n = took.filter((x) => !isNaN(x));
  out(`endless loop beside 8 busy neighbours, limit 1000 ms, share of "${of}"`, `ended in ${n.length} of ${took.length} runs${n.length ? ", after ms: " + spread(n) : " within 7 s"}; CPU share it showed ${f2(Math.min(...cpu))} to ${f2(Math.max(...cpu))}, on a CPU or waiting for one ${f2(Math.min(...run))} to ${f2(Math.max(...run))}`);
}

// 3. both rules at once: eight apps start an endless loop together, and the busy-neighbours rule stops each for
// part of every period before the hold limit is reached
for (const of of ["wall", "allowed", "runnable"] as Of[]) {
  const took: number[] = [], cpu: number[] = []; let never = 0;
  for (let k = 0; k < (QUICK ? 1 : 5); k++) {
    const apps: App[] = []; for (let i = 0; i < 8; i++) apps.push(await start("b" + i));
    const sup = new Supervisor({ hold: { limit: 1000, close: CLOSE, of, kill: true }, neighbours: { nearlyAll: 0.9, cpus: 4 } }); const ps = apps.map((a) => sup.add(a)); sup.start();
    await sleep(1300); const t0 = now(); for (const p of ps) void sup.call(p, "/?mode=forever");
    const r = await Promise.all(apps.map((a) => ended(a, t0, 6000))); for (const x of r) if (isNaN(x)) never++; else took.push(x);
    for (const p of ps) cpu.push(share(p, t0 + 300, t0 + 1000)[0]);
    await sup.stop(); for (const a of apps) await stop(a);
  }
  out(`8 endless loops under both rules, limit 1000 ms, share of "${of}"`, `ended ${took.length} of ${took.length + never}${took.length ? ", after ms: " + spread(took) : " within 6 s"}; CPU share each showed in its first second ${f2(Math.min(...cpu))} to ${f2(Math.max(...cpu))}`);
}

// 4. a loop that starts while 16 honest callers of 10 ms keep the app busy
{ const took: number[] = [];
  for (let k = 0; k < (QUICK ? 1 : 5); k++) {
    const a = await start("m"); const sup = new Supervisor({ hold: { limit: 1000, close: CLOSE, of: "wall", kill: true } }); const p = sup.add(a); sup.start();
    let on = true; const work = Array.from({ length: 16 }, async () => { while (on && !a.dead()) await sup.call(p, "/?mode=spin&ms=10", 20_000); });
    await sleep(1300 + Math.random() * 200); const t0 = now(); void sup.call(p, "/?mode=forever"); took.push(await ended(a, t0, 8000)); on = false;
    await sup.stop(); await stop(a); await Promise.all(work);
  }
  out("endless loop in an app with 16 callers of 10 ms, limit 1000 ms: ended after, ms", spread(took)); }

// 5. a loop with no call in flight: the app answers, then holds the thread
{ const first: number[] = [], second: number[] = []; let seenEarly = 0;
  for (let k = 0; k < (QUICK ? 1 : 5); k++) {
    const a = await start("q"); const sup = new Supervisor({ hold: { limit: 1000, close: CLOSE, of: "wall", kill: true } }); const p = sup.add(a); sup.start();
    await sleep(1300); const r = await sup.call(p, "/?mode=late&ms=50"); const t0 = now();
    const early = await ended(a, t0, 4000); if (!isNaN(early)) seenEarly++; first.push(share(p, t0 + 200, now())[0]);
    if (isNaN(early)) { const t1 = now(); void sup.call(p, "/?mode=hello&id=next", 30_000); second.push(await ended(a, t1, 6000)); }
    if (k === 0) out("  (the call that started it was answered)", r);
    await sup.stop(); await stop(a);
  }
  out("a loop begun after its call was answered, no call in flight", `ended in ${seenEarly} of ${first.length} runs within 4 s, while using ${f2(Math.min(...first))} to ${f2(Math.max(...first))} of a thread`);
  out("  once the next call arrives: ended after, ms", second.length ? spread(second) : "-"); }
process.exit(0);
