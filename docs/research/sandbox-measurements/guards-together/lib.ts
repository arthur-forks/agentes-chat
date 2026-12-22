// What ../guards/lib.ts has, with four things changed: the processor's own workerd, V8's heap at the accepted 160 MB, a
// call that carries its id (so that the server knows which call a database statement belongs to), and a stand-in for the
// server that keeps rule 5 (gate.ts). The launcher, the rules, the stricter filter and the two keys are the same.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { now, rd, sleep, type App } from "/g/lib";
import { stand } from "./standin";
import type { Gate } from "./gate";
export { now, sleep, pct, med, sum, rd, raw, args, MB, LIMIT, count, kernelKills, saidHeap, rss, type App } from "/g/lib";
export const W = `/t/deps/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`, ROOT = "/tmp/p";
export const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
// keys: false takes away the two small workers that check and add the app's key; flags: more flags for V8. Both only for t0-climb.ts
export type Opts = { app?: string; heap?: number; gate?: Gate; keys?: boolean; flags?: string[] };
// [what is resident, what of it is the process's own: neither the runtime's code nor any other file], in MB
export const mem = (pid: number): [number, number] => { const s = rd(`/proc/${pid}/status`), g = (k: string) => +(s.match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) / 1024; return [g("VmRSS"), g("RssAnon") + g("RssShmem")]; };

export async function call(a: { dir: string; key: string }, path: string, o: { t?: number; body?: Uint8Array; id?: string } = {}): Promise<string> {
  const c = new AbortController(), h = setTimeout(() => c.abort(), o.t ?? 60_000);
  try {
    const r = await fetch("http://app/" + path, { unix: a.dir + "/app.sock", signal: c.signal, headers: { "x-key": a.key, "x-call": o.id ?? "" }, ...(o.body ? { method: "POST", body: o.body } : {}), timeout: false } as RequestInit);
    const b = await r.arrayBuffer(); return r.status + " " + new TextDecoder().decode(b.slice(0, 400)) + (b.byteLength > 400 ? ` (${b.byteLength} bytes)` : "");
  } catch (e) { return "FAILED " + ((e as any).code ?? (e as Error).name) + " " + (e as Error).message.slice(0, 80); } finally { clearTimeout(h); }
}
export async function start(name: string, o: Opts = {}): Promise<App> {
  const dir = `${ROOT}/${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  copyFileSync(`/t/bundles/${o.app ?? "bare"}.js`, dir + "/app.js");
  const key = crypto.randomUUID() + crypto.randomUUID(), s = stand(dir + "/out.sock", o.keys === false ? null : key, o.gate), close = () => void s.stop(true);
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "in-gate", worker = .inGate), (name = "out-gate", worker = .outGate),
    (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "${o.keys === false ? "app" : "in-gate"}") ],
  v8Flags = [${[`--max-old-space-size=${o.heap ?? 160}`, ...(o.flags ?? [])].map((f) => JSON.stringify(f)).join(", ")}],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "${o.keys === false ? "out" : "out-gate"}" );
const inGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "export default { fetch(req, env) { if (req.headers.get('x-key') !== env.KEY) return new Response('refused: no key', { status: 403 }); const h = new Headers(req.headers); h.delete('x-key'); return env.APP.fetch(new Request(req, { headers: h })); } }") ] );
const outGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "export default { fetch(req, env) { const h = new Headers(req.headers); h.set('x-key', env.KEY); return env.OUT.fetch(new Request(req, { headers: h })); } }") ] );
`);
  const argv = ["prlimit", `--data=${2 ** 31}`, "/t/bin/cage", "--best", "--more", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--seccomp", "strict", "--", W, "serve", "--experimental", dir + "/config.capnp"];
  const t = now(); let err = "", dead: string | null = null, done!: () => void; const gone = new Promise<void>((r) => (done = r));
  const p = spawn(argv[0], argv.slice(1), { stdio: ["ignore", o.flags?.includes("--trace-gc") ? "pipe" : "ignore", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err = (err + c).slice(-20_000))); p.stdout?.on("data", (c) => (err = (err + c).slice(-20_000))); p.on("exit", (c, sig) => { dead = sig ?? "code " + c; done(); });
  const a: App = { name, dir, key, p, pid: p.pid!, up: 0, dead: () => dead, gone, err: () => err, close };
  while (!(existsSync(dir + "/app.sock") && (await call(a, "hello?id=1", { t: 2000 })).startsWith("200"))) { if (dead || now() - t > 30_000) { close(); if (!dead) p.kill("SIGKILL"); throw new Error(`${name} did not start: ${dead} ${err.slice(0, 300)}`); } await sleep(2); }
  rmSync(dir + "/app.js", { force: true }); // read whole at the start; left behind it would be memory of the container's
  a.up = now() - t; return a;
}
