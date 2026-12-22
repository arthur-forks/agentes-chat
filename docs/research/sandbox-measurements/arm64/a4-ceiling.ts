// A ceiling of three quarters of the container's limit with 300 MB held back: how many idle apps are under it by three
// ways of counting, and what happens when one of them then fills its memory.
import { readFileSync } from "node:fs";
import { start, stop, call, out, sleep, pss, type App } from "/bench/sbx";
import { status } from "./shared";
const cg = (f: string) => readFileSync("/sys/fs/cgroup/" + f, "utf8").trim();
const limit = +cg("memory.max") / 2 ** 20, ceiling = Math.min(limit * 0.75, limit - 300), now = () => +cg("memory.current") / 2 ** 20;
out("the container's limit / the ceiling / in use before any app", `${limit} MB / ${ceiling} MB / ${now().toFixed(0)} MB`);
const apps: App[] = []; let byRss = 0; const o = { profile: "rules", gate: true, code: "/arm64/mem-app.js", v8: ["--max-old-space-size=256"], pre: ["prlimit", `--data=${2 ** 31}`] };
while (now() < ceiling && apps.length < 200) { const a = await start("c" + apps.length, o); if (a.up < 0) { out("did not start", a.err()); break; } apps.push(a); if (!byRss && apps.reduce((s, x) => s + status(x.pid, "VmRSS"), 0) > ceiling) byRss = apps.length - 1; }
await sleep(500);
const sum = (f: (a: App) => number) => apps.reduce((s, a) => s + f(a), 0).toFixed(0);
out("idle apps when the container's own count reached the ceiling", `${apps.length}; the sum of their RSS ${sum((a) => status(a.pid, "VmRSS"))} MB, of their PSS ${sum((a) => pss(a.pid) / 1024)} MB, the container's count ${now().toFixed(0)} MB; ended: ${apps.filter((a) => a.dead()).length}`);
out("idle apps if the sum of RSS is what is held to the ceiling", String(byRss || "more than " + apps.length));
for (const path of ["/?mode=typed&mb=8192", "/?mode=objects"]) { const b = apps.find((a) => !a.dead())!; let killed = 0; const w = setInterval(() => { const r = status(b.pid, "VmRSS"); if (r > 384 && !killed) { killed = r; b.p.kill("SIGKILL"); } }, 50); const r = await call(b, path, 60_000); clearInterval(w); await sleep(400);
  out(`one of them fills its memory (${path.slice(7, 14)})`, `${killed ? `the watch killed it at ${killed.toFixed(0)} MB` : `ended: ${b.dead()}`}; others ended: ${apps.filter((a) => a !== b && a.dead() && !(a as any).done).length}; ${cg("memory.events").replace(/\n/g, " ")}; caller "${r.slice(0, 30)}"`); for (const a of apps) if (a.dead()) (a as any).done = true; }
for (const a of apps) await stop(a); process.exit(0);
