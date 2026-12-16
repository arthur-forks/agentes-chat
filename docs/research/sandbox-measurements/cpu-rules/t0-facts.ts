// What the supervisor has to work with inside the App sandbox's container: which thread runs an app's code, what
// the kernel's two clocks of a thread say when CPUs are short or the process is stopped, how fast a stop lands,
// and which ways of slowing a process the container allows.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { start, stop, call, out, sleep, now, rd, reader, cpuMs, sched, state, f1, f2, med, spread, type App } from "./sbx";
const tryIt = (f: () => unknown) => { try { f(); return "allowed"; } catch (e) { return "refused: " + ((e as NodeJS.ErrnoException).code ?? (e as Error).message); } };
const sh = (c: string) => { const r = spawnSync("sh", ["-c", c], { encoding: "utf8" }); return (r.stdout + r.stderr).trim().replace(/\n/g, " | ").slice(0, 200) || `exit ${r.status}`; };

out("kernel / CPUs this process may run on / cpu.max", `${sh("uname -r")} / ${sh("nproc")} (${rd("/sys/fs/cgroup/cpuset.cpus.effective")}) / ${rd("/sys/fs/cgroup/cpu.max")}`);
out("user and capabilities", `${sh("id -u")} / ${sh("grep CapEff /proc/self/status")}`);

// 1. which thread runs the app's code
{ const a = await start("j"); const tids = readdirSync(`/proc/${a.pid}/task`);
  const read = () => tids.map((t) => +readFileSync(`/proc/${a.pid}/task/${t}/schedstat`, "utf8").split(" ")[0] / 1e6);
  const b = read(); await call(a, "/?mode=spin&ms=1000"); const c = read();
  out("threads of one app process, CPU ms each during a 1,000 ms loop", tids.map((t, i) => `${t === String(a.pid) ? "main" : readFileSync(`/proc/${a.pid}/task/${t}/comm`, "utf8").trim()} ${f1(c[i] - b[i])}`).join(", "));
  await stop(a); }

// 2. the two clocks of the main thread: on a CPU, and waiting for one
async function clocks(title: string, n: number, during?: (apps: App[]) => Promise<void>) {
  const apps: App[] = []; for (let i = 0; i < n; i++) apps.push(await start("c" + i));
  const rs = apps.map((a) => reader(a.pid)); const spins = apps.map((a) => call(a, "/?mode=spin&ms=3000")); await sleep(300);
  const t0 = now(), s0 = rs.map(sched), c0 = rs.map(cpuMs); if (during) await during(apps); else await sleep(2000);
  const wall = now() - t0, s1 = rs.map(sched), c1 = rs.map(cpuMs);
  const ran = s1.map((s, i) => (s[0] - s0[i][0]) / wall), waited = s1.map((s, i) => (s[1] - s0[i][1]) / wall), cpu = c1.map((c, i) => (c - c0[i]) / wall);
  out(title, `on a CPU ${f2(Math.min(...ran))} to ${f2(Math.max(...ran))} of the time, waiting for one ${f2(Math.min(...waited))} to ${f2(Math.max(...waited))}, sum ${f2(Math.min(...ran.map((r, i) => r + waited[i])))} to ${f2(Math.max(...ran.map((r, i) => r + waited[i])))}; whole-process CPU ${f2(Math.min(...cpu))} to ${f2(Math.max(...cpu))}`);
  await Promise.all(spins); for (const a of apps) await stop(a);
}
await clocks("1 process looping", 1);
await clocks("4 looping at once", 4);
await clocks("8 looping at once", 8);
await clocks("20 looping at once", 20);
await clocks("1 looping, stopped by SIGSTOP for 1 s of 2", 1, async ([a]) => { await sleep(500); a.p.kill("SIGSTOP"); await sleep(1000); a.p.kill("SIGCONT"); await sleep(500); });
out("cpu.stat of the container after these", rd("/sys/fs/cgroup/cpu.stat").replace(/\n/g, " "));

// 3. how fast a stop lands on a process that is computing, and how much it still runs after the signal
{ const a = await start("s"); const r = reader(a.pid); const spin = call(a, "/?mode=spin&ms=8000"); await sleep(200); const land: number[] = [], extra: number[] = [], back: number[] = [];
  for (let i = 0; i < 200; i++) {
    const [r0] = sched(r); const t = now(); a.p.kill("SIGSTOP"); while (state(r) !== "T") {} land.push(now() - t); await sleep(3); extra.push(sched(r)[0] - r0);
    const [r1] = sched(r); const t1 = now(); a.p.kill("SIGCONT"); while (sched(r)[0] === r1 && now() - t1 < 50) {} back.push(now() - t1); await sleep(7);
  }
  out("SIGSTOP on a computing process: until it reads stopped, ms", `median ${f2(med(land))}, p99 ${f2(land.sort((x, y) => x - y)[197])}, max ${f2(Math.max(...land))}`);
  out("  CPU it used after the signal was sent, ms", `median ${f2(med(extra))}, max ${f2(Math.max(...extra))}`);
  out("SIGCONT: until it is on a CPU again, ms", `median ${f2(med(back))}, max ${f2(Math.max(...back))}`);
  await stop(a); await spin; }

// 4. the ways of slowing a process, as this container allows them
out("make a cgroup of one's own", tryIt(() => mkdirSync("/sys/fs/cgroup/apps")));
out("freeze the container's cgroup (cgroup.freeze)", tryIt(() => writeFileSync("/sys/fs/cgroup/cgroup.freeze", "0")));
out("set a quota (cpu.max)", tryIt(() => writeFileSync("/sys/fs/cgroup/cpu.max", "max 100000")));
out("how /sys/fs/cgroup is mounted", sh("grep ' /sys/fs/cgroup ' /proc/mounts | cut -d' ' -f3,4 | cut -c1-40"));
{ const a = await start("n");
  out("renice an app to 19", sh(`renice -n 19 -p ${a.pid}`)); out("  and back to 0", sh(`renice -n 0 -p ${a.pid}`));
  out("the limit on raising priority (RLIMIT_NICE)", sh("prlimit --nice -o SOFT,HARD --noheadings"));
  await stop(a);
  const b = await start("i");
  out("move an app to the idle class (SCHED_IDLE)", sh(`chrt --idle -p 0 ${b.pid}; chrt -p ${b.pid}`)); out("  and back to the normal class", sh(`chrt --other -p 0 ${b.pid}; chrt -p ${b.pid}`));
  await stop(b); }
out("pressure file of the container (cpu.pressure)", rd("/sys/fs/cgroup/cpu.pressure").replace(/\n/g, " | "));
process.exit(0);
