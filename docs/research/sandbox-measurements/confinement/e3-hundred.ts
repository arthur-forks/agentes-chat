// A hundred app processes at once: memory, time to start under load, and what busy neighbours do to the others.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { start, stop, call, out, ms, med, pct, sleep, kb, pss, cpuMs, type App } from "./sbx";
const N = +(process.env.N ?? 100), PROFILE = process.env.PROFILE ?? "best";
const cg = () => { try { return +readFileSync("/sys/fs/cgroup/memory.current", "utf8") / 2 ** 20; } catch { return -1; } };
const stat = (a: number[]) => `min ${Math.min(...a).toFixed(1)} / median ${med(a).toFixed(1)} / p99 ${pct(a, 99).toFixed(1)} / max ${Math.max(...a).toFixed(1)}`;
const rd = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch { return "(no cgroup file here)"; } };
out("cpus the container may use / cores seen", `${rd("/sys/fs/cgroup/cpu.max")} / ${navigator.hardwareConcurrency}`);
const before = cg();
// 1. one after another
let apps: App[] = []; const ups: number[] = [];
for (let i = 0; i < N; i++) { const a = await start("a" + i, { profile: PROFILE }); if (a.up < 0) { out("did not start", a.err()); process.exit(1); } apps.push(a); ups.push(a.up); }
out(`${N} started one after another: start to first answer, ms`, stat(ups));
out("  the first ten / the last ten, median ms", `${med(ups.slice(0, 10)).toFixed(1)} / ${med(ups.slice(-10)).toFixed(1)}`);
await sleep(3000);
const rss = apps.map((a) => kb(a.pid) / 1024), ps = apps.map((a) => pss(a.pid) / 1024);
out("idle RSS each, MB", stat(rss)); out("idle PSS each, MB", stat(ps));
out("sum of RSS / sum of PSS / the container's memory grew by", `${rss.reduce((x, y) => x + y, 0).toFixed(0)} MB / ${ps.reduce((x, y) => x + y, 0).toFixed(0)} MB / ${(cg() - before).toFixed(0)} MB`);
{ const c0 = apps.map((a) => cpuMs(a.pid)); await sleep(10_000); const d = apps.map((a, i) => cpuMs(a.pid) - c0[i]); out(`CPU used by ${N} idle processes over 10 s`, `${d.reduce((x, y) => x + y, 0)} ms in total`); }
out("threads in one process", readFileSync(`/proc/${apps[0].pid}/status`, "utf8").match(/Threads:\s+(\d+)/)![1]);
// 2. neighbours
const quiet = apps.slice(40, 60);
async function probe(title: string, busy: App[], prep?: (b: App[]) => void | Promise<void>, during?: (b: App[], done: () => boolean) => Promise<void>) {
  let done = false; const spins = busy.map((b) => call(b, "/?mode=spin&ms=6000", 20_000)); await sleep(300); await prep?.(busy);
  const side = during?.(busy, () => done);
  const lat: number[] = []; const t0 = performance.now();
  while (performance.now() - t0 < 4500) { for (const q of quiet) { const t = performance.now(); const r = await call(q, "/?mode=hello&id=q", 5000); lat.push(r.startsWith("200") ? performance.now() - t : 5000); } await sleep(5); }
  done = true; await side; await Promise.all(spins);
  const thr = rd("/sys/fs/cgroup/cpu.stat").match(/nr_throttled (\d+)/)?.[1] ?? "unknown";
  out(title, `${lat.length} calls, ms: median ${med(lat).toFixed(2)} / p99 ${pct(lat, 99).toFixed(1)} / max ${Math.max(...lat).toFixed(1)} | throttled periods so far ${thr}`);
  for (const b of busy) spawnSync("renice", ["-n", "0", "-p", String(b.pid)]);
}
await probe("calls to 20 quiet apps, nobody busy", []);
for (const k of [1, 3, 4, 8, 20]) await probe(`calls to 20 quiet apps, ${k} neighbours looping`, apps.slice(0, k));
await probe("  8 looping, each made nice 19 by the supervisor", apps.slice(0, 8), (b) => { for (const x of b) for (const t of readFileSync(`/proc/${x.pid}/status`, "utf8") && require("node:fs").readdirSync(`/proc/${x.pid}/task`)) spawnSync("renice", ["-n", "19", "-p", t]); });
await probe("  8 looping, each stopped 80% of the time by the supervisor", apps.slice(0, 8), undefined, async (b, done) => { while (!done()) { for (const x of b) x.p.kill("SIGSTOP"); await sleep(80); for (const x of b) x.p.kill("SIGCONT"); await sleep(20); } for (const x of b) x.p.kill("SIGCONT"); });
await probe("  20 looping, each stopped 80% of the time by the supervisor", apps.slice(0, 20), undefined, async (b, done) => { while (!done()) { for (const x of b) x.p.kill("SIGSTOP"); await sleep(80); for (const x of b) x.p.kill("SIGCONT"); await sleep(20); } for (const x of b) x.p.kill("SIGCONT"); });
for (const a of apps) await stop(a); apps = [];
// 3. starting under load
for (const batch of [10, N]) { await sleep(500); const t0 = performance.now(); const up: number[] = []; let made: App[] = [];
  for (let i = 0; i < N; i += batch) made = made.concat(await Promise.all(Array.from({ length: Math.min(batch, N - i) }, (_, j) => start("b" + (i + j), { profile: PROFILE }))));
  for (const a of made) up.push(a.up); out(`${N} started ${batch} at a time: all up after / each, ms`, `${ms(performance.now() - t0)} / ${stat(up)}${made.some((a) => a.up < 0) ? " SOME FAILED: " + made.find((a) => a.up < 0)!.err() : ""}`);
  for (const a of made) await stop(a); }
// 4. starting one while others are busy
{ const bg: App[] = []; for (let i = 0; i < 8; i++) bg.push(await start("g" + i, { profile: PROFILE })); const spins = bg.map((b) => call(b, "/?mode=spin&ms=5000", 20_000)); await sleep(300); const up: number[] = [];
  for (let i = 0; i < 12; i++) { const a = await start("n" + i, { profile: PROFILE }); up.push(a.up); await stop(a); } out("one started while 8 neighbours loop: start to first answer, ms", stat(up)); await Promise.all(spins); for (const b of bg) await stop(b); }
process.exit(0);
