// The ceiling. One case a container: fill it with apps up to the ceiling, then let a running one grow, and see who acts
// first, the supervisor or the kernel.
//   back=300|500  by=own|held|pss  act=start|grow   the rule (sup.ts)
//   mix=idle      idle apps of three workspaces      mix=busy   the same, and a few apps answering calls all the time
//   mix=full      every app holds 60 MB and a call in flight, so nothing is idle
//   grow=typed    16 MB at a time without end   grow=objects  the heap without end   grow=file  250 MB, kept for 1.5 s: honest
//   grow=two      two of `typed` at the same moment   grow=cache  no app grows: a file of 700 MB on the disk is read
import { Guard, type Proc } from "./sup";
import { args, raw, count, LIMIT, now, sleep, pct, kernelKills, pss, inGvisor, sum, MB, rd } from "./lib";
const o = { back: +args.back, by: args.by as "own", act: args.act as "start", mix: args.mix, grow: args.grow }, tag = { what: "ceiling", limit: LIMIT, gvisor: inGvisor, round: +args.round, ...o };
const before = count.own(), g = new Guard(o), WS = ["one", "two", "three"];
let calls = 0, failed = 0; const lat: number[] = [], late: number[] = []; let on = true, growing = false;
const busy: Proc[] = [];
if (o.mix === "busy") for (let i = 0; i < (LIMIT > 1500 ? 6 : 3); i++) { const p = await g.start("busy" + i, WS[i % 3]); if (p === "rate_limited") break; busy.push(p); await g.call(p, "fill?shape=rows&mb=4"); }
const load = busy.map(async (p) => { while (on) { const t = now(); const r = await g.call(p, "read?kb=77&ms=40"); if (!on) break; calls++; if (r.startsWith("200")) (growing ? late : lat).push(now() - t); else { failed++; if (p.app.dead()) break; } } });
let k = 0;
if (o.mix === "full") {
  while (k < 100) { const p = await g.start("full" + k, WS[k % 3]); if (p === "rate_limited") break; k++; void g.call(p, "fill?shape=typed&step=15&mb=60&stay=50000"); await sleep(120); if (g.size() + 60 + NEWS() > g.ceiling) break; }
} else while (k < 400 && g.size() + 8 * 15 < g.ceiling) { const got = await Promise.all(Array.from({ length: 4 }, () => g.start("idle" + k, WS[k++ % 3]))); if (got.includes("rate_limited") || g.stopped.length) break; }
function NEWS() { return 15; }
await sleep(400);
while (o.mix !== "full" && g.size() + 15 < g.ceiling && k < 420) { if ((await g.start("idle" + k, WS[k++ % 3])) === "rate_limited" || g.stopped.length) break; }
await sleep(700);
const s0 = { apps: g.live().length, own: count.own(), held: count.held(), pss: sum(g.live().map((p) => pss(p.app.pid))), stopped: g.stopped.length, kills: kernelKills() };
console.log("FULL " + JSON.stringify(s0));
const grower = async (path: string) => { const p = await g.start("grower" + Math.random().toString(36).slice(2, 6), "one"); if (p === "rate_limited") return { r: "rate_limited", p: null }; const r = await g.call(p, path, { t: 25_000 }); return { r, p }; };
const dead0 = new Set(g.procs.filter((p) => p.app.dead())), st0 = g.stopped.length; let top = 0; const see = setInterval(() => { top = Math.max(top, count.own()); }, 4);
growing = true; const t0 = now();
const end = o.grow === "file" ? [await grower("fill?shape=typed&step=10&mb=250&stay=1500")] : o.grow === "two" ? await Promise.all([grower("fill?shape=typed"), grower("fill?shape=typed")])
  : o.grow === "cache" ? [await (async () => { Bun.spawnSync(["dd", "if=/disk/big", "iflag=nocache", "count=0"]); const c = Bun.spawn(["cat", "/disk/big"], { stdout: Bun.file("/dev/null") }); await c.exited; await sleep(1500); return { r: "200 read, exit " + c.exitCode, p: null }; })()] : [await grower(`fill?shape=${o.grow}`)];
const ms = now() - t0; await sleep(300); clearInterval(see);
const who = (p: Proc | null, r: string) => (!p ? r : r.startsWith("200") ? "answered" : p.ended === "cap" ? "watch" : p.ended === "stopped" ? "stopped" : /heap out of memory/i.test(p.app.err()) ? "V8" : p.app.dead() === "SIGKILL" ? "kernel" : "" + (p.app.dead() ?? r));
const growers = new Set(end.map((e) => e.p)), others = g.procs.filter((p) => p.app.dead() && !p.ended && !dead0.has(p) && !growers.has(p)).length;
const after = await g.start("after", "two"); const res = after === "rate_limited" ? after : (await g.call(after, "hello?id=9")).slice(0, 6);
on = false; await Promise.race([Promise.all(load), sleep(3000)]);
raw({ ...tag, before, ceiling: g.ceiling, ...s0, end: end.map((e) => who(e.p, e.r)), at: end.map((e) => e.p?.at || e.p?.peak || 0), kernel: kernelKills() - s0.kills, others, stops: g.stopped.length - st0, busyStopped: busy.filter((p) => p.ended === "stopped").length, busyDead: busy.filter((p) => p.app.dead()).length, top, room: LIMIT - top, ms, after: res, calls, failed, p50: pct(lat, 50), p99: pct(lat, 99), growP50: pct(late, 50), growP99: pct(late, 99), lateMax: Math.max(...g.late), tickP50: pct(g.tickMs, 50), tickMax: Math.max(...g.tickMs) });
console.log("DONE"); process.exit(0);
