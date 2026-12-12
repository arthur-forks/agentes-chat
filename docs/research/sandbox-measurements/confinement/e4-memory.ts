// The memory cap: which data limits workerd starts under, where two bombs stop at each, and a supervisor that reads RSS.
import { readFileSync } from "node:fs";
import { start, stop, call, out, ms, sleep, kb, type App } from "./sbx";
const P = process.env.PROFILE ?? "best";
const rssMb = (pid: number) => +readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1] * 4096 / 2 ** 20;
const hwm = (a: App) => { try { return (kb(a.pid, "VmHWM") / 1024).toFixed(0) + " MB"; } catch { return "gone"; } };
async function bomb(title: string, o: Parameters<typeof start>[1], path: string) {
  const a = await start("m", { profile: P, ...o }); if (a.up < 0) { out(title, "did not start: " + a.dead() + " " + a.err().slice(0, 110)); await stop(a); return; }
  const t = performance.now(); const r = await call(a, path, 60_000); const peak = hwm(a); await sleep(150);
  const alive = !a.dead() && (await call(a, "/?mode=hello&id=3", 3000)).startsWith("200");
  out(title, `${ms(performance.now() - t)} | ${r.slice(0, 70)} | peak RSS ${peak} | ${a.dead() ? "process ended (" + a.dead() + ")" : alive ? "alive and answering" : "alive, not answering"}`); await stop(a);
}
if (!process.env.ONLY_WATCH) {
for (const m of [512, 576, 640, 704, 768, 1024]) {
  const pre = ["prlimit", `--data=${m * 2 ** 20}`];
  const a = await start("m", { profile: P, pre }); out(`starts under prlimit --data=${m} MB`, a.up < 0 ? "no: " + a.err().slice(0, 120) : "yes, " + ms(a.up) + ", idle RSS " + rssMb(a.pid).toFixed(0) + " MB"); await stop(a);
  if (a.up < 0) continue;
  await bomb(`  typed-array bomb to 2048 MB`, { pre }, "/?mode=alloc&mb=2048");
  await bomb(`  heap bomb`, { pre }, "/?mode=heap&n=400");
  await bomb(`  heap bomb with --max-old-space-size=128`, { pre, v8: ["--max-old-space-size=128"] }, "/?mode=heap&n=400");
}
await bomb("typed-array bomb to 2048 MB, no limit at all", {}, "/?mode=alloc&mb=2048");
}
// a supervisor that reads RSS every so often and kills past 256 MB
const CAP = 256;
for (const every of [10, 50, 100, 250]) for (const [name, path] of [["typed-array bomb", "/?mode=alloc&mb=4096"], ["heap bomb", "/?mode=heap&n=1000"]] as const) {
  const a = await start("w", { profile: P }); const t0 = performance.now(); let seen = 0, killedAt = 0, reads = 0;
  const h = setInterval(() => { try { const r = rssMb(a.pid); reads++; if (r > CAP && !killedAt) { seen = r; killedAt = performance.now() - t0; a.p.kill("SIGKILL"); } } catch {} }, every);
  const r = await call(a, path, 30_000); clearInterval(h); for (let i = 0; i < 200 && !a.dead(); i++) await sleep(5);
  out(`watch every ${every} ms, kill past ${CAP} MB: ${name}`, killedAt ? `killed at ${ms(killedAt)}, RSS then ${seen.toFixed(0)} MB (over by ${(seen - CAP).toFixed(0)} MB), caller got "${r.slice(0, 30)}"` : `never crossed (${r.slice(0, 50)})`); await stop(a);
}
{ const a = await start("w", { profile: P }); const t0 = performance.now(); for (let i = 0; i < 20000; i++) rssMb(a.pid); out("reading one process's RSS from /proc", `${((performance.now() - t0) / 20000 * 1000).toFixed(1)} µs each`); await stop(a); }
process.exit(0);
