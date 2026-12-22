// ../guards-together/stages.ts with two things changed: a stage says when it ended, and a build's folder is taken away without holding up the supervisor, whose
// 50 ms reading and every call beside it stood still for 0.5 to 0.7 s before.
// One build's four stages (install, bundle, read the Declaration, type check), each a confined process, after
// ../guards/g3-builds.ts. A stage is ended past `cap` MB of RSS: 1.5 GiB, or what the container has free as the stage starts
// if that is less (floor=1: or 900 MB, if that is more). Change, off unless named: live=<MB>, what is free is read again every 50 ms, less this much.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { rss, now, sleep, count, LIMIT, W, LIBS } from "./lib";
import type { Sup } from "./sup";
const MIRROR = process.env.MIRROR, PORT = "4873", B = "/disk/b", CAGE = ["/t/bin/cage", "--best", "--more"], BUN = process.execPath, STAGE_CAP = 1536, bunDir = "/app/node_modules/.bun";
const pick = (p: string) => readdirSync(bunDir).filter((d) => d.startsWith(p)).sort().pop()!; let tsc = "";
export function prepare() {
  tsc = `${bunDir}/${pick("@typescript+typescript-linux-")}/node_modules/@typescript/typescript-linux-${process.arch === "arm64" ? "arm64" : "x64"}/lib`;
  rmSync(B, { recursive: true, force: true }); mkdirSync(B + "/node_modules/@types", { recursive: true }); mkdirSync(B + "/home"); cpSync("/build/platform/@agenteschat", B + "/node_modules/@agenteschat", { recursive: true });
  for (const [from, names] of [[pick("@types+react@"), ["@types/react", "csstype"]], [pick("@types+node@"), ["@types/node", "undici-types"]]] as const) for (const n of names) cpSync(`${bunDir}/${from}/node_modules/${n}`, `${B}/node_modules/${n}`, { recursive: true, dereference: true });
}
type Stage = { ms: number; peak: number; by: string; said: string };
async function stage(s: Sup, live: number, argv: string[], cwd: string, env: Record<string, string>, until?: () => Promise<boolean>): Promise<Stage> {
  const t = now(), cap0 = Math.min(STAGE_CAP, Math.max(s.o.floor ? 900 : 0, LIMIT - count.held())), p = Bun.spawn(argv, { cwd, env: { PATH: "/usr/bin:/bin", ...env }, stdout: "pipe", stderr: "pipe", stdin: "ignore" }); let peak = 0, watched = 0, finished = false; s.buildPids.add(p.pid);
  const see = setInterval(() => { peak = Math.max(peak, rss(p.pid)); }, 10), w = setInterval(() => { const r = rss(p.pid), cap = live ? Math.min(STAGE_CAP, r + LIMIT - count.held() - live) : cap0; if (r > cap && !watched) { watched = r; p.kill("SIGKILL"); } }, 50);
  const texts = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (until) { while (p.exitCode === null && !p.signalCode && !(finished = await until())) await sleep(3); if (finished) p.kill("SIGKILL"); }
  await p.exited; s.buildPids.delete(p.pid); s.stageEnded = now(); const ms = now() - t; clearInterval(see); clearInterval(w); const said = (await texts).join("\n").trim().slice(-300);
  return { ms, peak, by: watched ? "watch" : finished || p.exitCode === 0 ? "ok" : p.signalCode === "SIGKILL" ? "kernel" : "failed " + (p.signalCode ?? p.exitCode), said };
}
// app: huge (googleapis, 199 MB of packages, a 27 MB bundle) or small (one small library). bomb: the bundle stage runs a macro that fills memory
export async function build(s: Sup, name: string, app: "huge" | "small", o: { bomb?: boolean; live?: number } = {}) {
  const at = (x: string) => `${B}/${name}/${x}`, run = (a: string[], c: string, e: Record<string, string>, u?: () => Promise<boolean>) => stage(s, o.live ?? 0, a, c, e, u); for (const x of ["w", "cache/tmp", "out", "run", "tc"]) mkdirSync(at(x), { recursive: true });
  cpSync(`/build/apps/${app}/index.ts`, at("w/index.ts")); const lock = `/lock/${app === "huge" ? "huge" : "small"}`; cpSync(lock + "/package.json", at("w/package.json")); if (existsSync(lock + "/bun.lock")) cpSync(lock + "/bun.lock", at("w/bun.lock"));
  writeFileSync(at("w/bunfig.toml"), `[install]\nregistry = "http://${MIRROR}:${PORT}/"\n`);
  if (o.bomb) { writeFileSync(at("w/macro.ts"), "export function eat() { const kept = []; for (let i = 0; i < 1024; i++) kept.push(new Uint8Array(16 * 2 ** 20).fill(1)); return kept.length; }\n"); writeFileSync(at("w/index.ts"), `import { eat } from "./macro.ts" with { type: "macro" };\nexport const eaten = eat();\n` + readFileSync(at("w/index.ts"), "utf8")); }
  const env = { HOME: B + "/home", TMPDIR: at("cache/tmp"), BUN_INSTALL_CACHE_DIR: at("cache"), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", DO_NOT_TRACK: "1" }, t = now(), st: Record<string, Stage> = {};
  st.install = await run([...CAGE, "--rx", BUN, ...LIBS, "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B + "/home", "--self-proc", "--rwd", at("w"), "--rwd", at("cache"), "--tcp", PORT, "--seccomp", "tcp", "--", BUN, "install", "--no-progress", "--ignore-scripts", ...(existsSync(at("w/bun.lock")) ? ["--frozen-lockfile"] : [])], at("w"), env);
  if (st.install.by === "ok") st.bundle = await run([...CAGE, "--rx", BUN, ...LIBS, "--ro", "/build", "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B, "--self-proc", "--rw", at("out"), "--seccomp", "strict", "--", BUN, "/build/stage-bundle.ts", at("w"), at("out")], at("out"), { HOME: at("out"), TMPDIR: at("out"), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  if (st.bundle?.by === "ok") {
    cpSync(at("out/server.js"), at("run/server.js"));
    writeFileSync(at("run/config.capnp"), `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app) ], sockets = [ (name = "http", address = "unix:${at("run/app.sock")}", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "server.js", esModule = embed "server.js") ], compatibilityDate = "2026-11-01" );\n`);
    st.declare = await run([...CAGE, ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", at("run"), "--seccomp", "strict", "--", W, "serve", at("run/config.capnp")], at("run"), {}, async () => existsSync(at("run/app.sock")) && (await fetch("http://app/__declaration", { unix: at("run/app.sock") } as RequestInit).then(async (r) => r.status === 200 && (await r.json()).tools.length > 0, () => false)));
    writeFileSync(at("tc/tsconfig.json"), JSON.stringify({ compilerOptions: { noEmit: true, strict: true, skipLibCheck: true, target: "es2023", module: "esnext", moduleResolution: "bundler", jsx: "react-jsx", lib: ["es2023", "dom", "dom.iterable"], types: ["node"], isolatedModules: true }, files: [at("w/index.ts")] }));
    if (st.declare.by === "ok") st.check = await run([...CAGE, "--rx", tsc, "--ro", B, "--rf", "/dev/null", "--seccomp", "strict", "--", tsc + "/tsc", "-p", at("tc/tsconfig.json"), "--pretty", "false", "--singleThreaded"], at("tc"), { HOME: at("tc") });
  }
  await rm(`${B}/${name}`, { recursive: true, force: true });
  const bad = Object.entries(st).find(([, v]) => v.by !== "ok"); return { ok: st.check?.by === "ok", ended: bad ? `${bad[0]}: ${bad[1].by}` : "ok", ms: now() - t, peak: Math.max(...Object.values(st).map((v) => v.peak)), peaks: Object.fromEntries(Object.entries(st).map(([k, v]) => [k, v.peak])), said: bad?.[1].by.startsWith("failed") ? bad[1].said : "" };
}
