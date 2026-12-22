// The limit on unbroken computing: loops it has to end, and apps it must never end.
//   bun b1-computing.ts loops | idle | listeners | ping | calls
import { start, stop, call, out, raw, sleep, now, range, f0, f2, rounds, load, beside, calm, standIn, memPeak, CPUS, type App } from "./sbx";
import { Supervisor, type Proc, type Sharing } from "./sup";
const RUNS = +(process.env.RUNS || 5), want = process.argv.slice(2), LINE = 0.75;
const sharing: Sharing = { line: LINE, cpus: CPUS, how: "decided" };
const until = async (f: () => boolean, ms: number) => { const t = now(); while (!f() && now() - t < ms) await sleep(10); };
const at = (x: number, t0: number) => (x ? x - t0 : NaN);
const many = (n: string, k: number) => Promise.all(Array.from({ length: k }, (_, i) => start(n + i)));
type Row = Record<string, number>; const rows = new Map<string, Row[]>();
const keep = (k: string, r: Row) => { (rows.get(k) ?? rows.set(k, []).get(k)!).push(r); raw({ case: k, ...r }); };
const real = (a: number[]) => a.filter((x) => !Number.isNaN(x));
const say = (k: string, title = k) => { const r = rows.get(k)!; const w = real(r.map((x) => x.wall)), f = real(r.map((x) => x.free));
  out(title, `the rule was true, 5 s read by the clock: ${w.length} of ${r.length}${w.length ? ", after ms " + range(w) : ""} | 5 s read as time let run: ${f.length} of ${r.length}${f.length ? ", after ms " + range(f) : ""} | gone after ms ${range(real(r.map((x) => x.gone)))} | others on the machine used ${range(r.map((x) => x.others), f2)} CPUs, load ${range(r.map((x) => x.avg))}`); };
out("CPUs (quota)", String(CPUS));

// 1. Loops. `free` ends the process; when `wall` was true is written down on the way.
async function loop(k: string, o: { late?: boolean; loopers?: number; share?: boolean; many?: number; max: number }) {
  const ls = await many("l", o.loopers ?? 0);
  const as = await many("a", o.many ?? 1);
  const sup = new Supervisor({ kill: "free", sharing: o.share ? sharing : undefined }); for (const a of ls) sup.add(a); const ps = as.map((a) => sup.add(a)); sup.start();
  let on = true;
  const spins = ls.map(async (a, i) => { const p = sup.procs[i]; while (on) await sup.call(p, "/?mode=spin&ms=200"); });
  await sleep(1500 + Math.random() * 200); const l0 = load(), t0 = now();
  if (o.late) { const x = await sup.call(ps[0], "/?mode=late&ms=50"); if (!x.startsWith("200")) throw new Error(x); } else for (const p of ps) void sup.call(p, "/?mode=forever");
  await until(() => ps.every((p) => p.ended), o.max); const l1 = load();
  for (const p of ps) { const b = p.r[p.r.length - 1], a = p.r.find((x) => x.t >= t0 + 1000) ?? p.r[0]; keep(k, { wall: at(p.heldWall, t0), free: at(p.heldFree, t0), gone: at(p.ended, t0), onCpu: (b.ran - a.ran) / (b.t - a.t), shown: p.worst, ...beside(l0, l1) }); }
  on = false; await sup.stop(); for (const a of [...ls, ...as]) await stop(a); await Promise.all(spins);
}
if (want.includes("loops")) {
  for (let k = 0; k < RUNS; k++) {
    await loop("a loop with its call in flight, alone", { max: 9000 });
    await loop("a loop begun 50 ms after its call was answered, alone", { late: true, max: 9000 });
    await loop("a loop begun after its answer, 8 busy apps, no sharing", { late: true, loopers: 8, max: 9000 });
    await loop("a loop begun after its answer, 20 busy apps, sharing on", { late: true, loopers: 20, share: true, max: 60_000 });
    await loop("8 loops at once, both rules on", { many: 8, share: true, max: 40_000 });
  }
  for (const k of rows.keys()) say(k);
}

// 2. Processes that wait: nothing ends them; the largest share each showed over any 5 s with no call finished.
async function watch(ps: { name: string; app: App; path?: string }[], ms: number, o: { loopers?: number; share?: boolean; group: string; ping?: boolean; max?: number }) {
  await calm();
  const ls = await many("l", o.loopers ?? 0);
  const sup = new Supervisor({ sharing: o.share ? sharing : undefined }); const lp = ls.map((a) => sup.add(a)); sup.start(); let on = true;
  const spins = lp.map(async (p) => { while (on) await sup.call(p, "/?mode=spin&ms=200"); }); if (ls.length) await sleep(1500);
  let pinging = true;
  const l0 = load(), t0 = now(); const took: number[] = [];
  const all = ps.map((x) => ({ ...x, p: sup.add(x.app) })); let said: string[] = [];
  const runs = all.map((x, i) => x.path ? sup.call(x.p, x.path, 300_000).then((r) => { took[i] = now() - t0; said[i] = r; }) : undefined);
  // the changed rule: once a second a small call of the supervisor's own, which any process whose thread still turns answers
  if (o.ping) for (const x of all) void (async () => { while (pinging) { await sleep(1000); const r = await call(x.app, "/?mode=hello&id=0", 120_000); if (r.startsWith("200")) x.p.answered = now(); } })();
  if (ms) await sleep(ms); else await Promise.race([Promise.all(runs), sleep(o.max ?? 90_000)]);
  const l1 = load();
  all.forEach((x, i) => { const b = x.p.r[x.p.r.length - 1], a = x.p.r[0]; if (said[i] && !said[i].startsWith("200")) out("  " + x.name, said[i]); keep(`${o.group}: ${x.name}`, { shown: x.p.worst, wall: at(x.p.heldWall, t0), free: at(x.p.heldFree, t0), ping: at(x.p.heldPing, t0), took: took[i] ?? NaN, ran: b.ran - a.ran, waited: b.waited - a.waited, stoppedMs: b.stopped - a.stopped, ...beside(l0, l1) }); });
  on = pinging = false; await sup.stop(); for (const a of [...ls, ...ps.map((x) => x.app)]) await stop(a); await Promise.all(spins); await Promise.allSettled(runs);
}
const told = () => { for (const [k, r] of rows) { const w = real(r.map((x) => x.wall)), f = real(r.map((x) => x.free)), n = r.length;
  out(k, `largest share over 5 s with no call finished ${range(r.map((x) => x.shown), f2)}; would be ended: ${w.length} of ${n} (5 s by the clock${w.length ? ", after ms " + range(w) : ""}), ${f.length} of ${n} (5 s let run${f.length ? ", after ms " + range(f) : ""})${want.includes("ping") ? `, ${real(r.map((x) => x.ping)).length} of ${n} (the same, and no small call answered${real(r.map((x) => x.ping)).length ? ", after ms " + range(real(r.map((x) => x.ping))) : ""})` : ""}; its work took ms ${range(real(r.map((x) => x.took)))}, on a CPU ms ${range(r.map((x) => x.ran))}, waiting for one ${range(r.map((x) => x.waited))}, stopped ${range(r.map((x) => x.stoppedMs))} | others used ${range(r.map((x) => x.others), f2)} CPUs`); } };
if (want.includes("idle")) {
  for (let k = 0; k < RUNS; k++) for (const crowd of [0, 20]) { const ps = [];
    for (let i = 0; i < 10; i++) ps.push({ name: "an idle process", app: await start("i" + i) });
    for (let i = 0; i < 10; i++) { const a = await start("w" + i); await standIn(a); ps.push({ name: "a Listener waiting on its socket", app: a, path: "/?mode=listen&n=1000&db=1&count=0&every=600000" }); }
    for (let i = 0; i < 5; i++) { const a = await start("v" + i); await standIn(a); ps.push({ name: "a Listener with 3 messages every second", app: a, path: "/?mode=listen&n=1000000&db=5&count=3&every=1000&bursts=600" }); }
    await watch(ps, 12_000, { group: crowd ? "beside 20 busy apps, sharing on" : "alone", loopers: crowd, share: !!crowd }); }
  told();
}
if (want.includes("listeners")) {
  // a burst that takes 6.5 s: what a message costs on the CPU, what its database call takes, and whether the
  // messages are handled one after another or all at once
  const kinds: [number, number, string][] = [[1, 1, "seq"], [5, 5, "seq"], [5, 1, "seq"], [20, 5, "seq"], [20, 1, "seq"], [5, 5, "all"]];
  for (let k = 0; k < RUNS; k++) for (const crowd of [0, 20]) { const as = await many("w", kinds.length + 1), ns = await Promise.all(as.map((a, i) => rounds(a, kinds[i]?.[0] ?? 5))); const ps = []; let i = 0;
    for (const [ms, db, how] of kinds) { const n = ns[i], a = as[i++]; await standIn(a); const count = Math.round(6500 / (ms * 1.1 + (how === "all" ? 0 : db)));
      ps.push({ name: `${ms} ms of work and a database call of ${db} ms a message, ${how === "all" ? "all at once" : "one after another"}`, app: a, path: `/?mode=listen&n=${n}&db=${db}&count=${count}&how=${how}` }); }
    ps.push({ name: "a Listener that computes 5 ms, yields, and computes again", app: as[i], path: `/?mode=grind&n=${ns[i]}&ms=7000` });
    await watch(ps, 0, { group: crowd ? "beside 20 busy apps, sharing on" : "alone", loopers: crowd, share: !!crowd }); }
  told();
}
if (want.includes("ping")) {
  for (let k = 0; k < RUNS; k++) for (const crowd of [0, 20]) {
    const kinds: [string, number, (n: number) => string][] = [["5 ms of work and a database call of 1 ms a message, one after another", 5, (n) => `/?mode=listen&n=${n}&db=1&count=1300&how=seq`], ["20 ms of work and a database call of 1 ms a message, one after another", 20, (n) => `/?mode=listen&n=${n}&db=1&count=330&how=seq`],
      ["5 ms of work and a database call of 5 ms a message, six at a time", 5, (n) => `/?mode=listen&n=${n}&db=5&count=1400&how=6`], ["a Listener that computes 5 ms, yields, and computes again", 5, (n) => `/?mode=grind&n=${n}&ms=12000`],
      ["a loop with its call in flight", 5, () => "/?mode=forever"], ["one call of 7 s of work", 7000, (n) => `/?mode=work&n=${n}`]];
    const as = await many("w", kinds.length), ns = await Promise.all(as.map((a, i) => rounds(a, kinds[i][1]))); for (const a of as) await standIn(a);
    await watch(kinds.map(([name, , path], i) => ({ name, app: as[i], path: path(ns[i]) })), 0, { group: crowd ? "beside 20 busy apps, sharing on" : "alone", loopers: crowd, share: !!crowd, ping: true, max: crowd ? 32_000 : 11_000 }); }
  told();
}
if (want.includes("calls")) {
  // one honest call of a fixed amount of work, alone and where the sharing rule stops its app for most of each period
  for (let k = 0; k < RUNS; k++) for (const crowd of [0, 8, 20]) { const sizes = [300, 600, 1000, 2000, 4000], as = await many("c", 5), ns: number[] = []; for (const [i, a] of as.entries()) ns.push(await rounds(a, sizes[i]));
    const ps = as.map((app, i) => ({ name: `one call of ${sizes[i]} ms of work`, app, path: `/?mode=work&n=${ns[i]}` }));
    await watch(ps, 0, { group: crowd ? `beside ${crowd} busy apps, sharing on` : "alone", loopers: crowd, share: !!crowd }); }
  told();
}
out("container's memory at its highest, MB", f0(memPeak()));
process.exit(0);
