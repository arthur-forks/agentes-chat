// Calls in flight in one process. what=many: n calls at once, each started together, with no limit but the memory
// rules; what=limit: the supervisor's own count, at 100, and what the hundred-and-first meets; what=computing: calls
// that compute, against the rule on unbroken computing (../cpu-rules-2/sup.ts, read as time let run, no kill).
import { start, stop, call, args, raw, rss, now, sleep, med, pct, saidHeap, type App } from "./lib";
import { Supervisor } from "/cpu2/sup";
const ROUNDS = +(args.rounds ?? 5), HEAPS = (args.heaps ?? "192,256,160").split(",").map(Number), APPS = (args.apps ?? "bare,wa,google").split(",");
let id = 0;
function watch(a: App) { const s = { peak: 0, at: 0, off: () => {} }; const see = setInterval(() => { s.peak = Math.max(s.peak, rss(a.pid)); }, 5), t = setInterval(() => { const r = rss(a.pid); if (r > 384 && !s.at && !a.dead()) { s.at = r; a.p.kill("SIGKILL"); } }, 50); s.off = () => { clearInterval(see); clearInterval(t); }; return s; }
const KINDS: Record<string, { path: string; body?: Uint8Array }> = {
  wait: { path: "wait?ms=1000" },                       // waits on a service, holds nothing
  rows77: { path: "read?kb=77&ms=1000" },               // 100 rows of 30 columns held for a second
  rows256: { path: "read?kb=256&ms=1000" },
  rows1024: { path: "read?kb=1024&ms=1000" },           // the largest answer between an app's own code
  echo1024: { path: "echo", body: new Uint8Array(2 ** 20).fill(7) }, // the largest input, handed back
};
for (let round = 1; round <= ROUNDS; round++) {
  if (args.what === "many") for (const app of APPS) for (const heap of HEAPS) for (const kind of Object.keys(KINDS)) for (const n of (args.ns ?? "1,25,50,100,200").split(",").map(Number)) {
    if (heap !== 192 && !(kind.endsWith("1024") && (n === 50 || n === 100))) continue; // the other two flags only where memory is near the limit
    const k = KINDS[kind], a = await start("c" + id++, { code: `/g/bundles/${app}.js`, heap }), idle = rss(a.pid), w = watch(a); await call(a, k.path, { body: k.body });
    const lat: number[] = []; const rs = await Promise.all(Array.from({ length: n }, async () => { const t = now(); const r = await call(a, k.path, { body: k.body }); lat.push(now() - t); return r; }));
    await sleep(20); w.off(); raw({ what: "many", round, app, heap, kind, n, idle, peak: w.peak, by: w.at ? "watch" : a.dead() ? (saidHeap(a) ? "V8" : a.dead()) : "alive", ok: rs.filter((r) => r.startsWith("200")).length, p50: med(lat), max: pct(lat, 100), bad: rs.find((r) => !r.startsWith("200"))?.slice(0, 60) }); await stop(a);
  }
  if (args.what === "limit") {
    const a = await start("l" + id++, {}); let flying = 0; const line: (() => void)[] = [];
    const go = async (path: string) => { flying++; try { return await call(a, path); } finally { flying--; line.shift()?.(); } };
    const refuse = async (path: string) => { const t = now(); if (flying >= 100) return { r: "limit_reached calls_in_flight", ms: now() - t }; const r = await go(path); return { r, ms: now() - t }; };
    const queue = async (path: string) => { const t = now(); if (flying >= 100) await new Promise<void>((ok) => line.push(ok)); const r = await go(path); return { r, ms: now() - t }; };
    for (const [how, f] of [["none", async (p: string) => { const t = now(); return { r: await go(p), ms: now() - t }; }], ["refuse", refuse], ["queue", queue]] as const) {
      const all = Array.from({ length: 100 }, (_, i) => go(`wait?ms=${1000 + i * 10}`)); await sleep(300); const last = await f("hello?id=101"); const during = flying; const rest = await Promise.all(all); await sleep(20); const after = await f("hello?id=102");
      raw({ what: "limit", round, how, flyingThen: during, got: last.r.slice(0, 50), ms: last.ms, others: rest.filter((r) => r.startsWith("200")).length, afterwards: after.r.slice(0, 20) });
    }
    // fifty Listeners' calls never end: what is left of the hundred for everybody else
    const listeners = Array.from({ length: 50 }, () => go("wait?ms=3000")); await sleep(100); let refused = 0; const others = await Promise.all(Array.from({ length: 60 }, () => refuse("wait?ms=500"))); refused = others.filter((x) => x.r.startsWith("limit")).length; await Promise.all(listeners);
    raw({ what: "limit", round, how: "fifty Listeners and sixty calls", refused }); await stop(a);
  }
  if (args.what === "computing") for (const [n, ms, times] of [[1, 60, 2], [40, 60, 2], [100, 20, 2], [100, 30, 2], [100, 60, 2], [100, 60, 1], [100, 100, 2]] as const) {
    const a = await start("k" + id++, {}); let turns = 2e6; for (let i = 0; i < 6; i++) { const t = now(); await call(a, `spin?n=${Math.round(turns)}`); turns *= Math.min(20, ms / Math.max(0.3, now() - t)); }
    const s = new Supervisor({}); const p = s.add(a as never); s.start(); await sleep(200); const t = now(), ends: number[] = [];
    const rs = await Promise.all(Array.from({ length: n }, async () => { const r = await call(a, `steps?n=${Math.round(turns)}&times=${times}&ms=5`); if (r.startsWith("200")) p.done = now(); ends.push(now() - t); return r; }));
    raw({ what: "computing", round, n, ms, times, first: Math.min(...ends), all: Math.max(...ends), wouldEnd: p.heldFree ? p.heldFree - t : 0, ok: rs.filter((r) => r.startsWith("200")).length }); await s.stop(); await stop(a);
  }
}
console.log("DONE"); process.exit(0);
