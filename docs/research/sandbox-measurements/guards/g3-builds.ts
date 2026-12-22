// Builds of the largest app tried (googleapis: 199 MB of packages, a 27 MB bundle), its four stages as ADR 0403 section 7
// has them, each a confined process watched at 1.5 GiB every 50 ms (RSS). After ../build/driver.ts of the branch
// research/app-sandbox-build, whose folder is mounted at /build. One case a container.
//   builds=1|2   apps=none|idle|busy   act=start|grow back=300|500 (sup.ts)   files=/tmp/b (in memory) or /disk/b
//   room=<MB>    a change: before a build starts, idle processes are stopped until this much is free under the ceiling
//   bomb=1       the bundle stage runs a macro that fills memory without end
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Guard, type Proc } from "./sup";
import { args, raw, rss, now, sleep, pct, count, kernelKills, LIMIT, rd, W } from "./lib";
const MIRROR = process.env.MIRROR!, PORT = "4873", B = args.files, CAGE = ["/g/bin/cage", "--best", "--more"], BUN = process.execPath, STAGE_CAP = 1536;
const LIB = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])], bunDir = "/app/node_modules/.bun";
const pick = (p: string) => readdirSync(bunDir).filter((d) => d.startsWith(p)).sort().pop()!, TSC = `${bunDir}/${pick("@typescript+typescript-linux-")}/node_modules/@typescript/typescript-linux-x64/lib`;
rmSync(B, { recursive: true, force: true }); mkdirSync(B + "/node_modules/@types", { recursive: true }); mkdirSync(B + "/home");
cpSync("/build/platform/@agenteschat", B + "/node_modules/@agenteschat", { recursive: true });
for (const [from, names] of [[pick("@types+react@"), ["@types/react", "csstype"]], [pick("@types+node@"), ["@types/node", "undici-types"]]] as const) for (const n of names) cpSync(`${bunDir}/${from}/node_modules/${n}`, `${B}/node_modules/${n}`, { recursive: true, dereference: true });
type Stage = { ms: number; peak: number; by: string; said: string };
async function stage(argv: string[], cwd: string, env: Record<string, string>, until?: () => Promise<boolean>): Promise<Stage> {
  const t = now(), p = Bun.spawn(argv, { cwd, env: { PATH: "/usr/bin:/bin", ...env }, stdout: "pipe", stderr: "pipe", stdin: "ignore" }); let peak = 0, watched = 0, finished = false;
  const see = setInterval(() => { peak = Math.max(peak, rss(p.pid)); }, 5), w = setInterval(() => { const r = rss(p.pid); if (r > STAGE_CAP && !watched) { watched = r; p.kill("SIGKILL"); } }, 50);
  const texts = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (until) { while (p.exitCode === null && !p.signalCode && !(finished = await until())) await sleep(3); if (finished) p.kill("SIGKILL"); }
  await p.exited; const ms = now() - t; clearInterval(see); clearInterval(w); const said = (await texts).join("\n").trim().slice(-300);
  return { ms, peak, by: watched ? "watch at " + watched.toFixed(0) : finished || p.exitCode === 0 ? "ok" : p.signalCode === "SIGKILL" ? "kernel" : "failed " + (p.signalCode ?? p.exitCode), said };
}
async function build(name: string, bomb: boolean) {
  const at = (x: string) => `${B}/${name}/${x}`; for (const x of ["w", "cache/tmp", "out", "run", "tc"]) mkdirSync(at(x), { recursive: true });
  cpSync("/build/apps/huge/index.ts", at("w/index.ts")); cpSync("/lock/package.json", at("w/package.json")); cpSync("/lock/bun.lock", at("w/bun.lock"));
  writeFileSync(at("w/bunfig.toml"), `[install]\nregistry = "http://${MIRROR}:${PORT}/"\n`);
  if (bomb) { writeFileSync(at("w/macro.ts"), "export function eat() { const kept = []; for (let i = 0; i < 1024; i++) kept.push(new Uint8Array(16 * 2 ** 20).fill(1)); return kept.length; }\n"); writeFileSync(at("w/index.ts"), `import { eat } from "./macro.ts" with { type: "macro" };\nexport const eaten = eat();\n` + readFileSync(at("w/index.ts"), "utf8")); }
  const env = { HOME: B + "/home", TMPDIR: at("cache/tmp"), BUN_INSTALL_CACHE_DIR: at("cache"), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", DO_NOT_TRACK: "1" }, t = now(), s: Record<string, Stage> = {};
  s.install = await stage([...CAGE, "--rx", BUN, ...LIB, "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B + "/home", "--self-proc", "--rwd", at("w"), "--rwd", at("cache"), "--tcp", PORT, "--seccomp", "tcp", "--", BUN, "install", "--no-progress", "--ignore-scripts", "--frozen-lockfile"], at("w"), env);
  if (s.install.by === "ok") s.bundle = await stage([...CAGE, "--rx", BUN, ...LIB, "--ro", "/build", "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B, "--self-proc", "--rw", at("out"), "--seccomp", "strict", "--", BUN, "/build/stage-bundle.ts", at("w"), at("out")], at("out"), { HOME: at("out"), TMPDIR: at("out"), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  if (s.bundle?.by === "ok") {
    cpSync(at("out/server.js"), at("run/server.js"));
    writeFileSync(at("run/config.capnp"), `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app) ], sockets = [ (name = "http", address = "unix:${at("run/app.sock")}", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "server.js", esModule = embed "server.js") ], compatibilityDate = "2026-11-01" );\n`);
    s.declare = await stage([...CAGE, ...LIB, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", at("run"), "--seccomp", "strict", "--", W, "serve", at("run/config.capnp")], at("run"), {}, async () => existsSync(at("run/app.sock")) && (await fetch("http://app/__declaration", { unix: at("run/app.sock") } as RequestInit).then(async (r) => r.status === 200 && (await r.json()).tools.length > 0, () => false)));
    writeFileSync(at("tc/tsconfig.json"), JSON.stringify({ compilerOptions: { noEmit: true, strict: true, skipLibCheck: true, target: "es2023", module: "esnext", moduleResolution: "bundler", jsx: "react-jsx", lib: ["es2023", "dom", "dom.iterable"], types: ["node"], isolatedModules: true }, files: [at("w/index.ts")] }));
    if (s.declare.by === "ok") s.check = await stage([...CAGE, "--rx", TSC, "--ro", B, "--rf", "/dev/null", "--seccomp", "strict", "--", TSC + "/tsc", "-p", at("tc/tsconfig.json"), "--pretty", "false", "--singleThreaded"], at("tc"), { HOME: at("tc") });
  }
  return { total: now() - t, stages: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { ms: v.ms, peak: v.peak, by: v.by, ...(v.by.startsWith("failed") ? { said: v.said } : {}) }])), ok: s.check?.by === "ok" };
}
const g = new Guard({ back: +(args.back ?? 300), by: "own", act: (args.act ?? "start") as "start" }), WS = ["one", "two", "three"]; let on = true, building = false, k = 0, failed = 0; const lat: number[] = [], late: number[] = [], busy: Proc[] = [];
if (args.apps === "busy") for (let i = 0; i < 4; i++) { const p = await g.start("busy" + i, WS[i % 3]); if (p !== "rate_limited") { busy.push(p); await g.call(p, "fill?shape=rows&mb=4"); } }
const load = busy.map(async (p) => { while (on) { const t = now(); const r = await g.call(p, "read?kb=77&ms=40"); if (!on) break; if (r.startsWith("200")) (building ? late : lat).push(now() - t); else { failed++; if (p.app.dead()) break; } } });
if (args.apps && args.apps !== "none") while (g.size() + 60 < g.ceiling && k < 300) { const got = await Promise.all(Array.from({ length: 3 }, () => g.start("idle" + k, WS[k++ % 3]))); if (got.includes("rate_limited")) break; }
await sleep(1000); if (args.room) while (g.size() + +args.room > g.ceiling) { if (!g.stopOne()) break; await sleep(15); }
await sleep(100); const s0 = { running: g.live().length, own: count.own(), stopped: g.stopped.length }, kills = kernelKills(); console.log("FULL " + JSON.stringify(s0));
let top = 0, topHeld = 0; const see = setInterval(() => { top = Math.max(top, count.own()); topHeld = Math.max(topHeld, count.held()); }, 10);
building = true; const rs = await Promise.all(Array.from({ length: +(args.builds ?? 1) }, (_, i) => build("b" + i, args.bomb === "1" && i === 0))); building = false; clearInterval(see); on = false; await Promise.race([Promise.all(load), sleep(2000)]);
raw({ what: "builds", limit: LIMIT, round: +args.round, builds: +(args.builds ?? 1), files: B, apps: args.apps ?? "none", act: args.act ?? "start", back: +(args.back ?? 300), room: +(args.room ?? 0), bomb: args.bomb === "1", ...s0, ceiling: g.ceiling, top, topHeld, kernel: kernelKills() - kills, stops: g.stopped.length - s0.stopped, appsEndedByKernel: g.procs.filter((p) => p.app.dead() && !p.ended).length, ok: rs.filter((r) => r.ok).length, p50: pct(lat, 50), p99: pct(lat, 99), buildP50: pct(late, 50), buildP99: pct(late, 99), failed, peakFile: rd("/sys/fs/cgroup/memory.peak").trim(), runs: rs });
console.log("DONE"); process.exit(0);
