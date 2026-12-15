// What the container's own memory limit and CPU quota do to app processes: the question runc answers with the
// kernel's cgroup and gVisor, as a Docker runtime, answers its own way. Run with a small --memory and --cpus.
import { readFileSync } from "node:fs";
import os from "node:os";
import { start, stop, call, out, ms, sleep, cpuMs } from "./sbx";
const P = process.env.PROFILE ?? "best";
const read = (f: string) => { try { return readFileSync(f, "utf8").trim().replace(/\n/g, " "); } catch { return "not readable"; } };
out("what the driver reads of its limits", `memory.max ${read("/sys/fs/cgroup/memory.max")} | cpu.max ${read("/sys/fs/cgroup/cpu.max")} | MemTotal ${(os.totalmem() / 2 ** 20).toFixed(0)} MB | CPUs seen ${os.cpus().length}`);
// 1. CPU: eight apps loop for 2 s at once; the CPU they got between them says whether the quota holds.
{ const apps = await Promise.all(Array.from({ length: 8 }, (_, i) => start("c" + i, { profile: P })));
  const c0 = apps.map((a) => cpuMs(a.pid)); const t = performance.now();
  await Promise.all(apps.map((a) => call(a, "/?mode=spin&ms=2000", 60_000)));
  const wall = performance.now() - t; const used = apps.map((a, i) => cpuMs(a.pid) - c0[i]);
  out("eight apps looping 2,000 ms each, at once", `took ${ms(wall)} | CPU they got: ${used.reduce((x, y) => x + y, 0)} ms in all (${Math.min(...used)} to ${Math.max(...used)} each) | ${(used.reduce((x, y) => x + y, 0) / wall).toFixed(2)} CPUs`);
  const a = apps[0]; const c1 = cpuMs(a.pid); const t1 = performance.now(); await call(a, "/?mode=spin&ms=2000", 60_000);
  out("one app looping alone", `took ${ms(performance.now() - t1)} | ${cpuMs(a.pid) - c1} ms of CPU`);
  for (const x of apps) await stop(x); }
// 2. Memory: one app allocates far past the container's limit, with no limit of its own. Who is ended?
for (const [name, path] of [["a typed-array bomb to 4096 MB", "/?mode=alloc&mb=4096"], ["a heap bomb", "/?mode=heap&n=2000"]] as const) {
  const neighbour = await start("n", { profile: P }); const bomb = await start("b", { profile: P });
  out(`${name}, a neighbour beside it`, "started; if nothing follows, the whole container was ended");
  const t = performance.now(); const r = await call(bomb, path, 120_000); await sleep(300);
  const alive = !neighbour.dead() && (await call(neighbour, "/?mode=hello&id=1", 3000)).startsWith("200");
  out(`  after ${ms(performance.now() - t)}`, `the bomb's caller got "${r.slice(0, 60)}" | the bomb: ${bomb.dead() ? "ended (" + bomb.dead() + ")" : "alive"} | the neighbour: ${neighbour.dead() ? "ended (" + neighbour.dead() + ")" : alive ? "alive and answering" : "alive, not answering"} | the driver: alive`);
  out("  the container's own count", `memory.events ${read("/sys/fs/cgroup/memory.events")}`);
  await stop(neighbour); await stop(bomb); }
process.exit(0);
