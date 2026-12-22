// Starts one workerd process per app in a folder of its own, confined by the launcher of ../arm64 with --more and V8's
// heap held to 192 MB, and reads what the kernel says of it. After ../cpu-rules/sbx.ts.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync, openSync, readSync, closeSync } from "node:fs";
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
export const now = () => performance.now();
export const epoch = () => performance.timeOrigin + performance.now();
export const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
export const pct = (a: number[], p: number) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
export const med = (a: number[]) => pct(a, 50);
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const f0 = (n: number) => n.toFixed(0), f1 = (n: number) => n.toFixed(1), f2 = (n: number) => n.toFixed(2), f3 = (n: number) => n.toFixed(3);
export const range = (a: number[], f = f0) => (a.length ? `${f(med(a))} (${f(Math.min(...a))} to ${f(Math.max(...a))})` : "-");
export const out = (k: string, v: unknown) => console.log(k.padEnd(62, " ") + " " + (typeof v === "string" ? v : JSON.stringify(v)));
export const raw = (v: unknown) => console.log("RAW " + JSON.stringify(v, (_, x) => (typeof x === "number" ? (Number.isNaN(x) ? null : +x.toFixed(3)) : x)));
export const rd = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch (e) { return "(" + (e as NodeJS.ErrnoException).code + ")"; } };

export const W = "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
export const ROOT = "/s";   // a volume the container that stands in for the server also has
export const CPUS = (() => { const [q, p] = rd("/sys/fs/cgroup/cpu.max").split(" "); return +q / +p; })();   // the instance's CPUs, read from the quota
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
const rules = (d: string) => ["/bench/bin/cage-x86_64", "--best", "--more", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d, "--seccomp", "strict", "--"];

export type App = { name: string; dir: string; p: ChildProcess; pid: number; at: number; up: number; dead: () => string | null; gone: Promise<void>; err: () => string };
export function call(a: { dir: string }, path: string, t = 60_000) {
  const c = new AbortController(); const h = setTimeout(() => c.abort(), t);
  return fetch("http://app" + path, { unix: a.dir + "/app.sock", signal: c.signal } as RequestInit).then(async (r) => r.status + " " + (await r.text()).slice(0, 200), (e) => "CLIENT " + (e as Error).name + " " + ((e as any).code ?? "") + " " + (e as Error).message.slice(0, 80)).finally(() => clearTimeout(h));
}
export function spawnApp(name: string): App {
  const dir = `${ROOT}/${name}`; rmSync(dir + "/app.sock", { force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync("/bench/app.js", dir + "/app.js");
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${dir}/out.sock", http = ())) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=192"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
`);
  const argv = [...rules(dir), W, "serve", "--experimental", dir + "/config.capnp"];
  let err = "", dead: string | null = null, done!: () => void; const gone = new Promise<void>((r) => (done = r));
  const at = now();
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err += c)); p.on("exit", (c, s) => { dead = `code=${c} signal=${s}`; done(); });
  return { name, dir, p, pid: p.pid!, at, up: 0, dead: () => dead, gone, err: () => err.split("\n").filter(Boolean).slice(0, 2).join(" | ").slice(0, 260) };
}
export async function ready(a: App, limit = 20_000): Promise<App> {
  for (;;) {
    if (existsSync(a.dir + "/app.sock") && (await call(a, "/?mode=hello&id=1", 500)).startsWith("200")) break;
    if (a.dead() || now() - a.at > limit) throw new Error("did not start: " + a.dead() + " " + a.err());
    await sleep(2);
  }
  a.up = now() - a.at; return a;
}
export const start = (name: string) => ready(spawnApp(name));
export async function stop(a: App) { if (!a.dead()) { try { a.p.kill("SIGCONT"); a.p.kill("SIGKILL"); } catch {} await a.gone; } }

// The main thread's time on a CPU and time waiting for one, in ms, from a file kept open.
const buf = Buffer.alloc(256);
export const openSched = (pid: number) => openSync(`/proc/${pid}/schedstat`, "r");
export const closeSched = (fd: number) => { try { closeSync(fd); } catch {} };
export function sched(fd: number): [number, number] { const f = buf.toString("latin1", 0, readSync(fd, buf, 0, 256, 0)).split(" "); return [+f[0] / 1e6, +f[1] / 1e6]; }

// The rounds of the app's arithmetic that take `ms` of this process, found at that size: the engine compiles the loop
// differently in one process and another, and for short and long calls. Long work is measured at 200 ms and multiplied.
export async function rounds(a: App, ms: number) {
  const at = Math.min(ms, 200); let n = 1e5 * at;
  for (let k = 0; k < 8; k++) { const xs: number[] = []; for (let i = 0; i < (at < 50 ? 8 : 3); i++) { const t = now(); await call(a, "/?mode=work&n=" + Math.round(n)); xs.push(now() - t); } n *= at / med(xs); }
  return Math.round((n * ms) / at);
}

// The machine beside the container: CPUs busy with anything on the whole machine, and CPUs this container used.
const cg = (f: string, k: string) => +(rd("/sys/fs/cgroup/" + f).match(new RegExp(k + "[ =](\\d+)"))?.[1] ?? NaN);
export function load() { const f = rd("/proc/stat").split("\n")[0].split(/\s+/).slice(1, 9).map(Number); return { t: now(), busy: (sum(f) - f[3] - f[4]) / 100, own: cg("cpu.stat", "usage_usec") / 1e6, thr: cg("cpu.stat", "nr_throttled"), per: cg("cpu.stat", "nr_periods"), avg: rd("/proc/loadavg").split(" ")[0] }; }
export type Load = ReturnType<typeof load>;
export const beside = (a: Load, b: Load) => { const w = (b.t - a.t) / 1000; return { own: (b.own - a.own) / w, others: (b.busy - a.busy - (b.own - a.own)) / w, throttled: b.thr - a.thr, of: b.per - a.per, avg: +b.avg }; };
// Waits (`limit` ms at most) for two seconds in which everything else on the machine leaves the container its CPUs and one more.
export async function calm(limit = 40_000) { const all = rd("/proc/stat").match(/^cpu\d+/gm)!.length, t = now(); for (;;) { const a = load(); await sleep(2000); if (beside(a, load()).others <= all - CPUS - 1 || now() - t > limit) return; } }
export const memPeak = () => +rd("/sys/fs/cgroup/memory.peak") / 2 ** 20;

// The container that stands in for the server and for everything an app reaches (outside.ts).
export const outside = async (path: string, body?: unknown) => (await fetch("http://outside" + path, { unix: ROOT + "/ctl.sock", method: "POST", body: JSON.stringify(body ?? {}), timeout: false } as unknown as RequestInit)).json() as Promise<any>;
export const standIn = (a: { dir: string }) => outside("/stand", { dir: a.dir });
