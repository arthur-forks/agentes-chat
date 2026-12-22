// Shared by every measurement: starts one workerd process per app in a folder of its own, under a named confinement.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync } from "node:fs";
export { kb, pss, mb, ms, sleep, out, med } from "./lib";
import { sleep } from "./lib";
export const ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";
export const W = `/deps/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`;
export const CAGE = `/bench/bin/cage-${ARCH}`, ATTACK = `/bench/bin/attack-${ARCH}`;
export const ROOT = "/tmp/p";
const BASE = ["--rx", "/usr", "--rx", "/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : []), "--rx", "/bench", "--rx", "/deps", "--rf", "/dev/urandom", "--ro", "/etc/ssl"];
// The confinements compared. "first" is the one of the first measurements, with a folder per app.
export const PROFILES: Record<string, (dir: string) => string[]> = {
  none: () => [],
  first: (d) => [CAGE, ...BASE, "--ro", "/proc", "--rw", d, "--seccomp", "inet", "--"],
  "first+unix": (d) => [CAGE, "--unix", ...BASE, "--ro", "/proc", "--rw", d, "--seccomp", "inet", "--"],
  "first+scope": (d) => [CAGE, "--scope", ...BASE, "--ro", "/proc", "--rw", d, "--seccomp", "inet", "--"],
  "first+ownproc": (d) => [CAGE, ...BASE, "--self-proc", "--rw", d, "--seccomp", "inet", "--"],
  "first+strict": (d) => [CAGE, ...BASE, "--ro", "/proc", "--rw", d, "--seccomp", "strict", "--"],
  // "best" is "full" with whatever this kernel's Landlock has; "seccomp" is the system-call filter alone
  best: (d) => [CAGE, "--best", ...BASE, "--self-proc", "--rw", d, "--seccomp", "strict", "--"],
  seccomp: () => [CAGE, "--seccomp", "strict", "--"],
  // as "full", and the process may execute nothing but workerd itself and the system's libraries
  tight: (d) => [CAGE, "--scope", "--unix", "--net", "--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : []), "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--self-proc", "--rw", d, "--seccomp", "strict", "--"],
  full: (d) => [CAGE, "--scope", "--unix", "--net", ...BASE, "--self-proc", "--rw", d, "--seccomp", "strict", "--"],
};
export type App = { name: string; dir: string; p: ChildProcess; pid: number; up: number; dead: () => string | null; err: () => string; seen: string[]; server: ReturnType<typeof Bun.serve>; key?: string };
type Opts = { profile?: string; pre?: string[]; cage?: string[]; v8?: string[]; code?: string; outbound?: (req: Request, server: any, app: string) => Response | undefined | Promise<Response | undefined>; websocket?: any; wait?: boolean; gate?: boolean };
export function call(a: { dir: string; key?: string }, path: string, t = 20_000) {
  const c = new AbortController(); const h = setTimeout(() => c.abort(), t);
  return fetch("http://app" + path, { unix: a.dir + "/app.sock", signal: c.signal, headers: a.key ? { "x-key": a.key } : {} } as RequestInit).then(async (r) => r.status + " " + (await r.text()).slice(0, 700), (e) => "CLIENT " + (e as Error).name + " " + (e as Error).message.slice(0, 80)).finally(() => clearTimeout(h));
}
export async function start(name: string, o: Opts = {}): Promise<App> {
  const dir = `${ROOT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync(o.code ?? "/bench/app.js", dir + "/app.js");
  const seen: string[] = [];
  const server = Bun.serve({ unix: dir + "/out.sock", fetch: async (req, srv) => { if (key && req.headers.get("x-key") !== key) return new Response("refused: no key", { status: 403 }); seen.push(`${req.method} ${req.url}`); const r = o.outbound ? await o.outbound(req, srv, name) : undefined; return r ?? (o.outbound ? undefined as never : new Response("server sees app " + name)); }, ...(o.websocket ? { websocket: o.websocket } : {}) } as never);
  const key = o.gate ? crypto.randomUUID() + crypto.randomUUID() : undefined;
  const ext = `(name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto")))`;
  const v8 = `v8Flags = [${(o.v8 ?? []).map((f) => JSON.stringify(f)).join(", ")}],`;
  // With a gate, two small workers of the platform's stand between the sockets and the app, holding a key the app's
  // code never sees: one refuses a call that comes without it, the other adds it to everything the app sends out.
  writeFileSync(dir + "/config.capnp", !o.gate ? `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), ${ext} ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "app") ],
  ${v8}
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
` : `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "in-gate", worker = .inGate), (name = "out-gate", worker = .outGate), ${ext} ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "in-gate") ],
  ${v8}
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out-gate" );
const inGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "export default { fetch(req, env) { if (req.headers.get('x-key') !== env.KEY) return new Response('refused: no key', { status: 403 }); const h = new Headers(req.headers); h.delete('x-key'); return env.APP.fetch(new Request(req, { headers: h })); } }") ] );
const outGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "export default { fetch(req, env) { const h = new Headers(req.headers); h.set('x-key', env.KEY); return env.OUT.fetch(new Request(req, { headers: h })); } }") ] );
`);
  const wrap = [...(o.pre ?? []), ...PROFILES[o.profile ?? "full"](dir)];
  if (o.cage?.length && wrap.includes(CAGE)) wrap.splice(wrap.indexOf(CAGE) + 1, 0, ...o.cage);
  const argv = [...wrap, W, "serve", "--experimental", dir + "/config.capnp"];
  const t = performance.now(); let err = "", dead: string | null = null;
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err += c)); p.on("exit", (c, s) => { dead = `code=${c} signal=${s}`; });
  const a: App = { name, dir, key, p, pid: p.pid!, up: 0, dead: () => dead, err: () => err.split("\n").filter(Boolean).slice(0, 2).join(" | ").slice(0, 260), seen, server };
  if (o.wait === false) return a;
  for (;;) {
    if (existsSync(dir + "/app.sock") && (await call(a, "/?mode=hello&id=1", 500)).startsWith("200")) break;
    if (dead) { a.up = -1; return a; }
    if (performance.now() - t > +(process.env.START_MS ?? 20_000)) { p.kill("SIGKILL"); a.up = -2; return a; }
    await sleep(2);
  }
  a.up = performance.now() - t; return a;
}
export async function stop(a: App) { a.p.kill("SIGKILL"); for (let i = 0; i < 400 && !a.dead(); i++) await sleep(5); a.server.stop(true); }
export const cpuMs = (pid: number) => { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); const f = s.slice(s.lastIndexOf(")") + 2).split(" "); return (+f[11] + +f[12]) * 10; };
export const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
