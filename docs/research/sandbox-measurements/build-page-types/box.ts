// Runs one stage as the App sandbox's supervisor would: confined by ../build's launcher, timed, its memory watched.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
export const B = process.env.LAY ?? "/tmp/b", CAGE = "/bench/bin/cage", PEAK = "/bench/bin/peak", BUN = process.execPath;
const bunDir = "/app/node_modules/.bun", pick = (p: string) => readdirSync(bunDir).filter((d) => d.startsWith(p)).sort().pop()!;
export const ARCH = process.arch === "arm64" ? "arm64" : "x64";
/** The compiler the product's image carries, not one installed for the measurement. */
export const TSC_LIB = `${bunDir}/${pick("@typescript+typescript-linux-")}/node_modules/@typescript/typescript-linux-${ARCH}/lib`;
export const WORKERD = `/deps/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`;
const LIB = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
export const LIMIT = { memory: 1.5 * 2 ** 30, wall: 120_000 };
export type Ran = { ms: number; peak: number; cpu: number; code: number | null; out: string; err: string; stopped: string | null };
const rss = (pid: number) => { try { return +/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]! * 1024; } catch { return 0; } };
export const hwm = (pid: number) => { try { return +/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]! * 1024; } catch { return 0; } };
export async function run(argv: string[], o: { cwd?: string; env?: Record<string, string>; memory?: number } = {}): Promise<Ran> {
  const t0 = performance.now(); let stopped: string | null = null; const limit = o.memory ?? LIMIT.memory;
  const p = Bun.spawn([PEAK, ...argv], { cwd: o.cwd, env: { PATH: "/usr/bin:/bin", ...(o.env ?? {}) }, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const child = () => { try { return +readFileSync(`/proc/${p.pid}/task/${p.pid}/children`, "utf8").trim().split(" ")[0]!; } catch { return 0; } };
  const stop = (why: string) => { if (stopped) return; stopped = why; const c = child(); if (c) try { process.kill(c, "SIGKILL"); } catch {} };
  const watch = setInterval(() => { const c = child(); if (c && rss(c) > limit) stop("memory"); }, 20), timer = setTimeout(() => stop("time"), LIMIT.wall);
  const [out, raw, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); clearInterval(watch); clearTimeout(timer);
  const m = raw.match(/\nPEAK_KB=(\d+) USER_MS=(\d+) SYS_MS=(\d+)\n$/);
  return { ms: performance.now() - t0, peak: m ? +m[1]! * 1024 : 0, cpu: m ? +m[2]! + +m[3]! : 0, code, out, err: m ? raw.slice(0, m.index) : raw, stopped };
}
export const bundle = (d: string) => run([CAGE, "--best", "--rx", BUN, ...LIB, "--ro", "/bench", "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B, "--self-proc", "--rw", d + "/out", "--seccomp", "strict", "--", BUN, "/bench/stage-bundle.ts", d + "/w", d + "/out"], { cwd: d + "/out", env: { HOME: d + "/out", TMPDIR: d + "/out", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" } });
/** The compiler's confinement: read and execute its own folder, read the build's, no network, no writes. */
export const tscCage = [CAGE, "--best", "--rx", TSC_LIB, "--ro", B, "--rf", "/dev/null", "--seccomp", "strict", "--", TSC_LIB + "/tsc"];
export const tsc = (d: string, config: string, flags: string[] = ["--singleThreaded"], env: Record<string, string> = {}, memory = LIMIT.memory) => run([...tscCage, "-p", `${d}/tc/${config}.json`, "--pretty", "false", "--extendedDiagnostics", ...flags], { cwd: d + "/tc", env: { HOME: d + "/tc", ...env }, memory });
/** Starts a server bundle in workerd, confined with no network, and asks it `paths` in turn over a Unix socket. */
export async function serve(dir: string, script: string, paths: string[]) {
  const sock = dir + "/app.sock"; rmSync(sock, { force: true });
  writeFileSync(dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app) ], sockets = [ (name = "http", address = "unix:${sock}", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "server.js", esModule = embed "${script}") ], compatibilityDate = "2026-11-01", compatibilityFlags = ["nodejs_compat"] );\n`);
  const t0 = performance.now(), p = Bun.spawn([CAGE, "--best", ...LIB, "--rx", "/deps/node_modules/@cloudflare", "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--seccomp", "strict", "--", WORKERD, "serve", dir + "/config.capnp"], { cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const answers: { path: string; status: number; body: string; ms: number }[] = []; let ready = 0;
  for (const path of paths) for (let i = 0; i < 4000 && p.exitCode === null; i++) {
    if (existsSync(sock)) { try { const t = performance.now(), r = await fetch("http://app" + path, { unix: sock } as RequestInit); answers.push({ path, status: r.status, body: await r.text(), ms: performance.now() - t }); ready ||= performance.now() - t0; break; } catch {} }
    await Bun.sleep(2);
  }
  const peak = hwm(p.pid); p.kill("SIGKILL"); await p.exited;
  return { ready, peak, answers, err: await new Response(p.stderr).text() };
}
export const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2; };
export const mb = (n: number) => (n / 2 ** 20).toFixed(0) + " MB";
export const spread = (a: number[], f = (n: number) => n.toFixed(0)) => `${f(mid(a))} (${f(Math.min(...a))} to ${f(Math.max(...a))})`;
