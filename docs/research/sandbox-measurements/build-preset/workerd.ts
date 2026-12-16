// Starts one bundle in workerd, asks it one address over a Unix socket and stops it.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
export const WORKERDS: Record<string, string> = { "1.20261209.1": "/bench/deps/workerd", "1.20261214.1": "/bench/deps/workerd-newest" };
const bin = (home: string) => `${home}/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`;
const hwm = (pid: number) => { try { const m = readFileSync(`/proc/${pid}/status`, "utf8").match(/VmHWM:\s+(\d+) kB/); return m ? +m[1]! * 1024 : 0; } catch { return 0; } };
export type Asked = { status: number; body: string; err: string; ms: number; peak: number };
let n = 0;
// `local` lets the worker reach this computer's own addresses (the stand-in). `standin` sends every outbound call,
// whatever address it names, to the stand-in. Without either the worker has the default outbound, which in a
// container with no network reaches nothing.
export async function ask(bundle: string, path: string, o: { workerd?: string; date?: string; flags?: string[]; local?: boolean; standin?: string; wait?: number; beside?: string[] } = {}): Promise<Asked> {
  const dir = `/tmp/run/${++n}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(bundle, dir + "/server.js");
  // modules that travel beside the bundle, from its own folder
  const beside = (o.beside ?? []).filter((f) => existsSync(bundle.replace(/[^/]+$/, f)));
  for (const f of beside) cpSync(bundle.replace(/[^/]+$/, f), `${dir}/${f}`);
  const flags = o.flags?.length ? `, compatibilityFlags = [${o.flags.map((f) => JSON.stringify(f)).join(", ")}]` : "";
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app), (name = "loop", network = (allow = ["local"])), (name = "standin", external = (address = "${o.standin ?? "127.0.0.1:8787"}", http = ())) ], sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "server.js", esModule = embed "server.js")${beside.map((f) => `, (name = "${f}", esModule = embed "${f}")`).join("")} ], compatibilityDate = "${o.date ?? "2026-11-01"}"${flags}${o.standin ? `, globalOutbound = "standin"` : o.local ? `, globalOutbound = "loop"` : ""} );\n`);
  const t0 = performance.now();
  const p = Bun.spawn([bin(WORKERDS[o.workerd ?? "1.20261209.1"]!), "serve", dir + "/config.capnp"], { cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  let body = "", status = 0;
  for (let i = 0; i < (o.wait ?? 20_000) / 3 && p.exitCode === null; i++) {
    if (existsSync(dir + "/app.sock")) { try { const r = await fetch("http://app" + path, { unix: dir + "/app.sock" } as RequestInit); status = r.status; body = await r.text(); break; } catch { /* not listening yet */ } }
    await Bun.sleep(3);
  }
  const ms = performance.now() - t0, peak = hwm(p.pid); p.kill("SIGKILL"); await p.exited;
  const err = (await new Response(p.stderr).text()).replace(/\x1b\[[0-9;]*m/g, "");
  rmSync(dir, { recursive: true, force: true });
  return { status, body, err, ms, peak };
}
export const version = async (v: string) => (await new Response(Bun.spawn([bin(WORKERDS[v]!), "--version"], { stdout: "pipe" }).stdout).text()).trim();
