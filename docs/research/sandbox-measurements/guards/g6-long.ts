// Three apps under load for `minutes`, each twice at the same time: under the filter as decided and under the stricter one
// (--more). Every call checks its own answer. The stricter ones run under the launcher whose filter has the kernel log
// each refused system call, which the machine outside reads. One socket an app stays open the whole time. Every 30 s a
// process under the stricter filter is started, called and stopped.
import { spawnSync } from "node:child_process";
import { start, stop, call, args, raw, rss, now, sleep, pct, saidHeap, type App } from "./lib";
const END = now() + +(args.minutes ?? 1) * 60_000, OPS: Record<string, string[]> = { // [name, path] by name
  hello: ["hello?id=1"], read: ["read?kb=77&ms=5"], big: ["read?kb=1024&ms=5"], kit: ["kit"], socket: ["socket?n=20"], upload: ["upload?kb=300"], steps: ["steps?n=200000&times=3"], fill: ["fill?shape=typed&step=10&mb=20", "drop"], wait: ["wait?ms=100"],
};
const MORE: Record<string, Record<string, string[]>> = { bare: {}, google: { drive: ["drive?id=1"] }, wa: { client: ["clients?n=1&ms=400", "leave"] } };
// the control: the three ways round the decided filter, tried by a program under the logging launcher
const extra = spawnSync("/g/bin/cage-log", ["--best", "--more", "--rx", "/usr/lib", "--rx", "/lib64", "--rx", "/g/bin", "--seccomp", "strict", "--", "/g/bin/extra", "1", "1", "1"], { encoding: "utf8" }); console.log("CONTROL " + extra.stdout.trim().split("\n").join(" | ") + extra.stderr);
type Tally = Record<string, { n: number; bad: number; first: string; lat: number[] }>;
async function one(app: string, more: boolean) {
  const ops = Object.entries({ ...OPS, ...MORE[app] }), tally: Tally = {}, mem: number[] = []; let ends: string[] = [], a!: App, said = "", restarting: Promise<void> | null = null;
  const up = async () => { a = await start(`${app}-${more ? "more" : "decided"}-${ends.length}`, { code: `/g/bundles/${app}.js`, more, log: more, standin: "outside" }); }; await up();
  const note = (op: string, r: string, ms: number) => { const t = (tally[op] ??= { n: 0, bad: 0, first: "", lat: [] }); t.n++; if (r.startsWith("200")) t.lat.push(ms); else { t.bad++; t.first ||= r.slice(0, 200); } };
  const again = () => (restarting ??= (async () => { await a.gone; said += a.err().slice(-300); await stop(a); await up(); restarting = null; })());
  const watch = setInterval(() => { if (!a.dead() && rss(a.pid) > 384) { ends.push("watch"); a.p.kill("SIGKILL"); } }, 50), trail = setInterval(() => mem.push(rss(a.pid)), 10_000);
  const stay = (async () => { while (now() < END - 5000) { const n = Math.floor((END - now()) / 1000) - 3, r = await call(a, `socket?n=${n}&gap=990`, { t: 3e6 }); note("stay", r, n); if (!r.startsWith("200")) await sleep(1000); } })();
  await Promise.all(Array.from({ length: 4 }, async (_, w) => { for (let i = w * 3; now() < END; i++) { const [op, paths] = ops[i % ops.length]; if (restarting) await restarting; for (const p of paths) { const t = now(); const r = await call(a, p, { t: 30_000 }); note(op, r, now() - t); if (a.dead()) { if (!ends.length || a.dead() !== "SIGKILL") ends.push(saidHeap(a) ? "V8" : "" + a.dead()); await again(); break; } } await sleep(20); } }));
  await stay; clearInterval(watch); clearInterval(trail);
  raw({ what: "long", app, filter: more ? "more" : "decided", minutes: +(args.minutes ?? 1), ends, calls: Object.values(tally).reduce((x, t) => x + t.n, 0), bad: Object.values(tally).reduce((x, t) => x + t.bad, 0), ops: Object.fromEntries(Object.entries(tally).map(([k, t]) => [k, [t.n, t.bad, pct(t.lat, 50), pct(t.lat, 99), t.first]])), rss: [0.02, 0.25, 0.5, 0.75, 0.99].map((f) => mem[Math.floor(f * mem.length)]), rssMost: Math.max(...mem), said: (said + a.err()).slice(-500) }); await stop(a);
}
const starts = (async () => { const ms: number[] = []; let bad = 0, i = 0; while (now() < END - 5000) { try { const a = await start("cold" + i, { code: `/g/bundles/${["bare", "wa", "google"][i++ % 3]}.js`, log: true }); ms.push(a.up); if (!(await call(a, "kit")).startsWith("200")) bad++; await stop(a); } catch (e) { bad++; console.log("a start failed: " + e); } await sleep(30_000); } raw({ what: "long-starts", n: ms.length, bad, p50: pct(ms, 50), most: Math.max(...ms) }); })();
await Promise.all([starts, ...["bare", "wa", "google"].flatMap((x) => [one(x, false), one(x, true)])]); console.log("DONE"); process.exit(0);
