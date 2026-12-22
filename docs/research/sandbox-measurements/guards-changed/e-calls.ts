// A hundred callers of one app under rule 5 with 25 MiB: is any call of an ordinary size refused?
//   kinds=rows77,rows256   a call that reads so many kB of rows and holds them for a second     in256  the same as input, sent back     three77,three256  three such reads in one call
//   once (secs=0) or again and again for `secs`     callers=100
import { args, raw, now, sleep, med, pct } from "./lib";
import { Sup, rules, refused } from "./sup";
const o = rules(args), n = +(args.callers ?? 100), s = new Sup(o); let id = 0; const KIND: Record<string, { path: string; kb?: number }> = { rows77: { path: "read?kb=77&ms=1000" }, rows200: { path: "read?kb=200&ms=1000" }, rows256: { path: "read?kb=256&ms=1000" }, in256: { path: "echo", kb: 256 }, three77: { path: "pages?n=3&kb=77&ms=1000" }, three256: { path: "pages?n=3&kb=256&ms=1000" } };
for (let round = 1; round <= +(args.rounds ?? 5); round++) for (const app of (args.apps ?? "bare,wa,g12-ascii").split(",")) for (const kind of (args.kinds ?? "rows77,rows200,rows256,in256,three77,three256").split(",")) for (const secs of (args.secs ?? "0,10").split(",").map(Number)) {
  const a = s.of("app" + id++, "one", app), k = KIND[kind], body = k.kb ? new Uint8Array(k.kb * 1024).fill(7) : undefined, ok: number[] = [], said: Record<string, number> = {}, t0 = now(); await s.wake(a); let no = 0, bad = 0;
  await Promise.all(Array.from({ length: n }, async () => { do { const x = await s.use(a, k.path, { body, t: 30_000 }); if (x.r.startsWith("200")) ok.push(x.ms); else { said[x.r.slice(0, 44)] = (said[x.r.slice(0, 44)] ?? 0) + 1; if (refused(x.r)) { no++; if (secs) await sleep(100); } else bad++; } } while (now() - t0 < secs * 1000); }));
  while (a.replacing) await sleep(50); const ends = s.ends.filter((e) => e.app === a.name && e.by !== "replaced");
  raw({ what: "calls", round, ...o, app, kind, callers: n, secs, answered: ok.length, limited: no, failed: bad, said, p50: med(ok), most: pct(ok, 100), mostMb: a.gate.most.bytes / 2 ** 20, mostCalls: a.gate.most.calls, mostLine: a.gate.most.line, refusedBy: a.gate.refused, peak: Math.max(0, ...s.procs.filter((p) => p.a === a).map((p) => p.peak)), ended: ends.map((e) => `${e.by} at ${Math.round(e.mb / 10) * 10}${e.old ? ", replaced" : ""}`).sort().join(), swaps: s.swaps.filter((w) => w.app === a.name).length }); await s.drop(a);
}
await s.close(); console.log("DONE"); process.exit(0);
