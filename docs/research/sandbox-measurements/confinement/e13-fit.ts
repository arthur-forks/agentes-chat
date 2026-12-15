// How many idle apps fit under the container's memory limit, and what ends when the next one does not.
// A line every ten apps, so the last line printed says how far it got if the whole container is ended.
import { readFileSync } from "node:fs";
import { start, stop, call, out, type App } from "./sbx";
const P = process.env.PROFILE ?? "best", MAX = +(process.env.N ?? 400);
const read = (f: string) => { try { return (+readFileSync(f, "utf8") / 2 ** 20).toFixed(0) + " MB"; } catch { return "not readable"; } };
const free = () => { const m = readFileSync("/proc/meminfo", "utf8"); const g = (k: string) => (+(m.match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) / 1024).toFixed(0); return `MemTotal ${g("MemTotal")} MB, MemAvailable ${g("MemAvailable")} MB`; };
const apps: App[] = [];
for (let i = 0; i < MAX; i++) {
  const a = await start("f" + i, { profile: P });
  const gone = apps.filter((x) => x.dead());
  if (a.up < 0 || gone.length) {
    out(`app ${i + 1}`, `${a.up < 0 ? "did not start (" + (a.dead() ?? a.err().slice(0, 80)) + ")" : "started"} | earlier apps ended: ${gone.length}${gone.length ? " (" + gone[0].dead() + ", the first was app " + (apps.indexOf(gone[0]) + 1) + ")" : ""} | the driver: alive`);
    const live = apps.filter((x) => !x.dead()); let ok = 0;
    for (const x of live.slice(0, 20)) if ((await call(x, "/?mode=hello&id=1", 3000)).startsWith("200")) ok++;
    out("  of the first 20 still running", `${ok} answer`); break; }
  apps.push(a);
  if ((i + 1) % 10 === 0) out(`${i + 1} idle apps`, `memory.current ${read("/sys/fs/cgroup/memory.current")} | ${free()}`);
}
if (apps.length === MAX) out(`all ${MAX} started`, "the limit was not reached");
for (const a of apps) await stop(a); process.exit(0);
