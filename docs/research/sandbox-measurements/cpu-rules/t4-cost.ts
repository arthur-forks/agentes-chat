// What the supervisor pays to read every process's CPU and memory, by how many processes there are.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { start, stop, call, out, sleep, now, rd, reader, closeReader, cpuMs, sched, rssMb, f0, f1, f2, med, pct, type App, type Reader } from "./sbx";
import { Supervisor, PACE } from "./sup";
const QUICK = !!process.env.QUICK, COUNTS = QUICK ? [20, 40] : [20, 100, 300], BUDGET_MB = 4300;
const cgMb = () => +rd("/sys/fs/cgroup/memory.current") / 2 ** 20;
const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
// `passes` readings of every process, one after another: wall time of each, and the CPU the supervisor's process used
function timeIt(passes: number, one: () => void) { const w: number[] = []; const c0 = cpuNow(); for (let i = 0; i < passes; i++) { const t = now(); one(); w.push(now() - t); } return { wall: med(w), p99: pct(w, 99), cpu: (cpuNow() - c0) / passes }; }
const show = (x: { wall: number; p99: number; cpu: number }) => `a pass takes ${f2(x.wall)} ms (p99 ${f2(x.p99)}) and ${f2(x.cpu)} ms of CPU; at a pace of 10 / 50 / 100 ms that is ${f1((100 * x.cpu) / 10)} / ${f1((100 * x.cpu) / 50)} / ${f1((100 * x.cpu) / 100)} % of one CPU`;

out("CPUs / memory limit / open files allowed", `${rd("/sys/fs/cgroup/cpuset.cpus.effective")} / ${f0(+rd("/sys/fs/cgroup/memory.max") / 2 ** 20)} MB / ${rd("/proc/self/limits").match(/Max open files\s+(\d+)/)?.[1]}`);
const empty = cgMb(); const apps: App[] = []; let readers: Reader[] = [];
for (const n of COUNTS) {
  if (apps.length) { const each = (cgMb() - empty) / apps.length; const need = empty + each * n; out(`before starting ${n}: each process has cost`, `${f1(each)} MB of the container's memory, so ${n} would take ${f0(need)} MB (the budget here is ${BUDGET_MB} MB)`); if (need > BUDGET_MB) { out(`  ${n} processes`, "not started: over the budget"); break; } }
  while (apps.length < n) { const a = await start("p" + apps.length); if (a.up < 0) { out("did not start", a.err()); process.exit(1); } apps.push(a); readers.push(reader(a.pid)); }
  await sleep(2000);
  out(`${n} idle app processes`, `the container holds ${f0(cgMb())} MB, ${f1((cgMb() - empty) / n)} MB a process`);
  const P = n >= 300 ? 300 : 600;
  out(`  CPU, the main thread's two clocks and memory (3 files kept open)`, show(timeIt(P, () => { for (const r of readers) { cpuMs(r); sched(r); rssMb(r); } })));
  out(`  CPU and memory (2 files kept open)`, show(timeIt(P, () => { for (const r of readers) { cpuMs(r); rssMb(r); } })));
  out(`  memory alone (1 file kept open)`, show(timeIt(P, () => { for (const r of readers) rssMb(r); })));
  out(`  the same 3 files, opened and closed at every reading`, show(timeIt(P, () => { for (const r of readers) { readFileSync(`/proc/${r.pid}/stat`); readFileSync(`/proc/${r.pid}/schedstat`); readFileSync(`/proc/${r.pid}/statm`); } })));
  // the whole supervisor for 6 s: its clock, the readings, both rules looked at, nothing to stop
  for (const busy of [0, 20]) {
    const sup = new Supervisor({ hold: { limit: 1000, close: 0.9, of: "runnable", kill: false }, neighbours: { nearlyAll: 0.75, cpus: 4 } }); const ps = apps.map((a) => sup.add(a));
    const spins = apps.slice(0, busy).map((a) => call(a, "/?mode=spin&ms=6500")); sup.start(); await sleep(400);
    const c0 = cpuNow(), t0 = now(), k0 = sup.passMs.length; await sleep(6000); const cpu = cpuNow() - c0, wall = now() - t0, passes = sup.passMs.slice(k0), late = sup.lateness.slice(k0);
    await Promise.all(spins); await sup.stop(); for (const p of ps) sup.remove(p);
    out(`  the supervisor running at its pace of ${PACE} ms, ${busy ? busy + " of the processes looping" : "all idle"}`, `${f1((100 * cpu) / wall)} % of one CPU; a pass takes ${f2(med(passes))} ms (p99 ${f2(pct(passes, 99))}, worst ${f1(Math.max(...passes))}); readings came late by a median ${f2(med(late))} ms, p99 ${f1(pct(late, 99))}, worst ${f1(Math.max(...late))}`);
  }
}
{ const t = (f: string) => { const x = timeIt(5000, () => readFileSync(f)); return `${f1(x.wall * 1000)} µs`; };
  out("one reading of the container's own files", `cpu.stat ${t("/sys/fs/cgroup/cpu.stat")}, cpu.pressure ${t("/sys/fs/cgroup/cpu.pressure")}, memory.current ${t("/sys/fs/cgroup/memory.current")}`);
  const r = readers[0]; const per = (f: () => void) => f1(timeIt(20000, f).wall * 1000) + " µs";
  out("one reading of one process", `stat ${per(() => cpuMs(r))}, schedstat ${per(() => sched(r))}, statm ${per(() => rssMb(r))}, status (opened each time) ${per(() => readFileSync(`/proc/${r.pid}/status`))}, smaps_rollup (opened each time) ${f1(timeIt(2000, () => readFileSync(`/proc/${r.pid}/smaps_rollup`)).wall * 1000)} µs`); }
for (const r of readers) closeReader(r); for (const a of apps) await stop(a);

// Stand-ins, to see what the reading alone costs past what memory allows: processes of one thread that only sleep.
for (const n of QUICK ? [100] : [300, 1000, 3000]) {
  const kids = Array.from({ length: n }, () => spawn("sleep", ["600"], { stdio: "ignore" })); await sleep(1500);
  const rs = kids.map((k) => reader(k.pid!));
  out(`${n} stand-ins (sleep, one thread each): CPU, clocks and memory`, show(timeIt(200, () => { for (const r of rs) { cpuMs(r); sched(r); rssMb(r); } })));
  for (const r of rs) closeReader(r); for (const k of kids) k.kill("SIGKILL"); await sleep(300);
}
process.exit(0);
