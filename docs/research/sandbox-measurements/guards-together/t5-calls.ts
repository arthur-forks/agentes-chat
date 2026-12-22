// Calls in flight in one process, with rule 5. n calls start together, or n callers call again and again for `secs`.
//   kind=rows1024|rows256|rows77  a call that reads so many kB of rows and holds them for a second
//   kind=echo1024   1 MiB of input, sent back      kind=pages  four answers of 1 MiB, all kept until the call ends: the rule
//   counts the largest single one (count=all: every one, a named change)   check=arrival|turn (gate.ts)   gate=off  no rule 5, as before
import { args, raw, now, sleep, med, pct, mem } from "./lib";
import { Sup, refused } from "./sup";
import { RULE5 } from "./gate";
const check = (args.check ?? "turn") as "turn", early = args.early === "1", s = new Sup({ early, gate: args.gate === "off" ? null : { ...RULE5, check, count: args.count === "all" ? "all" : undefined, bytes: +(args.bytes ?? 50) * 2 ** 20 } }), MIB = new Uint8Array(2 ** 20).fill(7), see = setInterval(() => { for (const p of s.live()) p.peak = Math.max(p.peak, mem(p.app.pid)[0]); }, 5); let id = 0;
const KINDS: Record<string, { path: string; body?: Uint8Array }> = { rows77: { path: "read?kb=77&ms=1000" }, rows256: { path: "read?kb=256&ms=1000" }, rows1024: { path: "read?kb=1024&ms=1000" }, echo1024: { path: "echo", body: MIB }, pages: { path: "pages?n=4&kb=1024&ms=1000" } };
// what=listeners: fifty Listeners' calls and a hundred others, then one more
if (args.what === "listeners") for (let round = 1; round <= +(args.rounds ?? 5); round++) {
  const p = await s.start("l" + id++, "one", "bare"); if (p === "rate_limited") throw new Error("the container is too small for this");
  for (let i = 0; i < 50; i++) void s.call(p, "wait?ms=60000", { listener: true }); await sleep(100); const all = Array.from({ length: 100 }, () => s.call(p, "wait?ms=1000")); await sleep(300); const t = now(), one = await s.call(p, "hello?id=1"), ms = now() - t, rs = await Promise.all(all), after = await s.call(p, "hello?id=2");
  raw({ what: "listeners", round, answered: rs.filter((r) => r.startsWith("200")).length, refused: rs.filter(refused).length, nextOne: one.slice(0, 40), ms, after: after.slice(0, 6), refusedBy: p.gate?.refused }); await s.drop(p);
} else for (let round = 1; round <= +(args.rounds ?? 5); round++) for (const app of (args.apps ?? "bare,wa,g16").split(",")) for (const kind of (args.kinds ?? Object.keys(KINDS).join()).split(",")) for (const n of (args.ns ?? "50,100,200").split(",").map(Number)) for (const secs of (args.secs ?? "0").split(",").map(Number)) {
  const p = await s.start("c" + id++, "one", app); if (p === "rate_limited") throw new Error("the container is too small for this"); const k = KINDS[kind]; await s.call(p, k.path, { body: k.body });
  const ok: number[] = [], no: number[] = []; const t0 = now(), said: Record<string, number> = {}; let bad = 0;
  await Promise.all(Array.from({ length: n }, async () => { do { const t = now(), r = await s.call(p, k.path, { body: k.body, t: 30_000 }), ms = now() - t; if (r.startsWith("200")) ok.push(ms); else { said[r.slice(0, 40)] = (said[r.slice(0, 40)] ?? 0) + 1; if (refused(r)) { no.push(ms); if (secs) await sleep(100); } else bad++; } } while (now() - t0 < secs * 1000 && !p.app.dead()); }));
  const lived = now() - t0; await sleep(120); const again = p.app.dead() ? "dead" : (await s.call(p, k.path, { body: k.body })).slice(0, 3);
  raw({ what: "calls", round, early, app, kind, n, secs, check: args.gate === "off" ? "off" : check, bytes: +(args.bytes ?? 50), count: args.count, by: s.why(p), peak: p.peak, answered: ok.length, limited: no.length, failed: bad, okP50: med(ok), okMax: pct(ok, 100), noP50: med(no), noMax: pct(no, 100), lived, said, mostMb: (p.gate?.most.bytes ?? 0) / 2 ** 20, mostStatements: p.gate?.most.running, mostLine: p.gate?.most.line, refused: p.gate?.refused, again }); await s.drop(p);
}
clearInterval(see); await s.close(); console.log("DONE"); process.exit(0);
