// ../guards-together/lib.ts with two things added: a call that can be cut short from outside, and a stand-in that says when an
// app's Listener comes and goes. V8 always starts from a small heap here. The launcher, the filter and the two keys are the same.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { now, rd, sleep, type App } from "/g/lib";
import { stand } from "./standin";
import type { Gate } from "./gate";
export { now, sleep, pct, med, sum, rd, raw, args, MB, LIMIT, count, kernelKills, saidHeap, rss, type App } from "/g/lib";
export const W = `/t/deps/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`, ROOT = "/tmp/p";
export const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
export const FLAGS = ["--max-old-space-size=160", "--initial-heap-size=8", "--max-semi-space-size=2"];
export type Opts = { app?: string; gate?: Gate; listener?: (open: boolean) => void; born?: (pid: number) => void };
// [what is resident, what of it is the process's own: neither the runtime's code nor any other file], in MB
export const mem = (pid: number): [number, number] => { const s = rd(`/proc/${pid}/status`), g = (k: string) => +(s.match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) / 1024; return [g("VmRSS"), g("RssAnon") + g("RssShmem")]; };

export async function call(a: { dir: string; key: string }, path: string, o: { t?: number; body?: Uint8Array | Blob; id?: string; cut?: AbortSignal } = {}): Promise<string> {
  const c = new AbortController(), h = setTimeout(() => c.abort(), o.t ?? 60_000); o.cut?.addEventListener("abort", () => c.abort(), { once: true });
  try {
    const r = await fetch("http://app/" + path, { unix: a.dir + "/app.sock", signal: c.signal, headers: { "x-key": a.key, "x-call": o.id ?? "" }, ...(o.body ? { method: "POST", body: o.body } : {}), timeout: false } as RequestInit);
    const b = await r.arrayBuffer(); return r.status + " " + new TextDecoder().decode(b.slice(0, 400)) + (b.byteLength > 400 ? ` (${b.byteLength} bytes)` : "");
  } catch (e) { return "FAILED " + ((e as any).code ?? (e as Error).name) + " " + (e as Error).message.slice(0, 80); } finally { clearTimeout(h); }
}
export async function start(name: string, o: Opts = {}): Promise<App> {
  const dir = `${ROOT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync(`/t/bundles/${o.app ?? "bare"}.js`, dir + "/app.js");
  const key = crypto.randomUUID() + crypto.randomUUID(), s = stand(dir + "/out.sock", key, o.gate, o.listener), close = () => { void s.stop(true); rmSync(dir, { recursive: true, force: true }); };
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "in-gate", worker = .inGate), (name = "out-gate", worker = .outGate),
    (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "in-gate") ],
  v8Flags = [${FLAGS.map((f) => JSON.stringify(f)).join(", ")}],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out-gate" );
const inGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "export default { fetch(req, env) { if (req.headers.get('x-key') !== env.KEY) return new Response('refused: no key', { status: 403 }); const h = new Headers(req.headers); h.delete('x-key'); return env.APP.fetch(new Request(req, { headers: h })); } }") ] );
const outGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "export default { fetch(req, env) { const h = new Headers(req.headers); h.set('x-key', env.KEY); return env.OUT.fetch(new Request(req, { headers: h })); } }") ] );
`);
  const argv = ["prlimit", `--data=${2 ** 31}`, "/t/bin/cage", "--best", "--more", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--seccomp", "strict", "--", W, "serve", "--experimental", dir + "/config.capnp"];
  const t = now(); let err = "", dead: string | null = null, done!: () => void; const gone = new Promise<void>((r) => (done = r));
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } }); o.born?.(p.pid!);
  p.stderr!.on("data", (c) => (err = (err + c).slice(-20_000))); p.on("exit", (c, sig) => { dead = sig ?? "code " + c; done(); });
  const a: App = { name, dir, key, p, pid: p.pid!, up: 0, dead: () => dead, gone, err: () => err, close };
  while (!(existsSync(dir + "/app.sock") && (await call(a, "hello?id=1", { t: 2000 })).startsWith("200"))) { if (dead || now() - t > 30_000) { close(); if (!dead) p.kill("SIGKILL"); throw new Error(`${name} did not start: ${dead} ${err.slice(0, 300)}`); } await sleep(2); }
  rmSync(dir + "/app.js", { force: true }); // read whole at the start; left behind it would be memory of the container's
  a.up = now() - t; return a;
}
