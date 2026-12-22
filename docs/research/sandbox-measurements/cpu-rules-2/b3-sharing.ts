// Busy neighbours: honest apps at a third, a half, 73% and 90% of their fair share beside looping ones, under the rule as
// decided and three changed ones; which form "nearly all" takes on more CPUs and more apps; workspaces of unequal size.
//   bun b3-sharing.ts line <loopers...> | form <loopers...> | least <loopers...> | workspaces
import { start, stop, out, raw, sleep, now, epoch, range, sum, med, pct, f0, f1, f2, f3, rounds, load, beside, calm, outside, memPeak, CPUS, type App } from "./sbx";
import { Supervisor, type How, type Proc, type Sharing } from "./sup";
const RUNS = +(process.env.RUNS || 5), WARM = 1000, [what, ...rest] = process.argv.slice(2), loopers = rest.map(Number);
const many = async (n: string, k: number) => { const a: App[] = []; for (let i = 0; i < k; i += 10) a.push(...(await Promise.all(Array.from({ length: Math.min(10, k - i) }, (_, j) => start(n + (i + j)))))); return a; };
const SPIN = "/?mode=spin&ms=200";
type Busy = { app: App; name: string; share: number; jobMs: number; ws?: string; of?: number };   // share: of a thread, on average; of: of the fair share, where it is one level for all
type Case = { title: string; loops: { app: App; ws?: string }[]; busy?: Busy[]; sharing?: Sharing; quietWs?: string };
type Seen = { name: string; share: number; asked: number; capped: number; cappedAtStart: number; periods: number; p50: number; p99: number; failed: number };
type Row = { p50: number; p99: number; max: number; early99: number; loops: number[]; kept: number; level: number; engaged: number; late99: number; sig99: number; signals: number; sup: number; failed: number; busy: Seen[]; own: number; others: number; throttled: number; of: number; avg: number };
let quiet: App[] = [];
// Rounds of arithmetic in a call of each busy app, one number for each rule: the CPU a call takes depends on how full the
// machine is. After every run it is moved so that the app asks for the part of the fair share it is meant to.
const size = new Map<string, number>(), key = (b: Busy, c: Case) => [b.app.name, b.jobMs, b.share, c.title].join();

async function once(c: Case, seed: number, MS = 6000): Promise<Row> {
  for (const b of c.busy ?? []) if (!size.has(key(b, c))) size.set(key(b, c), await rounds(b.app, b.jobMs));
  const sup = new Supervisor({ sharing: c.sharing }); const ls = c.loops.map((l) => sup.add(l.app, l.ws ?? "a")), bs = (c.busy ?? []).map((b) => sup.add(b.app, b.ws ?? "a")); for (const a of quiet) sup.add(a, c.quietWs ?? "q");
  sup.start(); await sleep(600);
  const { id, t0: e } = await outside("/run", { ms: MS, warm: WARM, seed, quiet: quiet.map((a) => a.dir), loops: c.loops.map((l) => ({ dir: l.app.dir, path: SPIN })), honest: (c.busy ?? []).map((b) => ({ name: b.name, dir: b.app.dir, path: `/?mode=work&n=${Math.round(size.get(key(b, c))!)}`, perSec: (b.share * 1000) / b.jobMs })) });
  const t0 = now() - (epoch() - e), snap = () => ({ l: load(), c: process.cpuUsage(), ran: new Map(sup.procs.map((p) => [p, p.r[p.r.length - 1]])), capped: bs.map((p) => p.capped), periods: sup.periods, late: sup.late.length, sig: sup.signalLate.length, signals: sup.signals, levels: sup.levels.length });
  const z = snap(); await sleep(WARM - (now() - t0)); const a = snap(); await sleep(MS - 100); const b = snap();
  const r = await outside("/result", { id }); await sleep(120); const last = bs.map((p) => p.r[p.r.length - 1].ran); await sup.stop();
  const share = (p: Proc) => (b.ran.get(p)!.ran - a.ran.get(p)!.ran) / (b.ran.get(p)!.t - a.ran.get(p)!.t), loops = ls.map(share), wall = b.l.t - a.l.t;
  const lv = sup.levels.slice(a.levels, b.levels).filter((x) => x !== Infinity);
  // what each busy app asked for: its calls a second by the CPU one of them took, read once all of them were answered
  const lvl = lv.length ? med(lv) / 100 : NaN, perSec = (x: Busy) => (x.share * 1000) / x.jobMs, asked: number[] = [];
  (c.busy ?? []).forEach((x, i) => { const n = r.honest[i].all, each = (last[i] - z.ran.get(bs[i])!.ran) / n; asked.push((each * perSec(x)) / 1000);
    const goal = x.of && lvl ? (x.of * lvl * 1000) / perSec(x) : x.jobMs; size.set(key(x, c), size.get(key(x, c))! * Math.min(3, Math.max(1 / 3, goal / each))); });
  return { p50: r.quiet.p50, p99: r.quiet.p99, max: r.quiet.max, early99: r.quietEarly.p99, loops, kept: sum(loops), level: lv.length ? med(lv) / 100 : NaN, engaged: sup.firstCap ? sup.firstCap - t0 : NaN, late99: pct(sup.late.slice(a.late, b.late), 99), sig99: pct(sup.signalLate.slice(a.sig, b.sig), 99), signals: ((b.signals - a.signals) * 1000) / wall, sup: (b.c.user + b.c.system - a.c.user - a.c.system) / 1000 / wall, failed: r.quiet.failed + sum(r.loops.map((l: any) => l.failed)) + sum(r.honest.map((h: any) => h.failed)),
    busy: (c.busy ?? []).map((x, i) => ({ name: x.name, share: share(bs[i]), asked: asked[i], capped: b.capped[i] - a.capped[i], cappedAtStart: a.capped[i] - z.capped[i], periods: b.periods - a.periods, p50: r.honest[i].p50, p99: r.honest[i].p99, failed: r.honest[i].failed })), ...beside(a.l, b.l) };
}
const byWs = (c: Case, r: Row) => { const o: Record<string, number> = {}; c.loops.forEach((l, i) => { if (l.ws) o[l.ws] = (o[l.ws] ?? 0) + r.loops[i]; }); return Object.keys(o).length ? o : undefined; };
function report(c: Case, rows: Row[]) { const title = c.title;
  const R = (f: (r: Row) => number, g = f1) => range(rows.map(f).filter((x) => !Number.isNaN(x)), g);
  out(title, `quiet p50 ${R((r) => r.p50, f2)} p99 ${R((r) => r.p99)} ms, worst ${f0(Math.max(...rows.map((r) => r.max)))}; p99 in the first second ${R((r) => r.early99)} | fair share ${R((r) => r.level, f3)} of a thread; each looper kept ${range(rows.flatMap((r) => r.loops), f2)}, together ${R((r) => r.kept, f2)} CPUs | container used ${R((r) => r.own, f2)}, throttled ${sum(rows.map((r) => r.throttled))} of ${sum(rows.map((r) => r.of))} periods | first stop after ${R((r) => r.engaged, f0)} ms; readings late by p99 ${R((r) => r.late99)}, signals by ${R((r) => r.sig99)} ms, ${R((r) => r.signals, f0)} signals a second, supervisor ${R((r) => r.sup, f2)} CPUs | others used ${R((r) => r.others, f1)} CPUs, load ${R((r) => r.avg, f0)}${sum(rows.map((r) => r.failed)) ? " | FAILED CALLS " + sum(rows.map((r) => r.failed)) : ""}`);
  if (new Set(c.loops.map((l) => l.ws)).size > 1) out("    looping apps by workspace", Object.keys(byWs(c, rows[0])!).map((w) => `${w}: ${c.loops.filter((l) => l.ws === w).length} apps kept ${range(rows.map((r) => byWs(c, r)![w]), f2)} CPUs together`).join("; "));
  rows[0].busy.forEach((x, i) => { const b = rows.map((r) => r.busy[i]); out("    " + x.name, `stopped in ${sum(b.map((y) => y.capped))} of ${sum(b.map((y) => y.periods))} periods (by run ${b.map((y) => y.capped).join(" ")}), and in ${sum(b.map((y) => y.cappedAtStart))} of the first second's; asked for ${range(b.map((y) => y.asked), f3)} of a thread${rows[0].level ? ` (${range(rows.map((r, k) => (100 * b[k].asked) / r.level), f0)} % of the fair share)` : ""}, used ${range(b.map((y) => y.share), f3)}; its calls p50 ${range(b.map((y) => y.p50), f1)} p99 ${range(b.map((y) => y.p99), f0)} ms`); });
}
// The cases take turns run by run, so that a busy minute of the machine falls on all of them.
async function group(cases: Case[]) { if (cases[0].busy) for (const k of [1, 2, 3]) for (const c of cases) await once(c, k, 3000);   // thrown away: they set the size of the calls
  const rows = cases.map(() => [] as Row[]); for (let k = 0; k < RUNS; k++) for (let i = 0; i < cases.length; i++) { await calm(); const r = await once(cases[i], 100 + k); rows[i].push(r); raw({ case: cases[i].title, run: k, ...r, loops: undefined, loopMin: Math.min(...r.loops), loopMax: Math.max(...r.loops), byWorkspace: byWs(cases[i], r) }); await sleep(150); } cases.forEach((c, i) => report(c, rows[i])); }

out("CPUs (quota)", String(CPUS)); quiet = await many("q", 20);
const hs = await many("h", 6);
const HOWS = (process.env.HOWS?.split(",") ?? ["off", "decided", "margin", "waiting", "second"]) as ("off" | How)[];
if (what === "line") for (const n of loopers) {
  const ls = (await many("l", n)).map((app) => ({ app })), parts = [1 / 3, 1 / 2, 0.73, 0.9];
  const L = (0.75 * CPUS) / (n + sum(parts)), job = L < 0.2 ? 5 : 10;   // the fair share once the four honest apps have taken what they use
  const busy = parts.map((f, i): Busy => ({ app: hs[i], name: `honest app at ${f0(100 * f)}% of its share, ${job} ms a call`, share: f * L, jobMs: job, of: f }));
  await group(HOWS.map((how) => ({ title: `${CPUS} CPUs, ${n} loopers, ${how === "off" ? "no sharing" : `rule "${how}"`}`, loops: ls, busy, sharing: how === "off" ? undefined : { line: 0.75, cpus: CPUS, how } })));
  for (const l of ls) await stop(l.app);
}
if (what === "form") for (const n of loopers) {
  const ls = (await many("l", n)).map((app) => ({ app })), how = (process.env.HOW ?? "decided") as How;
  await group([undefined, ...(CPUS >= 8 ? [0.75, 0.875, 0.9375] : [0.75, 0.875])].map((line) => ({ title: `${CPUS} CPUs, ${n} loopers, ${line ? `rule "${how}" from ${line} (${f2(CPUS * (1 - line))} CPUs left free)` : "no sharing"}`, loops: ls, sharing: line ? { line, cpus: CPUS, how } : undefined })));
  for (const l of ls) await stop(l.app);
}
if (what === "least") for (const n of loopers) {   // a changed rule: no window shorter than 15 ms
  const ls = (await many("l", n)).map((app) => ({ app }));
  await group([undefined, 0, 15].map((least) => ({ title: `${CPUS} CPUs, ${n} loopers, ${least === undefined ? "no sharing" : least ? `rule "decided", no window under ${least} ms` : 'rule "decided"'}`, loops: ls, sharing: least === undefined ? undefined : { line: 0.75, cpus: CPUS, how: "decided", least } })));
  for (const l of ls) await stop(l.app);
}
if (what === "workspaces") {
  // "big" has 20 looping apps and an honest one, "mid" four looping apps, "small" the quiet apps and two honest busy ones.
  // What small's apps use together, the 0.08 of a CPU of the quiet ones included, is a part of that workspace's fair share.
  const ls = (await many("l", 24)).map((app, i) => ({ app, ws: i < 20 ? "big" : "mid" })), cases: Case[] = [];
  for (const f of [0.5, 0.75]) { const T = (0.75 * CPUS) / (2 + f), one = (f * T - 0.08) / 2, inBig = T / 20.5 / 2;
    const busy: Busy[] = [...[0, 1].map((i): Busy => ({ app: hs[i], name: `small's busy app ${i + 1}, 10 ms a call`, share: one, jobMs: 10, ws: "small" })), { app: hs[2], name: "big's honest app at a half of its share, 3 ms a call", share: inBig, jobMs: 3, ws: "big" }];
    const s = (how: How, byWorkspace: boolean): Sharing => ({ line: 0.75, cpus: CPUS, how, byWorkspace }), t = `${CPUS} CPUs, small at ${f0(f * 100)}% of its workspace's share, `;
    if (f === 0.5) cases.push({ title: t + "no sharing", loops: ls, busy, quietWs: "small" }, { title: t + 'rule "decided", every app alike', loops: ls, busy, quietWs: "small", sharing: s("decided", false) });
    cases.push({ title: t + 'rule "decided", workspaces first', loops: ls, busy, quietWs: "small", sharing: s("decided", true) }, { title: t + 'rule "second", workspaces first', loops: ls, busy, quietWs: "small", sharing: s("second", true) }); }
  await group(cases);
  // the same rule with a weight given to each workspace, which no ADR has: 8 looping apps in each
  const eq = ls.map((l, i) => ({ app: l.app, ws: ["one", "two", "three"][i % 3] }));
  await group([{ title: `${CPUS} CPUs, three workspaces of 8 looping apps weighing 1, 2 and 3`, loops: eq, sharing: { line: 0.75, cpus: CPUS, how: "decided", byWorkspace: true, weights: { one: 1, two: 2, three: 3 } } }]);
}
process.on("exit", () => out("container's memory at its highest, MB", f0(memPeak())));
process.exit(0);
