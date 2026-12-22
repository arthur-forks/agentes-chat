// Starts one confined workerd per app (the rules of ADR 0402 section 3 with the extra refusals, the platform's key in
// front of and behind the app) and reads what the kernel says of it. After ../confinement/sbx.ts and ../cpu-rules-2/sbx.ts.
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stand, sleep } from "./standin";
export { sleep };
export const now = () => performance.now(), MB = 2 ** 20;
export const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
export const med = (a: number[]) => pct(a, 50), sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const rd = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
export const raw = (v: object) => console.log("RAW " + JSON.stringify({ ...v, load: rd("/proc/loadavg").split(" ")[0] }, (_, x) => (typeof x === "number" ? (Number.isFinite(x) ? +x.toFixed(2) : null) : x)));
export const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=") as [string, string]));

export const W = "/g/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd", ROOT = "/tmp/p";
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
export type Opts = { code?: string; heap?: number; more?: boolean; log?: boolean; standin?: "inside" | "outside" };
export type App = { name: string; dir: string; key: string; p: ChildProcess; pid: number; up: number; dead: () => string | null; gone: Promise<void>; err: () => string; close: () => void };

export async function call(a: { dir: string; key: string }, path: string, o: { t?: number; body?: Uint8Array } = {}): Promise<string> {
  const c = new AbortController(), h = setTimeout(() => c.abort(), o.t ?? 60_000);
  try {
    const r = await fetch("http://app/" + path, { unix: a.dir + "/app.sock", signal: c.signal, headers: { "x-key": a.key }, ...(o.body ? { method: "POST", body: o.body } : {}), timeout: false } as RequestInit);
    const b = await r.arrayBuffer(); return r.status + " " + new TextDecoder().decode(b.slice(0, 400)) + (b.byteLength > 400 ? ` (${b.byteLength} bytes)` : "");
  } catch (e) { return "FAILED " + ((e as any).code ?? (e as Error).name) + " " + (e as Error).message.slice(0, 80); } finally { clearTimeout(h); }
}
export async function start(name: string, o: Opts = {}): Promise<App> {
  const dir = `${ROOT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync(o.code ?? "/g/bundles/bare.js", dir + "/app.js");
  const key = crypto.randomUUID() + crypto.randomUUID();
  let close: () => void;
  if (o.standin === "outside") { const c = spawn("bun", ["/g/standin.ts", dir + "/out.sock", key], { stdio: "ignore" }); while (!existsSync(dir + "/out.sock")) await sleep(5); close = () => void c.kill("SIGKILL"); }
  else { const s = stand(dir + "/out.sock", key); close = () => void s.stop(true); }
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "in-gate", worker = .inGate), (name = "out-gate", worker = .outGate),
    (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "in-gate") ],
  v8Flags = ["--max-old-space-size=${o.heap ?? 192}"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out-gate" );
const inGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "export default { fetch(req, env) { if (req.headers.get('x-key') !== env.KEY) return new Response('refused: no key', { status: 403 }); const h = new Headers(req.headers); h.delete('x-key'); return env.APP.fetch(new Request(req, { headers: h })); } }") ] );
const outGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "export default { fetch(req, env) { const h = new Headers(req.headers); h.set('x-key', env.KEY); return env.OUT.fetch(new Request(req, { headers: h })); } }") ] );
`);
  const argv = ["prlimit", `--data=${2 ** 31}`, o.log ? "/g/bin/cage-log" : "/g/bin/cage", "--best", ...(o.more === false ? [] : ["--more"]), ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--seccomp", "strict", "--", W, "serve", "--experimental", dir + "/config.capnp"];
  const t = now(); let err = "", dead: string | null = null, done!: () => void; const gone = new Promise<void>((r) => (done = r));
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err = (err + c).slice(-20_000))); p.on("exit", (c, s) => { dead = s ?? "code " + c; done(); });
  const a: App = { name, dir, key, p, pid: p.pid!, up: 0, dead: () => dead, gone, err: () => err, close };
  while (!(existsSync(dir + "/app.sock") && (await call(a, "hello?id=1", { t: 2000 })).startsWith("200"))) { if (dead || now() - t > 30_000) throw new Error(`${name} did not start: ${dead} ${err.slice(0, 300)}`); await sleep(2); }
  rmSync(dir + "/app.js", { force: true }); // read whole at the start; left behind it would be memory of the container's
  a.up = now() - t; return a;
}
export async function stop(a: App) { if (!a.dead()) a.p.kill("SIGKILL"); await a.gone; a.close(); }
export const saidHeap = (a: App) => /heap out of memory|heap limit/i.test(a.err());

// Memory in MB. rss counts the runtime's shared code whole in every process, pss shares it out.
export const rss = (pid: number) => +(rd(`/proc/${pid}/status`).match(/VmRSS:\s+(\d+)/)?.[1] ?? 0) / 1024;
export const pss = (pid: number) => +(rd(`/proc/${pid}/smaps_rollup`).match(/\nPss:\s+(\d+)/)?.[1] ?? NaN) / 1024;
const cg = "/sys/fs/cgroup/";
export const LIMIT = +(process.env.LIMIT_MB ?? 0);
// The container's own count: the cgroup's file under runc; inside gVisor there is none, and /proc/meminfo speaks of the container.
export const inGvisor = !existsSync(cg + "memory.current");
const mem = (k: string) => +(rd("/proc/meminfo").match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) / 1024;
export const count = {
  own: () => (inGvisor ? mem("MemTotal") - mem("MemAvailable") : +rd(cg + "memory.current") / MB),
  // the same less the file cache, which the kernel gives back by itself
  held: () => { if (inGvisor) return count.own(); const s = rd(cg + "memory.stat"), g = (k: string) => +(s.match(new RegExp("^" + k + " (\\d+)", "m"))?.[1] ?? 0) / MB; return +rd(cg + "memory.current") / MB - g("active_file") - g("inactive_file"); },
};
export const kernelKills = () => +(rd(cg + "memory.events").match(/oom_kill (\d+)/)?.[1] ?? 0);
