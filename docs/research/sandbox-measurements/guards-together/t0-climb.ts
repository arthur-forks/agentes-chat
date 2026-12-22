// What a process holds as it answers more and more calls that keep nothing: 8 at a time for `secs`, read every 1000 calls.
//   path=<call>  app=<bundle>  keys=0 without the two small workers that check and add the app's key
//   flags=<a,b>  more V8 flags   cap=<MB>  heap=<MB>   gap=<ms> each caller waits this long between calls
import { args, raw, mem, now, sleep, start, call, kernelKills } from "./lib";
const secs = +(args.secs ?? 40), cap = +(args.cap ?? 900), flags = args.flags ? args.flags.split(",").map((f) => "--" + f.replace(":", "=")) : [], path = args.path ?? "hello?id=1", app = args.app ?? "bare";
for (let round = 1; round <= +(args.rounds ?? 1); round++) {
  const a = await start("climb" + round, { app, heap: +(args.heap ?? 160), keys: args.keys !== "0", flags }), first = mem(a.pid)[0], t0 = now(), trail: number[] = []; let n = 0, most = 0, at = 0, falls = 0, before = first, failed = 0;
  const w = setInterval(() => { const m = mem(a.pid)[0]; most = Math.max(most, m); if (m < before - 15) falls++; before = m; if (m > cap && !at) { at = n; a.p.kill("SIGKILL"); } }, 50);
  await Promise.all(Array.from({ length: +(args.at ?? 8) }, async () => { while (now() - t0 < secs * 1000 && !a.dead()) { const r = await call(a, path); if (!r.startsWith("200")) failed++; if (++n % 1000 === 0) trail.push(Math.round(mem(a.pid)[0])); if (args.gap) await sleep(+args.gap); } }));
  const last = mem(a.pid)[0], took = (now() - t0) / 1000; await sleep(5000); const rested = a.dead() ? null : mem(a.pid)[0]; clearInterval(w);
  raw({ what: "climb", round, app, path, keys: args.keys !== "0", flags: flags.join(" "), cap, heap: +(args.heap ?? 160), gap: +(args.gap ?? 0), first, calls: n, took, most, last, rested, falls, endedAtCall: at || null, kbACall: ((at ? most : last) - first) * 1024 / n, failed: failed && !at ? failed : 0, trail: trail.filter((_, i) => i % Math.ceil(trail.length / 16) === 0).join(" ") }); if (flags.includes("--trace-gc")) console.log(a.err().split("\n").slice(-25).join("\n")); if (!a.dead()) a.p.kill("SIGKILL"); await a.gone; a.close();
}
console.log("DONE"); process.exit(0);
