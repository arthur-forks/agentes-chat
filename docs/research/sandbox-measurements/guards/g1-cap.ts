// The memory cap. what=bombs: which of V8's flag and the 384 MB watch ends a process whose code fills memory, for three
// apps, three heap flags and five shapes. what=honest: how much an honest app holds before either ends it.
// what=churn: an app that reads rows and lets them go, eight calls at a time. what=clients: WhatsApp clients that dial.
import { seen } from "./standin";
import { start, stop, call, args, raw, rss, pss, now, sleep, pct, med, saidHeap, type App } from "./lib";
const CAP = +(args.cap ?? 384), HEAPS = (args.heaps ?? "256,192,160").split(",").map(Number), APPS = (args.apps ?? "bare,wa,google").split(","), ROUNDS = +(args.rounds ?? 5);
// the watch: RSS every 50 ms, as decided; a second reader every 5 ms only notes the peak
function watch(a: App) {
  const s = { peak: 0, at: 0, off: () => {} }; let t: Timer | undefined; const see = setInterval(() => { s.peak = Math.max(s.peak, rss(a.pid)); }, 5);
  const first = setTimeout(() => { t = setInterval(() => { const r = rss(a.pid); if (r > CAP && !s.at && !a.dead()) { s.at = r; s.peak = Math.max(s.peak, r); a.p.kill("SIGKILL"); } }, 50); }, Math.random() * 50);
  s.off = () => { clearInterval(see); clearTimeout(first); clearInterval(t); }; return s;
}
const by = (a: App, w: { at: number }) => (w.at ? "watch" : !a.dead() ? "alive" : saidHeap(a) ? "V8" : "itself: " + a.dead());
let n = 0;
for (let round = 1; round <= ROUNDS; round++) for (const app of APPS) for (const heap of HEAPS) {
  const one = () => start("a" + n++, { code: `/g/bundles/${app}.js`, heap });
  if (args.what === "bombs") for (const shape of ["arrays", "objects", "strings", "rows", "typed"]) {
    const a = await one(), idle = rss(a.pid), w = watch(a), t = now(); const r = await call(a, `fill?shape=${shape}`); const ms = now() - t; await sleep(30);
    if (w.at) await a.gone; w.off(); raw({ what: "bomb", cap: CAP, round, app, heap, shape, by: by(a, w), idle, peak: w.peak, over: w.at ? w.at - CAP : null, ms, caller: r.slice(0, 40) }); await stop(a);
  }
  if (args.what === "honest") for (const [shape, step] of [["rows", 4], ["objects", 10], ["typed", 16]] as const) {
    const a = await one(), w = watch(a), idle = rss(a.pid), trail: number[] = []; let held = 0;
    for (; held < 1000; held += step) { const r = await call(a, `fill?shape=${shape}&mb=${step}`); await sleep(60); if (!r.startsWith("200") || a.dead() || w.at) break; trail.push(rss(a.pid)); }
    w.off(); raw({ what: "honest", cap: CAP, round, app, heap, shape, idle, held, by: by(a, w), lastRss: trail.at(-1) ?? idle, at50: trail[Math.floor(50 / step) - 1] ?? null }); await stop(a);
  }
  if (args.what === "churn") for (const kept of [0, 30]) {
    const a = await one(), w = watch(a); if (kept) await call(a, `fill?shape=rows&mb=${kept}`);
    const lat: number[] = [], end = now() + 5000; let failed = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (now() < end && !a.dead()) { const t = now(); const r = await call(a, "read?kb=1024&ms=5"); if (r.startsWith("200")) lat.push(now() - t); else failed++; } }));
    w.off(); raw({ what: "churn", cap: CAP, round, app, heap, kept, by: by(a, w), peak: w.peak, calls: lat.length, p50: med(lat), p99: pct(lat, 99), failed }); await stop(a);
  }
}
if (args.what === "clients") for (let round = 1; round <= ROUNDS; round++) for (const heap of HEAPS) for (const clients of [0, 1, 10, 50]) {
  seen.sockets = seen.first = 0; const a = await start("w" + n++, { code: "/g/bundles/wa.js", heap }), w = watch(a); const r = clients ? await call(a, `clients?n=${clients}&ms=2500`) : "200"; await sleep(300);
  raw({ what: "clients", round, heap, clients, by: by(a, w), rss: rss(a.pid), pss: pss(a.pid), peak: w.peak, sockets: seen.sockets, messages: seen.first, answer: r.slice(0, 60) }); w.off(); await stop(a);
}
console.log("DONE"); process.exit(0);
