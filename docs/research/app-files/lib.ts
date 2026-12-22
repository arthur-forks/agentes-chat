// What the scripts outside the containers share: asking the server and the supervisor, and reading a process's memory.
// Memory is read from the machine, so no process measures itself:
//   peak    the most PSS seen, read every 20 ms (private pages, and shared ones by their share)
//   grew    the kernel's own peak of the resident set (VmHWM, reset before each run) over what it was at rest: nothing
//           between two readings is missed
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
export const sh = (...a: string[]) => { const r = spawnSync(a[0], a.slice(1), { encoding: "utf8", maxBuffer: 2 ** 28 }); return ((r.stdout ?? "") + (r.stderr ?? "")).trim(); };
export const sleep = (n: number) => Bun.sleep(n), now = () => performance.now(), MB = 2 ** 20;
export const PRE = process.env.PRE ?? "appfiles", box = (n: string) => `${PRE}-${n}`;
export const ip = (n: string) => sh("docker", "inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", box(n));
let ips: Record<string, string> = {};
export const server = async (path: string, init: RequestInit = {}): Promise<any> => { ips.server ??= ip("server"); const r = await fetch(`http://${ips.server}:8080${path}`, { timeout: false, ...init } as RequestInit); return r.headers.get("content-type")?.includes("json") ? r.json() : r; };
export const op = (name: string, q: Record<string, unknown> = {}, init: RequestInit = {}) => server(`/ops/${name}?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`, init);
export const call = (q: Record<string, unknown>) => op("call", q);
export const sup = async (path: string) => { ips.sandbox ??= ip("sandbox"); return (await fetch(`http://${ips.sandbox}:8081${path}`, { timeout: false } as RequestInit)).text(); };
export const start = async (how: string, app = "a", heap = 192) => { const r = await sup(`/start?app=${app}&how=${how}&heap=${heap}`); if (r !== "up") throw new Error("the app did not start: " + r); };
export const health = async (n: string, port: number) => { ips = {}; for (let i = 0; i < 400; i++) { try { await fetch(`http://${ip(n)}:${port}/`, { signal: AbortSignal.timeout(500) }); return; } catch {} await sleep(50); } throw new Error(n + " does not answer: " + sh("docker", "logs", "--tail", "20", box(n))); };
export const restart = async (n: string, port: number) => { sh("docker", "start", box(n)); await health(n, port); };

// ends one process inside a container, at once; the loop starts it again
export const slay = (n: string, comm: string) => { const p = pids()[n === "sandbox" ? "supervisor" : n]; try { process.kill(p, "SIGKILL"); } catch { sh("docker", "exec", box(n), "sh", "-c", `for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = ${comm} ] && kill -9 \${p#/proc/}; done; true`); } };
const stat = (pid: number, k: string) => { try { return +(readFileSync(`/proc/${pid}/status`, "utf8").match(new RegExp(k + ":\\s+(\\d+) kB"))?.[1] ?? NaN) / 1024; } catch { return NaN; } };
export const pss = (pid: number) => { try { return +(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8").match(/^Pss:\s+(\d+) kB/m)?.[1] ?? NaN) / 1024; } catch { return NaN; } };
export function pids(): Record<string, number> {
  const ids = Object.fromEntries(["server", "sandbox", "bucket", "service", "pg"].map((n) => [sh("docker", "inspect", "-f", "{{.State.Pid}}", box(n)), n]).filter(([p]) => +p > 0)), r: Record<string, number> = {};
  // the server, the supervisor and the bucket run under a small loop (box/loop.sh): the process itself is its child
  const kids: Record<string, number> = {}; for (const d of readdirSync("/proc")) if (/^\d+$/.test(d)) try { const s = readFileSync(`/proc/${d}/status`, "utf8"); if (/^Name:\s+(bun|minio)$/m.test(s)) kids[s.match(/PPid:\s+(\d+)/)![1]] = +d; } catch {}
  for (const [p, n] of Object.entries(ids)) r[n === "sandbox" ? "supervisor" : n] = kids[p] ?? +p;
  for (const d of readdirSync("/proc")) if (/^\d+$/.test(d)) { try { if (readFileSync(`/proc/${d}/comm`, "utf8").trim() === "workerd" && readFileSync(`/proc/${d}/status`, "utf8").match(/PPid:\s+(\d+)/)?.[1] === String(r.supervisor)) r.app = +d; } catch {} }
  return r;
}
export type Mem = { rest: number; peak: number; grew: number };
export async function measured<T>(who: string[], run: () => Promise<T>): Promise<{ value: T; ms: number; mem: Record<string, Mem> }> {
  const all = pids(), mine = who.filter((w) => all[w]), rest = Object.fromEntries(mine.map((w) => [w, pss(all[w])])), rss = Object.fromEntries(mine.map((w) => [w, stat(all[w], "VmRSS")])), peak = { ...rest };
  for (const w of mine) try { writeFileSync(`/proc/${all[w]}/clear_refs`, "5"); } catch {}
  let on = true; const eye = (async () => { while (on) { for (const w of mine) peak[w] = Math.max(peak[w], pss(all[w]) || 0); await sleep(20); } })();
  const t = now(); let value: T, ms = 0; try { value = await run(); ms = now() - t; } finally { on = false; await eye; }
  return { value, ms, mem: Object.fromEntries(mine.map((w) => [w, { rest: rest[w], peak: peak[w], grew: Math.max(0, stat(all[w], "VmHWM") - rss[w]) }])) };
}
const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
export const med = (a: number[]) => { const s = sorted(a), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
export const spread = (a: number[], d = 0) => (a.length ? `${med(a).toFixed(d)} (${Math.min(...a).toFixed(d)} to ${Math.max(...a).toFixed(d)})` : "-");
export const say = (k: string, v: unknown = "") => console.log(k.padEnd(66) + " " + (typeof v === "string" ? v : JSON.stringify(v)));
export const title = (t: string) => console.log("\n## " + t);
export const REPS = +(process.env.REPS ?? 7), SIZES = (process.env.SIZES ?? "100,256").split(",").map(Number);
// a check that did not hold: said in the output, and the script ends with a failure once it is through
let wrong = 0; export const must = (ok: unknown, what: string) => { if (!ok) { wrong++; console.log("CHECK FAILED: " + what); } return !!ok; };
export const done = () => { console.log(wrong ? `\n${wrong} checks failed` : "\nevery check held"); process.exit(wrong ? 1 : 0); };
// one row: time, then per process its peak and how much it grew
export async function row(name: string, who: string[], run: (i: number) => Promise<unknown>, o: { reps?: number; mb?: number; before?: (i: number) => Promise<unknown>; time?: (v: any) => number } = {}) {
  const times: number[] = [], mem: Record<string, Mem[]> = {}, values: any[] = [];
  for (let i = 0; i < (o.reps ?? REPS); i++) { await o.before?.(i); const m = await measured(who, () => run(i)); times.push(o.time ? o.time(m.value) : m.ms); values.push(m.value); for (const [w, x] of Object.entries(m.mem)) (mem[w] ??= []).push(x); }
  say(name, `${spread(times)} ms${o.mb ? `, ${((o.mb * 1000) / med(times)).toFixed(0)} MiB/s` : ""}`);
  for (const w of who) if (mem[w]) say(`    ${w}`, `peak ${spread(mem[w].map((x) => x.peak))} MB; grew by ${spread(mem[w].map((x) => x.grew))} MB; at rest ${med(mem[w].map((x) => x.rest)).toFixed(0)}`);
  return { times, mem, values };
}
