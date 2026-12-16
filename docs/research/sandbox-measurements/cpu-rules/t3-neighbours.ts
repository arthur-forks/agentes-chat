// Busy neighbours: what quiet apps see while others compute without end on 4 CPUs, with the rule off and on,
// and what the rule leaves each looper. The callers are a process of their own (caller.ts).
//   bun t3-neighbours.ts [main] [sweep] [honest] [workspaces] [nice]      (all of these when none is named)
//   bun t3-neighbours.ts margin | workspaces2 | waiting                    (only when named)
import { spawn, spawnSync } from "node:child_process";
import { start, call, out, sleep, now, rd, closeReader, f0, f1, f2, med, pct, sum, type App } from "./sbx";
import { Supervisor, PERIOD, type Options, type Proc } from "./sup";
const QUICK = !!process.env.QUICK, RUNS = QUICK ? 1 : 5, MS = QUICK ? 2000 : 4000, WARM = 1000, CPUS = 4, ALL = +(process.env.NEARLY_ALL ?? 0.75);
const want = process.argv.slice(2); const doing = (s: string) => !want.length || want.includes(s);
const cg = (f: string, k: string) => +(rd("/sys/fs/cgroup/" + f).match(new RegExp(k + "[ =](\\d+)"))?.[1] ?? NaN);

out("CPUs this container may use / cpu.max", `${rd("/sys/fs/cgroup/cpuset.cpus.effective")} / ${rd("/sys/fs/cgroup/cpu.max")}`);
const quiet: App[] = [], loopers: App[] = [], busy: App[] = [];
for (let i = 0; i < 20; i++) quiet.push(await start("q" + i));
for (let i = 0; i < 20; i++) loopers.push(await start("l" + i));
for (let i = 0; i < 3; i++) busy.push(await start("h" + i));
// how many rounds of the app's arithmetic make 1 ms of CPU here, once the engine has made the loop fast
let perMs = 0; { for (const a of busy) for (let i = 0; i < 12; i++) await call(a, "/?mode=work&n=20000000"); const xs: number[] = []; for (let i = 0; i < 7; i++) { const t = now(); await call(busy[0], "/?mode=work&n=100000000"); xs.push(1e8 / (now() - t)); } perMs = Math.round(med(xs)); out("rounds of the app's arithmetic in 1 ms", `${perMs} (seven tries: ${Math.round(Math.min(...xs))} to ${Math.round(Math.max(...xs))})`); }
const work = (ms: number) => `/?mode=work&n=${Math.round(perMs * ms)}`;

type Busy = { app: App; workMs: number; perSec: number; name: string; workspace?: string; steady?: boolean };
type Case = { loopers: number; rule?: Options["neighbours"]; busy?: Busy[]; quietWorkspace?: string };
type Row = { p50: number; p99: number; max: number; n: number; early99: number; shares: number[]; kept: number; throttled: number; throttledMs: number; pressure: number; used: number; engaged: number; late99: number; sigLate99: number; pass50: number; failed: number;
  busy: { name: string; p50: number; p99: number; max: number; answered: number; sent: number; share: number; stops: number; capped: number; periods: number }[] };

async function once(c: Case, seed: number): Promise<Row> {
  const sup = new Supervisor({ neighbours: c.rule }); const ls = loopers.slice(0, c.loopers).map((a) => sup.add(a, "a"));
  for (const a of quiet) sup.add(a, c.quietWorkspace ?? "q"); const bs = (c.busy ?? []).map((b) => sup.add(b.app, b.workspace ?? "h"));
  sup.start(); await sleep(300);
  const plan = { ms: MS, warm: WARM, seed, quiet: quiet.map((a) => a.dir), loops: [...ls.map((p) => ({ dir: p.app.dir, path: "/?mode=spin&ms=200" })), ...(c.busy ?? []).filter((b) => b.steady).map((b) => ({ dir: b.app.dir, path: work(b.workMs) }))],
    honest: (c.busy ?? []).filter((b) => !b.steady).map((b) => ({ name: b.name, dir: b.app.dir, path: work(b.workMs), perSec: b.perSec })) };
  const child = spawn("bun", ["/bench/caller.ts", JSON.stringify(plan)], { stdio: ["ignore", "pipe", "inherit"] });
  let text = "", t0 = 0; child.stdout.on("data", (d) => { t0 ||= now(); text += d; });
  const over = new Promise<void>((r) => child.on("exit", () => r()));
  while (!t0) await sleep(1);
  await sleep(WARM - (now() - t0));
  const snap = () => ({ t: now(), thr: cg("cpu.stat", "nr_throttled"), thrUs: cg("cpu.stat", "throttled_usec"), use: cg("cpu.stat", "usage_usec"), psi: cg("cpu.pressure", "some .*total"), ran: [...ls, ...bs].map((p) => p.samples[p.samples.length - 1]?.ran ?? 0), stops: bs.map((p) => p.stops), capped: bs.map((p) => p.cappedPeriods), periods: sup.periods });
  const a = snap(); await sleep(MS - 100); const b = snap(); const wall = b.t - a.t;
  await over; const engaged = sup.firstCap ? sup.firstCap - t0 : NaN; await sup.stop(); for (const p of sup.procs) closeReader(p.r);
  const r = JSON.parse(text.slice(text.indexOf("{")));
  const share = b.ran.map((x, i) => (x - a.ran[i]) / wall);
  return { p50: r.quiet.p50, p99: r.quiet.p99, max: r.quiet.max, n: r.quiet.n, early99: r.quietEarly.p99, shares: share.slice(0, ls.length), kept: sum(share.slice(0, ls.length)), throttled: b.thr - a.thr, throttledMs: (b.thrUs - a.thrUs) / 1000, pressure: (b.psi - a.psi) / 1000 / wall, used: (b.use - a.use) / 1000 / wall,
    engaged, late99: pct(sup.lateness, 99), sigLate99: sup.signalLate.length ? pct(sup.signalLate, 99) : NaN, pass50: med(sup.passMs), failed: r.quiet.failed + sum(r.loops.map((l: any) => l.failed)),
    busy: (c.busy ?? []).map((bz, i) => { const h = r.honest.find((x: any) => x.name === bz.name); const k = ls.length + i; return { name: bz.name, p50: h?.p50 ?? NaN, p99: h?.p99 ?? NaN, max: h?.max ?? NaN, answered: h?.n ?? r.loops[ls.length + (c.busy ?? []).filter((x) => x.steady).indexOf(bz)]?.done ?? NaN, sent: h?.sent ?? NaN, share: share[k], stops: b.stops[i] - a.stops[i], capped: b.capped[i] - a.capped[i], periods: b.periods - a.periods }; }) };
}
const range = (a: number[], f = f1) => `${f(med(a))} (${f(Math.min(...a))} to ${f(Math.max(...a))})`;
function report(title: string, rows: Row[]) {
  const sh = rows.flatMap((r) => r.shares);
  out(title, `quiet apps, ms: p50 ${range(rows.map((r) => r.p50), f2)}, p99 ${range(rows.map((r) => r.p99))}, worst ${f1(Math.max(...rows.map((r) => r.max)))}; p99 in the first second ${range(rows.map((r) => r.early99))}; calls a run ${f0(med(rows.map((r) => r.n)))}`
    + (sh.length ? ` | each looper keeps ${range(sh, f2)} of a thread, all together ${range(rows.map((r) => r.kept), f2)} CPUs` : "")
    + ` | container: ${range(rows.map((r) => r.used), f2)} CPUs used, throttled ${f0(sum(rows.map((r) => r.throttled)))} periods and ${f0(sum(rows.map((r) => r.throttledMs)))} ms in ${rows.length} runs, some task waited for a CPU ${range(rows.map((r) => 100 * r.pressure), f0)} % of the time`
    + (rows.some((r) => !isNaN(r.engaged)) ? ` | rule first stopped an app ${range(rows.map((r) => r.engaged).filter((x) => !isNaN(x)), f0)} ms after the loops began; its readings came late by p99 ${f1(Math.max(...rows.map((r) => r.late99)))} ms, its signals by p99 ${f1(Math.max(...rows.map((r) => r.sigLate99).filter((x) => !isNaN(x))))} ms` : "")
    + (sum(rows.map((r) => r.failed)) ? ` | FAILED CALLS ${sum(rows.map((r) => r.failed))}` : ""));
  for (const name of new Set(rows.flatMap((r) => r.busy.map((b) => b.name)))) { const bs = rows.map((r) => r.busy.find((b) => b.name === name)!);
    out(`    ${name}`, `ms: p50 ${range(bs.map((b) => b.p50))}, p99 ${range(bs.map((b) => b.p99))}, worst ${f0(Math.max(...bs.map((b) => b.max)))}; answered ${sum(bs.map((b) => b.answered))}${isNaN(bs[0].sent) ? "" : " of " + sum(bs.map((b) => b.sent))}; used ${range(bs.map((b) => b.share), f2)} of a thread; stopped ${sum(bs.map((b) => b.stops))} times, capped in ${sum(bs.map((b) => b.capped))} of ${sum(bs.map((b) => b.periods))} periods`); }
}
// Cases of one group run in turn, run by run, so that a busy minute of the machine falls on all of them.
async function group(cases: [string, Case][]) { const rows = cases.map(() => [] as Row[]); for (let k = 0; k < RUNS; k++) for (let i = 0; i < cases.length; i++) { rows[i].push(await once(cases[i][1], 100 + k)); await sleep(200); } cases.forEach(([t], i) => report(t, rows[i])); }
const rule = (nearlyAll: number, more: Partial<NonNullable<Options["neighbours"]>> = {}) => ({ nearlyAll, cpus: CPUS, ...more });

if (doing("main")) await group([0, 4, 8, 20].flatMap((k) => [[`${k} loopers, rule off`, { loopers: k }], [`${k} loopers, rule on, nearly all = 0.9`, { loopers: k, rule: rule(0.9) }], [`${k} loopers, rule on, nearly all = 0.75`, { loopers: k, rule: rule(0.75) }]] as [string, Case][]));
if (doing("sweep")) {
  await group([8, 20].flatMap((k) => [0.5, 0.6, 1].map((n) => [`${k} loopers, rule on, nearly all = ${n}`, { loopers: k, rule: rule(n) }] as [string, Case])));
  await group([[`20 loopers, rule on (${ALL}), every window opening at the period's start`, { loopers: 20, rule: rule(ALL, { together: true }) }], [`20 loopers, rule on (${ALL}), windows one after another (as above)`, { loopers: 20, rule: rule(ALL) }]]);
}
if (doing("honest")) {
  const b30: Busy = { app: busy[0], workMs: 10, perSec: 30, name: "busy app: 10 ms of work, 30 calls a second (0.3 of a thread)" };
  const b10: Busy = { app: busy[0], workMs: 5, perSec: 20, name: "busy app: 5 ms of work, 20 calls a second (0.1 of a thread)" };
  const b80: Busy = { app: busy[0], workMs: 10, perSec: 80, name: "busy app: 10 ms of work, 80 calls a second (0.8 of a thread)" };
  const full: Busy = { app: busy[0], workMs: 50, perSec: 0, steady: true, name: "busy app: 50 ms of work again and again (a whole thread)" };
  await group([["no loopers, rule off: the 0.1 app by itself", { loopers: 0, busy: [b10] }], ["no loopers, rule off: the 0.3 app by itself", { loopers: 0, busy: [b30] }], ["no loopers, rule off: the 0.8 app by itself", { loopers: 0, busy: [b80] }]]);
  await group([["8 loopers and a busy app well inside its share, rule off", { loopers: 8, busy: [b10] }], [`8 loopers and a busy app well inside its share, rule on (${ALL})`, { loopers: 8, rule: rule(ALL), busy: [b10] }],
    ["8 loopers and a busy app near its share, rule off", { loopers: 8, busy: [b30] }], [`8 loopers and a busy app near its share, rule on (${ALL})`, { loopers: 8, rule: rule(ALL), busy: [b30] }],
    [`  the same, its use read over 1 period, not 5`, { loopers: 8, rule: rule(ALL, { even: 1 }), busy: [b30] }], [`  the same, its use read over 20 periods`, { loopers: 8, rule: rule(ALL, { even: 20 }), busy: [b30] }],
    ["20 loopers and a busy app inside its share, rule off", { loopers: 20, busy: [b10] }], [`20 loopers and a busy app inside its share, rule on (${ALL})`, { loopers: 20, rule: rule(ALL), busy: [b10] }],
    [`1 looper and an app that wants a whole thread (2 of 4 CPUs asked for), rule on (${ALL})`, { loopers: 1, rule: rule(ALL), busy: [full] }],
    ["8 loopers and a busy app over its share, rule off", { loopers: 8, busy: [b80] }], [`8 loopers and a busy app over its share, rule on (${ALL})`, { loopers: 8, rule: rule(ALL), busy: [b80] }]]);
}
if (doing("workspaces")) {
  // workspace "a" has the 20 loopers; workspace "b" has the 20 quiet apps and two busy apps that each want 0.6 of a thread
  const two: Busy[] = [1, 2].map((i) => ({ app: busy[i], workMs: 20, perSec: 30, name: `the other workspace's busy app ${i}: 20 ms of work, 30 calls a second (0.6 of a thread)`, workspace: "b" }));
  await group([["two workspaces, no loopers, rule off: the other workspace by itself", { loopers: 0, busy: two, quietWorkspace: "b" }],
    ["two workspaces, 20 loopers in one, rule off", { loopers: 20, busy: two, quietWorkspace: "b" }],
    [`two workspaces, 20 loopers in one, rule on (${ALL}), every app counted alike`, { loopers: 20, rule: rule(ALL), busy: two, quietWorkspace: "b" }],
    [`two workspaces, 20 loopers in one, rule on (${ALL}), workspaces share first`, { loopers: 20, rule: rule(ALL, { byWorkspace: true }), busy: two, quietWorkspace: "b" }]]);
}
if (want.includes("margin")) {
  // how long a look, and how far over the level, before an app that is not a looper stops being stopped by mistake
  const b10: Busy = { app: busy[0], workMs: 5, perSec: 20, name: "busy app: 5 ms of work, 20 calls a second (0.1 of a thread)" };
  const b30: Busy = { app: busy[0], workMs: 10, perSec: 30, name: "busy app: 10 ms of work, 30 calls a second (0.3 of a thread)" };
  const cases: [string, Case][] = [];
  for (const [even, margin] of [[5, 1], [20, 1], [5, 1.5], [20, 1.5], [50, 1.5]]) cases.push([`20 loopers and the 0.1 app, rule on (${ALL}): use read over ${even} periods, stopped above ${margin} x the level`, { loopers: 20, rule: rule(ALL, { even, margin }), busy: [b10] }]);
  for (const [even, margin] of [[20, 1.5], [50, 1.5]]) cases.push([`8 loopers and the 0.3 app, rule on (${ALL}): use read over ${even} periods, stopped above ${margin} x the level`, { loopers: 8, rule: rule(ALL, { even, margin }), busy: [b30] }]);
  await group(cases);
}
if (want.includes("waiting")) {
  // what an app asks for read as CPU used plus time spent waiting for a CPU, so that a looper asks for a whole thread
  // however short the CPUs are
  const b10: Busy = { app: busy[0], workMs: 5, perSec: 20, name: "busy app: 5 ms of work, 20 calls a second (0.1 of a thread)" };
  const b30: Busy = { app: busy[0], workMs: 10, perSec: 30, name: "busy app: 10 ms of work, 30 calls a second (0.3 of a thread)" };
  const r = (even: number, margin: number) => rule(ALL, { even, margin, waiting: true });
  await group([[`20 loopers, rule on (${ALL}), waiting counted, read over 5 periods, stopped above 1 x the level`, { loopers: 20, rule: r(5, 1) }],
    [`20 loopers and the 0.1 app, rule on (${ALL}), waiting counted, read over 5 periods, stopped above 1.5 x the level`, { loopers: 20, rule: r(5, 1.5), busy: [b10] }],
    [`20 loopers and the 0.1 app, rule on (${ALL}), waiting counted, read over 20 periods, stopped above 1.5 x the level`, { loopers: 20, rule: r(20, 1.5), busy: [b10] }],
    [`8 loopers and the 0.1 app, rule on (${ALL}), waiting counted, read over 5 periods, stopped above 1.5 x the level`, { loopers: 8, rule: r(5, 1.5), busy: [b10] }],
    [`8 loopers and the 0.3 app, rule on (${ALL}), waiting counted, read over 5 periods, stopped above 1.5 x the level`, { loopers: 8, rule: r(5, 1.5), busy: [b30] }]]);
}
if (want.includes("workspaces2")) {
  // as "workspaces", the other workspace's two busy apps wanting 0.4 of a thread each, so that it is well inside its half
  const two = (ms: number, perSec: number): Busy[] => [1, 2].map((i) => ({ app: busy[i], workMs: ms, perSec, name: `the other workspace's busy app ${i}: ${ms} ms of work, ${perSec} calls a second (${(ms * perSec) / 1000} of a thread)`, workspace: "b" }));
  await group([["two workspaces, no loopers, rule off: the other workspace by itself", { loopers: 0, busy: two(20, 20), quietWorkspace: "b" }],
    ["two workspaces, 20 loopers in one, rule off", { loopers: 20, busy: two(20, 20), quietWorkspace: "b" }],
    [`two workspaces, 20 loopers in one, rule on (${ALL}), every app counted alike`, { loopers: 20, rule: rule(ALL), busy: two(20, 20), quietWorkspace: "b" }],
    [`two workspaces, 20 loopers in one, rule on (${ALL}), workspaces share first`, { loopers: 20, rule: rule(ALL, { byWorkspace: true }), busy: two(20, 20), quietWorkspace: "b" }],
    [`  the same, use read over 20 periods, stopped above 1.5 x the level`, { loopers: 20, rule: rule(ALL, { byWorkspace: true, even: 20, margin: 1.5 }), busy: two(20, 20), quietWorkspace: "b" }],
    [`  the same with the two apps wanting 0.6 each (the workspace at the edge of its half)`, { loopers: 20, rule: rule(ALL, { byWorkspace: true, even: 20, margin: 1.5 }), busy: two(20, 30), quietWorkspace: "b" }]]);
}
if (doing("nice")) {
  // not a stop: the loopers' priority lowered for good (there is no way back without a privilege)
  for (const a of loopers) spawnSync("renice", ["-n", "19", "-p", String(a.pid)]);
  await group([8, 20].map((k) => [`${k} loopers made nice 19, rule off`, { loopers: k }] as [string, Case]));
  for (const a of loopers) spawnSync("chrt", ["--idle", "-p", "0", String(a.pid)]);
  await group([8, 20].map((k) => [`${k} loopers in the idle class, rule off`, { loopers: k }] as [string, Case]));
}
process.exit(0);
