// How large a server bundle may be, with the whole set on, in a container large enough for the ceiling to stay out of it.
//   what=idle     started and called once    what=bombs   what ends it when its code fills memory, five shapes
//   what=honest   how much it holds before something ends it
//   what=churn    `at` calls at a time for `secs`, each reading 1 MiB of rows and letting go; with nothing kept, and with 30 MB kept
//   what=mixed    the honest load of ../guards/g6-long.ts for `secs`: 4 calls at a time of ten kinds, and one socket kept open
import { args, raw, now, sleep, pct, med, mem } from "./lib";
import { Sup, type Proc } from "./sup";
const APPS = (args.apps ?? "wa,g16").split(","), ROUNDS = +(args.rounds ?? 5), rules = { cap: +(args.cap ?? 384), heap: +(args.heap ?? 160), early: args.early === "1" }, s = new Sup({ ...rules, back: 500 }); let n = 0;
const see = setInterval(() => { for (const p of s.live()) p.peak = Math.max(p.peak, mem(p.app.pid)[0]); }, 5);
export const OPS: Record<string, string[]> = { hello: ["hello?id=1"], read: ["read?kb=77&ms=5"], big: ["read?kb=1024&ms=5"], kit: ["kit"], socket: ["socket?n=20"], upload: ["upload?kb=300"], steps: ["steps?n=200000&times=3"], fill: ["fill?shape=typed&step=10&mb=20", "drop"], wait: ["wait?ms=100"] };
const more = (app: string): Record<string, string[]> => (app.startsWith("wa") ? { client: ["clients?n=1&ms=400", "leave"] } : app.startsWith("g") || app === "tight" ? { drive: ["drive?id=1"] } : {});
for (let round = 1; round <= ROUNDS; round++) for (const app of APPS) for (const what of (args.what ?? "idle,bombs,honest,churn,mixed").split(",")) {
  const one = async () => { const p = await s.start("a" + n++, "one", app); if (p === "rate_limited") throw new Error("the container is too small for this"); return p; }, tag = { what, round, app, ...rules };
  const tell = async (p: Proc, o: object) => { await sleep(120); raw({ ...tag, by: s.why(p), at: p.at || null, peak: p.peak, ...o }); await s.drop(p); };
  if (what === "idle") { const p = await one(); await sleep(1500); const [mb, own] = mem(p.app.pid); await tell(p, { idle: mb, own, up: p.app.up }); }
  if (what === "bombs") for (const shape of ["arrays", "objects", "strings", "rows", "typed"]) { const p = await one(), t = now(), r = await s.call(p, "fill?shape=" + shape); await tell(p, { shape, ms: now() - t, caller: r.slice(0, 40) }); }
  if (what === "honest") for (const [shape, step] of [["rows", 4], ["objects", 10], ["typed", 16]] as const) {
    const p = await one(); let held = 0, last = 0; for (; held < 1000; held += step) { const r = await s.call(p, `fill?shape=${shape}&mb=${step}`); await sleep(60); if (!r.startsWith("200") || p.app.dead()) break; last = mem(p.app.pid)[0]; } await tell(p, { shape, held, last });
  }
  if (what === "churn") for (const kept of [0, 30]) {
    const p = await one(), at = +(args.at ?? 8); if (kept) await s.call(p, `fill?shape=rows&mb=${kept}`); const lat: number[] = [], t0 = now(), end = t0 + +(args.secs ?? 20) * 1000; let failed = 0, limited = 0;
    await Promise.all(Array.from({ length: at }, async () => { while (now() < end && !p.app.dead()) { const t = now(), r = await s.call(p, "read?kb=1024&ms=5"); if (r.startsWith("200")) lat.push(now() - t); else if (r.startsWith("429")) limited++; else failed++; } }));
    await tell(p, { kept, at_once: at, lived: (now() - t0) / 1000, calls: lat.length, p50: med(lat), p99: pct(lat, 99), failed, limited });
  }
  if (what === "mixed") {
    let p = await one(); const ops = Object.entries({ ...OPS, ...more(app) }), t0 = now(), end = t0 + +(args.secs ?? 120) * 1000, ends: string[] = [], rssAll: number[] = []; let calls = 0, bad = 0, limited = 0, most = 0, up: Promise<void> | null = null, first = ""; const during: Record<string, number> = {};
    const again = (dead: Proc) => (up ??= (async () => { await dead.app.gone; ends.push(s.why(dead)); for (const d of dead.during) { const k = d.split("&ms")[0]; during[k] = (during[k] ?? 0) + 1; } most = Math.max(most, dead.peak); await s.drop(dead); p = await one(); up = null; })()), trail = setInterval(() => rssAll.push(p.mb), 500);
    const stay = (async () => { while (now() < end - 3000) { const q = p; await s.call(q, `socket?n=${Math.max(1, Math.floor((end - now()) / 1000) - 2)}&gap=990`, { t: 3e6 }); if (q.app.dead()) await sleep(300); } })();
    await Promise.all(Array.from({ length: 4 }, async (_, w) => { for (let i = w * 3; now() < end; i++) { while (up) await up; const q = p; for (const path of ops[i % ops.length][1]) { const r = await s.call(q, path, { t: 30_000 }); calls++; if (r.startsWith("429")) limited++; else if (!r.startsWith("200")) { bad++; first ||= path + ": " + r.slice(0, 160); } if (q.app.dead()) { await again(q); break; } } await sleep(20); } }));
    await stay; clearInterval(trail); most = Math.max(most, p.peak); await tell(p, { secs: +(args.secs ?? 120), ends: ends.length, endedBy: ends.join() || "nothing", during, calls, bad, limited, most, p50rss: med(rssAll), p95rss: pct(rssAll, 95), first });
  }
}
clearInterval(see); await s.close(); console.log("DONE"); process.exit(0);
