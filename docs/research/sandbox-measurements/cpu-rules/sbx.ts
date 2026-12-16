// Starts one workerd process per app in a folder of its own, confined by the launcher, and reads what the kernel
// says of it. Cut down from the confinement measurements' sbx.ts: one set of rules, the one decided since.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync, openSync, readSync, closeSync } from "node:fs";
export const sleep = (n: number) => new Promise((r) => setTimeout(r, n));
export const now = () => performance.now();
export const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
export const pct = (a: number[], p: number) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
export const med = (a: number[]) => pct(a, 50);
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const f1 = (n: number) => n.toFixed(1), f2 = (n: number) => n.toFixed(2), f0 = (n: number) => n.toFixed(0);
export const out = (k: string, v: unknown) => console.log(k.padEnd(62, " ") + " " + (typeof v === "string" ? v : JSON.stringify(v)));
export const spread = (a: number[], f = f0) => `median ${f(med(a))} (min ${f(Math.min(...a))}, max ${f(Math.max(...a))}, n=${a.length})`;
export const rd = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch (e) { return "(" + (e as NodeJS.ErrnoException).code + ")"; } };

export const W = "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
export const CAGE = "/bench/bin/cage-x86_64";
export const ROOT = "/tmp/p";
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
// The rules decided for an app's process: every Landlock right the kernel has, execute on workerd and the system's
// libraries, read on /dev/urandom and the certificates, read and write on its own folder, no /proc, the strict filter.
const rules = (d: string) => [CAGE, "--best", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d, "--seccomp", "strict", "--"];

export type App = { name: string; dir: string; p: ChildProcess; pid: number; at: number; up: number; dead: () => string | null; gone: Promise<void>; err: () => string };
export function call(a: { dir: string }, path: string, t = 60_000) {
  const c = new AbortController(); const h = setTimeout(() => c.abort(), t);
  return fetch("http://app" + path, { unix: a.dir + "/app.sock", signal: c.signal } as RequestInit).then(async (r) => r.status + " " + (await r.text()).slice(0, 200), (e) => "CLIENT " + (e as Error).name + " " + (e as Error).message.slice(0, 80)).finally(() => clearTimeout(h));
}
// spawn() returns at once; ready() waits for the first answer
export function spawnApp(name: string, pre: string[] = []): App {
  const dir = `${ROOT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync("/bench/app.js", dir + "/app.js");
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "app") ],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01" );
`);
  const argv = [...pre, ...rules(dir), W, "serve", "--experimental", dir + "/config.capnp"];
  let err = "", dead: string | null = null, done!: () => void; const gone = new Promise<void>((r) => (done = r));
  const at = now();
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err += c)); p.on("exit", (c, s) => { dead = `code=${c} signal=${s}`; done(); });
  return { name, dir, p, pid: p.pid!, at, up: 0, dead: () => dead, gone, err: () => err.split("\n").filter(Boolean).slice(0, 2).join(" | ").slice(0, 260) };
}
export async function ready(a: App, limit = 20_000): Promise<App> {
  for (;;) {
    if (existsSync(a.dir + "/app.sock") && (await call(a, "/?mode=hello&id=1", 500)).startsWith("200")) break;
    if (a.dead()) { a.up = -1; return a; }
    if (now() - a.at > limit) { a.up = -2; return a; }
    await sleep(2);
  }
  a.up = now() - a.at; return a;
}
export const start = (name: string, pre: string[] = []) => ready(spawnApp(name, pre));
export async function stop(a: App) { if (!a.dead()) { try { a.p.kill("SIGCONT"); a.p.kill("SIGKILL"); } catch {} await a.gone; } }

// What the supervisor reads of one process, from files it keeps open: the whole process's CPU time (10 ms steps),
// the main thread's time on a CPU and time waiting for one (nanoseconds), and its memory.
const buf = Buffer.alloc(1024);
const text = (fd: number) => buf.toString("latin1", 0, readSync(fd, buf, 0, 1024, 0));
export type Reader = { pid: number; stat: number; sched: number; statm: number };
export const reader = (pid: number): Reader => ({ pid, stat: openSync(`/proc/${pid}/stat`, "r"), sched: openSync(`/proc/${pid}/schedstat`, "r"), statm: openSync(`/proc/${pid}/statm`, "r") });
export const closeReader = (r: Reader) => { for (const fd of [r.stat, r.sched, r.statm]) try { closeSync(fd); } catch {} };
export function cpuMs(r: Reader) { const s = text(r.stat); const f = s.slice(s.lastIndexOf(")") + 2).split(" "); return (+f[11] + +f[12]) * 10; }
export function state(r: Reader) { const s = text(r.stat); return s[s.lastIndexOf(")") + 2]; }
export function sched(r: Reader): [number, number] { const f = text(r.sched).split(" "); return [+f[0] / 1e6, +f[1] / 1e6]; }
export function rssMb(r: Reader) { return (+text(r.statm).split(" ")[1] * 4096) / 2 ** 20; }
