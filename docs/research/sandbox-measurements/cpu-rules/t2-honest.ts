// Holding the thread, the honest apps: each case runs with the supervisor reading but ending nothing, and the
// readings are then put through the rule for every hold limit, every "close to a full thread" and both ways of
// reading the share. So one run answers for all of them, and says how close to a full thread the app came.
import { start, spawnApp, ready, stop, call, out, sleep, now, f0, f2, med, pct, type App } from "./sbx";
import { Supervisor, holds, type Of, type Proc, type Sample } from "./sup";
const QUICK = !!process.env.QUICK, RUNS = QUICK ? 1 : 5, LIMITS = [1000, 2000, 5000], CLOSES = [0.5, 0.8, 0.9, 0.95];
type Trace = (Sample & { stretch: number })[];
// when the rule would first have ended the process (ms after the trace began), or NaN
function wouldEnd(tr: Trace, limit: number, close: number, of: Of) { for (let i = 1; i < tr.length; i++) if (holds(tr.slice(Math.max(0, i - 399), i + 1), tr[i].stretch, limit, close, of)) return tr[i].t - tr[0].t; return NaN; }
// the largest share of a thread across any stretch of `limit` ms with a call in flight and none finished
function worst(tr: Trace, limit: number, of: Of) { let w = NaN; for (let i = 1; i < tr.length; i++) { const b = tr[i]; if (!b.stretch || b.t - b.stretch < limit) continue; let j = i; while (j > 0 && tr[j].t > b.t - limit) j--; const a = tr[j]; if (b.t - a.t < limit) continue; const s = of === "wall" ? (b.cpu - a.cpu) / (b.t - a.t) : (b.ran - a.ran + b.waited - a.waited) / (b.t - a.t - (b.stopped - a.stopped)); w = isNaN(w) ? s : Math.max(w, s); } return w; }
const longest = (tr: Trace) => Math.max(0, ...tr.map((s) => (s.stretch ? s.t - s.stretch : 0)));

async function honest(title: string, run: (sup: Supervisor, p: Proc, a: App) => Promise<string | void>, o: { neighbours?: number; prepare?: (a: App) => Promise<void> } = {}) {
  const traces: Trace[] = [], notes: string[] = [];
  for (let k = 0; k < RUNS; k++) {
    const nb: App[] = []; for (let i = 0; i < (o.neighbours ?? 0); i++) nb.push(await start("n" + i));
    const a = await start("h"); await o.prepare?.(a);
    const sup = new Supervisor({ trace: true }); const p = sup.add(a); sup.start();
    const spins = nb.map((x) => call(x, "/?mode=spin&ms=120000", 200_000)); await sleep(400);
    const note = await run(sup, p, a); if (note) notes.push(note);
    await sleep(100); await sup.stop(); traces.push(p.trace!); await stop(a); for (const x of nb) await stop(x); await Promise.all(spins);
  }
  out(title, `${RUNS} runs of ${f0(med(traces.map((t) => (t[t.length - 1].t - t[0].t) / 1000)))} s; longest time with a call in flight and none finished ${f0(Math.max(...traces.map(longest)))} ms`);
  for (const limit of LIMITS) {
    const cells = (["wall", "runnable"] as Of[]).map((of) => { const w = traces.map((t) => worst(t, limit, of)).filter((x) => !isNaN(x));
      return `share of ${of}: ended in ` + CLOSES.map((c) => `${traces.filter((t) => !isNaN(wouldEnd(t, limit, c, of))).length}/${RUNS} at ${c}`).join(", ") + (w.length ? `; highest share ${f2(Math.max(...w))}` : "; no such stretch"); });
    const at = traces.map((t) => wouldEnd(t, limit, 0.9, "wall")).filter((x) => !isNaN(x));
    out(`  limit ${limit} ms`, cells.join(" | ") + (at.length ? ` | as written at 0.9 it ends ${f0(Math.min(...at))} to ${f0(Math.max(...at))} ms into the run` : ""));
  }
  if (notes.length) out("  what the app answered", notes.slice(0, 3).join(" ; "));
}
const callers = (sup: Supervisor, p: Proc, n: number, path: string, ms: number) => { const end = now() + ms; return Promise.all(Array.from({ length: n }, async () => { while (now() < end) await sup.call(p, path); })); };

await honest("16 callers of 10 ms", (sup, p) => callers(sup, p, 16, "/?mode=spin&ms=10", QUICK ? 3000 : 12_000).then(() => {}));
await honest("16 callers of 10 ms beside 8 busy neighbours", (sup, p) => callers(sup, p, 16, "/?mode=spin&ms=10", QUICK ? 3000 : 12_000).then(() => {}), { neighbours: 8 });
await honest("16 callers of 1 s", (sup, p) => callers(sup, p, 16, "/?mode=spin&ms=1000", QUICK ? 3000 : 20_000).then(() => {}));
// the same 16 callers, the supervisor letting one call into the process at a time
await honest("16 callers of 1 s, let in one at a time", async (sup, p, a) => { const end = now() + (QUICK ? 3000 : 20_000); let line = Promise.resolve();
  await Promise.all(Array.from({ length: 16 }, async () => { while (now() < end) { const mine = line.then(() => sup.call(p, "/?mode=spin&ms=1000")); line = mine.then(() => {}); await mine; } })); });
await honest("4 callers of 400 ms", (sup, p) => callers(sup, p, 4, "/?mode=spin&ms=400", QUICK ? 3000 : 12_000).then(() => {}));
await honest("one call that computes for 8 s", async (sup, p) => { await sup.call(p, "/?mode=spin&ms=8000"); });
await honest("one call that waits 8 s and computes nothing", async (sup, p) => { await sup.call(p, "/?mode=wait&ms=8000"); });
await honest("one call of 8 s that computes 10 ms in every 20", async (sup, p) => { await sup.call(p, "/?mode=half&busy=10&every=20&ms=8000"); });
await honest("one call of 8 s that computes 10 ms in every 20, beside 8 busy neighbours", async (sup, p) => { await sup.call(p, "/?mode=half&busy=10&every=20&ms=8000"); }, { neighbours: 8 });
for (const mb of [6, 24]) {
  await honest(`JSON of ${mb} MB: made once, then parsed 10 times, one call at a time`, async (sup, p) => { const made = await sup.call(p, `/?mode=jsonprep&mb=${mb}`); let last = ""; for (let i = 0; i < 10; i++) last = await sup.call(p, `/?mode=json&mb=${mb}`); return made.slice(4) + ", " + last.slice(4); });
  await honest(`JSON of ${mb} MB parsed by 16 callers at once`, (sup, p) => callers(sup, p, 16, `/?mode=json&mb=${mb}`, QUICK ? 3000 : 10_000).then(() => {}), { prepare: async (a) => { await call(a, `/?mode=jsonprep&mb=${mb}`); } });
}

// a start under eight looping neighbours: the process is watched from the moment it is made, its first call in flight
{ const ups: number[] = [], shares: number[] = [], run: number[] = [];
  for (let k = 0; k < RUNS; k++) {
    const nb: App[] = []; for (let i = 0; i < 8; i++) nb.push(await start("n" + i)); const spins = nb.map((x) => call(x, "/?mode=spin&ms=60000", 100_000)); await sleep(300);
    const sup = new Supervisor({ trace: true }); sup.start();
    for (let i = 0; i < (QUICK ? 3 : 15); i++) { const a = spawnApp("s"); const p = sup.add(a); sup.begin(p, a.at); await ready(a); sup.end(p); ups.push(a.up);
      const tr = p.trace!; if (tr.length > 1) { const x = tr[0], y = tr[tr.length - 1]; shares.push((y.cpu - x.cpu) / (y.t - x.t)); run.push((y.ran - x.ran + y.waited - x.waited) / (y.t - x.t)); }
      sup.remove(p); await stop(a); }
    await sup.stop(); for (const x of nb) await stop(x); await Promise.all(spins);
  }
  out("a start beside 8 looping neighbours: start to first answer, ms", `${ups.length} starts: median ${f0(med(ups))}, p99 ${f0(pct(ups, 99))}, max ${f0(Math.max(...ups))}; so ended in 0 of ${ups.length} at any limit of ${f0(Math.max(...ups))} ms or more`);
  out("  share of a thread while starting (where two readings fell inside it)", shares.length ? `CPU ${f2(Math.min(...shares))} to ${f2(Math.max(...shares))}, on a CPU or waiting ${f2(Math.min(...run))} to ${f2(Math.max(...run))}` : "no start lasted two readings"); }
process.exit(0);
