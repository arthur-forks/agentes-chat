// Runs an app's build stage by stage, each as a confined child, in the product's image, and prints what each
// cost. It stands where the App sandbox's supervisor would: unconfined itself, on a network that reaches only the
// mirror. Usage (inside the container): bun /bench/driver.ts
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const MIRROR_HOST = process.env.MIRROR_HOST ?? "172.31.250.2", MIRROR_PORT = process.env.MIRROR_PORT ?? "4873";
const MIRROR = `http://${MIRROR_HOST}:${MIRROR_PORT}`;
const ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";
const CAGE = `/bench/bin/cage-${ARCH}`, PEAK = `/bench/bin/peak-${ARCH}`, BUN = process.execPath;
const WORKERD = `/deps/node_modules/@cloudflare/workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}/bin/workerd`;
const B = "/tmp/b";
const LIB = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
const only = (process.env.ONLY ?? "").split(",").filter(Boolean);
const want = (k: string) => only.length === 0 || only.includes(k);

const say = (k: string, v = "") => console.log(v ? k.padEnd(62) + " " + v : k);
const head = (t: string) => console.log("\n## " + t);
const mbs = (bytes: number) => (bytes / 2 ** 20).toFixed(bytes < 2 ** 20 ? 2 : 1) + " MB";
const kbs = (bytes: number) => (bytes / 1024).toFixed(0) + " kB";
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const hwm = (pid: number) => { try { const m = readFileSync(`/proc/${pid}/status`, "utf8").match(/VmHWM:\s+(\d+) kB/); return m ? +m[1] * 1024 : 0; } catch { return 0; } };

type Ran = { ms: number; peak: number; cpu: number; code: number | null; signal: string | null; out: string; err: string };
async function run(argv: string[], o: { cwd?: string; env?: Record<string, string>; wall?: number } = {}): Promise<Ran> {
  const t0 = performance.now();
  // the small "peak" helper is the child's parent, so the high-water mark it reports is the child's own
  const p = Bun.spawn([PEAK, ...argv], { cwd: o.cwd, env: { PATH: "/usr/bin:/bin", ...(o.env ?? {}) }, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const timer = setTimeout(() => p.kill("SIGTERM"), o.wall ?? 300_000);
  const [out, raw, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  const m = raw.match(/\nPEAK_KB=(\d+) USER_MS=(\d+) SYS_MS=(\d+)\n$/);
  return { ms: performance.now() - t0, peak: m ? +m[1] * 1024 : 0, cpu: m ? +m[2] + +m[3] : 0, code, signal: p.signalCode ?? null, out, err: m ? raw.slice(0, m.index) : raw };
}
const cost = (r: Ran) => `${r.ms.toFixed(0)} ms, ${r.cpu.toFixed(0)} ms of CPU, peak ${mbs(r.peak)}${r.code === 0 ? "" : `, ended code=${r.code} signal=${r.signal}`}`;
const last = (s: string, n = 2) => s.trim().split("\n").filter(Boolean).slice(-n).join(" | ").replace(/\x1b\[[0-9;]*m/g, "").slice(0, 300);

function walk(dir: string, f: (path: string, size: number) => void) {
  for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p, f); else if (e.isFile()) f(p, lstatSync(p).size); }
}
function tree(dir: string) {
  let files = 0, bytes = 0, addons = 0, gyp = 0; const h = createHash("sha256"); const list: string[] = [];
  if (!existsSync(dir)) return { files, bytes, addons, gyp, hash: "none", packages: 0, withScripts: [] as string[] };
  walk(dir, (p, size) => { if (p.includes("/.bin/") || p.includes("/.cache/")) return; files++; bytes += size; if (p.endsWith(".node")) addons++; if (p.endsWith("binding.gyp")) gyp++; list.push(p.slice(dir.length) + ":" + createHash("sha1").update(readFileSync(p)).digest("hex")); });
  for (const l of list.sort()) h.update(l);
  let packages = 0; const withScripts: string[] = [];
  const pkgs = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (!e.isDirectory() || e.name.startsWith(".")) continue; if (e.name.startsWith("@")) { pkgs(join(d, e.name)); continue; } const pj = join(d, e.name, "package.json"); if (!existsSync(pj)) continue; packages++; try { const j = JSON.parse(readFileSync(pj, "utf8")); if (j.scripts && ["preinstall", "install", "postinstall"].some((k) => j.scripts[k])) withScripts.push(j.name); } catch {} if (existsSync(join(d, e.name, "node_modules"))) pkgs(join(d, e.name, "node_modules")); } };
  pkgs(dir);
  return { files, bytes, addons, gyp, hash: h.digest("hex").slice(0, 16), packages, withScripts };
}
const mirror = async (path: string) => (await fetch(MIRROR + path)).text();

// ---- what the platform lays down once: the authoring package, the kit's types, React's and Node's types
mkdirSync(B + "/node_modules/@types", { recursive: true }); mkdirSync(B + "/home", { recursive: true });
cpSync("/bench/platform/@agenteschat", B + "/node_modules/@agenteschat", { recursive: true });
const bunDir = "/app/node_modules/.bun";
const pick = (prefix: string) => readdirSync(bunDir).filter((d) => d.startsWith(prefix)).sort().pop()!;
for (const [from, names] of [[pick("@types+react@"), ["@types/react", "csstype"]], [pick("@types+node@"), ["@types/node", "undici-types"]]] as const)
  for (const n of names) cpSync(`${bunDir}/${from}/node_modules/${n}`, `${B}/node_modules/${n}`, { recursive: true, dereference: true });
const TSC_LIB = `${bunDir}/${pick("@typescript+typescript-linux-")}/node_modules/@typescript/typescript-linux-${process.arch === "arm64" ? "arm64" : "x64"}/lib`;

head("Where this ran");
say("kernel, CPUs, Bun", `${(await run(["uname", "-r"])).out.trim()}, ${navigator.hardwareConcurrency}, ${Bun.version}`);
say("TypeScript in the image", (await run([TSC_LIB + "/tsc", "--version"])).out.trim() + ` (native compiler, ${TSC_LIB.replace(bunDir, "node_modules/.bun")})`);
say("workerd", (await run([WORKERD, "--version"])).out.trim());
say("platform types laid down", `React ${pick("@types+react@").split("@").pop()}, Node ${pick("@types+node@").split("@").pop()}`);

// ---- the stages
const dirs = (app: string) => ({ w: `${B}/${app}/w`, cache: `${B}/${app}/cache`, out: `${B}/${app}/out`, run: `${B}/${app}/run`, tc: `${B}/${app}/tc` });
function lay(app: string) {
  const d = dirs(app); rmSync(`${B}/${app}`, { recursive: true, force: true });
  for (const x of Object.values(d)) mkdirSync(x, { recursive: true }); mkdirSync(d.cache + "/tmp");
  cpSync(`/bench/apps/${app}`, d.w, { recursive: true });
  // the server writes the installer's settings; whatever the source brought under these names is replaced
  writeFileSync(d.w + "/bunfig.toml", `[install]\nregistry = "${MIRROR}/"\n`); rmSync(d.w + "/.npmrc", { force: true });
  return d;
}
const installCage = (d: ReturnType<typeof dirs>, o: { net?: boolean } = {}) => [CAGE, "--best", "--rx", BUN, ...LIB, "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B + "/home", "--self-proc", "--rwd", d.w, "--rwd", d.cache, ...(o.net === false ? [] : ["--tcp", MIRROR_PORT]), "--seccomp", o.net === false ? "strict" : "tcp", "--"];
const installEnv = (d: ReturnType<typeof dirs>) => ({ HOME: B + "/home", TMPDIR: d.cache + "/tmp", BUN_INSTALL_CACHE_DIR: d.cache, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", DO_NOT_TRACK: "1" });
const install = (d: ReturnType<typeof dirs>, flags: string[], wrap: string[] = [], o: { net?: boolean; open?: boolean } = {}) =>
  run([...wrap, ...(o.open ? [] : installCage(d, o)), BUN, "install", "--no-progress", ...flags], { cwd: d.w, env: installEnv(d) });
const buildCage = (d: ReturnType<typeof dirs>) => [CAGE, "--best", "--rx", BUN, ...LIB, "--ro", "/bench", "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B, "--self-proc", "--rw", d.out, "--seccomp", "strict", "--"];
const bundle = (d: ReturnType<typeof dirs>, wrap: string[] = []) => run([...wrap, ...buildCage(d), BUN, "/bench/stage-bundle.ts", d.w, d.out], { cwd: d.out, env: { HOME: d.out, TMPDIR: d.out, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...(process.env.NO_REQUIRE_BRIDGE ? { NO_REQUIRE_BRIDGE: "1" } : {}) } });
const tsconfig = (d: ReturnType<typeof dirs>) => writeFileSync(d.tc + "/tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true, strict: true, skipLibCheck: true, target: "es2023", module: "esnext", moduleResolution: "bundler", jsx: "react-jsx", lib: ["es2023", "dom", "dom.iterable"], types: ["node"], isolatedModules: true, noUncheckedIndexedAccess: false }, files: ["index.ts", "page.tsx"].filter((f) => existsSync(`${d.w}/${f}`)).map((f) => `${d.w}/${f}`) }));
const tscCage = () => [CAGE, "--best", "--rx", TSC_LIB, "--ro", B, "--rf", "/dev/null", "--seccomp", "strict", "--"];
const typecheck = (d: ReturnType<typeof dirs>, flags: string[] = [], wrap: string[] = []) => run([...wrap, ...tscCage(), TSC_LIB + "/tsc", "-p", d.tc + "/tsconfig.json", "--pretty", "false", ...flags], { cwd: d.tc, env: { HOME: d.tc } });
async function declare(d: ReturnType<typeof dirs>) {
  cpSync(d.out + "/server.js", d.run + "/server.js"); rmSync(d.run + "/app.sock", { force: true });
  writeFileSync(d.run + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app) ], sockets = [ (name = "http", address = "unix:${d.run}/app.sock", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "server.js", esModule = embed "server.js") ], compatibilityDate = "2026-11-01" );\n`);
  const t0 = performance.now();
  const p = Bun.spawn([CAGE, "--best", ...LIB, "--rx", "/deps/node_modules/@cloudflare", "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d.run, "--seccomp", "strict", "--", WORKERD, "serve", d.run + "/config.capnp"], { cwd: d.run, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  let body = "", status = 0;
  for (let i = 0; i < 2000 && p.exitCode === null; i++) {
    if (existsSync(d.run + "/app.sock")) { try { const r = await fetch("http://app/__declaration", { unix: d.run + "/app.sock" } as RequestInit); status = r.status; body = await r.text(); break; } catch {} }
    await Bun.sleep(3);
  }
  const ms = performance.now() - t0, peak = hwm(p.pid); p.kill("SIGKILL"); await p.exited;
  const err = await new Response(p.stderr).text();
  return { ms, peak, status, body, err };
}

async function whole(app: string, o: { reps?: number } = {}) {
  head(`App "${app}"`);
  const d = lay(app); const hasPackages = existsSync(d.w + "/package.json");
  if (hasPackages) {
    // 1. the first install: no lockfile, nothing kept anywhere
    await mirror("/-/control/reset");
    const a = await install(d, ["--ignore-scripts"]);
    const st = JSON.parse(await mirror("/-/control/stats")); const t1 = tree(d.w + "/node_modules");
    say("install, first time (resolves, writes the lockfile)", cost(a) + (a.code ? " | " + last(a.err) : ""));
    say("  what the mirror did", `${st.manifests} manifests and ${st.tarballs} tarballs, ${mbs(st.bytesDown)} fetched from the registry (the wait for it is inside the time above)`);
    say("  what was installed", `${t1.packages} packages, ${t1.files} files, ${mbs(t1.bytes)} unpacked; native addons (.node files): ${t1.addons}; binding.gyp: ${t1.gyp}; packages with install scripts: ${t1.withScripts.length ? t1.withScripts.join(", ") : "none"}`);
    const lock = existsSync(d.w + "/bun.lock") ? readFileSync(d.w + "/bun.lock", "utf8") : "";
    say("  the lockfile", lock ? `bun.lock, ${lock.length} bytes, ${(lock.match(/"sha512-/g) ?? []).length} sha512 hashes for ${t1.packages} packages, names a server: ${/https?:\/\//.test(lock) ? "YES " + (lock.match(/https?:\/\/[^"\s]+/) ?? [""])[0] : "no"}` : "MISSING");
    if (process.env.SHOW_LOCK && app === "small") console.log(lock.trimEnd().split("\n").map((l) => "    | " + l).join("\n"));
    // the lockfile as the installer wrote it names the mirror; kept in source it must name no server, so the
    // mirror's address is taken out (an entry with no address means "the configured registry")
    const portable = lock.split(MIRROR + "/").map((part, i) => (i === 0 ? part : part.replace(/^[^"]*/, ""))).join("");
    if (portable !== lock) { writeFileSync(d.w + "/bun.lock", portable); say("  the lockfile, the mirror's address taken out", `${portable.length} bytes, names a server: ${/https?:\/\//.test(portable) ? "YES" : "no"}`); }
    // 2. again from the lockfile alone, with nothing kept on the installer's side
    rmSync(d.w + "/node_modules", { recursive: true, force: true }); rmSync(d.cache, { recursive: true, force: true }); mkdirSync(d.cache + "/tmp", { recursive: true });
    await mirror("/-/control/reset");
    const b = await install(d, ["--ignore-scripts", "--frozen-lockfile"]); const t2 = tree(d.w + "/node_modules");
    const after = existsSync(d.w + "/bun.lock") ? readFileSync(d.w + "/bun.lock", "utf8") : "";
    say("install, from the lockfile (mirror warm)", cost(b) + `; same files as the first time: ${t1.hash === t2.hash ? "yes" : "NO"}; lockfile left as it was: ${after === portable ? "yes" : "NO"}` + (b.code ? " | " + last(b.err + b.out, 3) : ""));
    say("  kept beside it", `download cache ${mbs(tree(d.cache).bytes)}`);
  } else say("install", "no package.json: skipped");
  // 3. the bundle
  const bs: Ran[] = []; for (let i = 0; i < (o.reps ?? 3); i++) bs.push(await bundle(d));
  const bj = (() => { try { return JSON.parse(bs[0].out.trim().split("\n").pop()!); } catch { return null; } })();
  say("bundle (server and page)", `${med(bs.map((x) => x.ms)).toFixed(0)} ms (median of ${bs.length}), ${med(bs.map((x) => x.cpu)).toFixed(0)} ms of CPU, peak ${mbs(Math.max(...bs.map((x) => x.peak)))}`);
  if (!bj) { say("  FAILED", last(bs[0].err + bs[0].out)); return; }
  say("  server bundle", `${bj.server.ok ? "ok" : "FAILED"}, ${kbs(bj.server.bytes)}, Bun.build ${bj.server.ms} ms${bj.server.logs.length ? " | " + bj.server.logs.join(" ; ") : ""}`);
  if (bj.page) say("  page script", `${bj.page.ok ? "ok" : "FAILED"}, ${kbs(bj.page.bytes)} minified, Bun.build ${bj.page.ms} ms${bj.page.logs.length ? " | " + bj.page.logs.join(" ; ") : ""}`);
  say("  imports left out of the bundle", bj.leftOut.length ? bj.leftOut.join(", ") : "none");
  say("  built-ins asked for with require(), bridged", bj.bridged?.length ? bj.bridged.join(", ") : "none");
  // 4. the Declaration
  if (bj.server.ok) {
    const ds = []; for (let i = 0; i < (o.reps ?? 3); i++) ds.push(await declare(d));
    const x = ds[0];
    say("run once and read the Declaration", `${med(ds.map((y) => y.ms)).toFixed(0)} ms from start to answer (median of ${ds.length}), peak ${mbs(Math.max(...ds.map((y) => y.peak)))}, status ${x.status}`);
    if (x.status === 200) { const j = JSON.parse(x.body); say("  it declares", `"${j.name}": ${j.tools.length} tools (${j.tools.map((t: any) => `${t.name}: ${t.kind}${t.input ? "" : ", no schema"}`).join("; ")}), ${j.accounts.length} accounts (${j.accounts.map((a: any) => `${a.name}: ${a.auth}, ${a.hosts.length} hosts`).join("; ")}), listeners [${j.listeners}], schedules [${j.schedules.map((s: any) => s.name)}]`); if (j.description.startsWith("At load")) say("  its description", j.description); if (app === "small") say("  one tool's input, as read back", JSON.stringify(j.tools[0].input)); }
    else { say("  FAILED", (x.err || x.body).trim().split("\n").filter(Boolean).slice(0, 8).join(" | ").replace(/\x1b\[[0-9;]*m/g, "").slice(0, 1400)); const at = /server\.js:(\d+):/.exec(x.err)?.[1]; if (at && process.env.SHOW_FAIL) { const ls = readFileSync(d.out + "/server.js", "utf8").split("\n"); for (let k = Math.max(0, +at - 9); k < +at + 1; k++) console.log("    | " + (k + 1) + ": " + ls[k]!.slice(0, 220)); } }
  }
  // 5. the type check
  tsconfig(d);
  const ts: Ran[] = []; for (let i = 0; i < (o.reps ?? 3); i++) ts.push(await typecheck(d, ["--extendedDiagnostics"]));
  const files = (ts[0].out.match(/Files:\s+(\d+)/) ?? [])[1], lines = (ts[0].out.match(/Lines:\s+(\d+)/) ?? [])[1];
  say("type check (TypeScript 7, packages' own types not checked)", `${med(ts.map((x) => x.ms)).toFixed(0)} ms (median of ${ts.length}), ${med(ts.map((x) => x.cpu)).toFixed(0)} ms of CPU, peak ${mbs(Math.max(...ts.map((x) => x.peak)))}, exit ${ts[0].code}${files ? `, ${files} files, ${lines} lines read` : ""}`);
  const errs = ts[0].out.split("\n").filter((l) => /error TS\d+/.test(l)); if (errs.length) say("  errors", `${errs.length}: ` + errs.slice(0, 3).join(" | ").slice(0, 400));
  const one = await typecheck(d, ["--singleThreaded"]);
  say("  the same on one thread", cost(one));
  return d;
}

if (want("net")) {
  head("What the install process can reach");
  const d = lay("small");
  writeFileSync(d.w + "/probe.ts", readFileSync("/bench/probe-net.ts"));
  const p = (o: { net?: boolean }) => run([...installCage(d, o), BUN, d.w + "/probe.ts", MIRROR_HOST, MIRROR_PORT], { cwd: d.w, env: installEnv(d) });
  const a = await p({}); say("confined for an install", a.code === 0 ? a.out.trim() : last(a.err));
  const b = await p({ net: false }); say("confined as a build (no network at all)", b.code === 0 ? b.out.trim() : last(b.err));
  const c = await run([BUN, d.w + "/probe.ts", MIRROR_HOST, MIRROR_PORT], { cwd: d.w, env: installEnv(d) }); say("not confined (this container's own network)", c.code === 0 ? c.out.trim() : last(c.err));
}

for (const app of ["small", "large", "deep", "huge"]) if (want(app)) await whole(app);
if (want("typo")) await whole("typo", { reps: 1 });
if (want("eager")) await whole("eager", { reps: 1 });

if (want("hostile")) {
  head("Install: what is refused");
  const fresh = (pkg: object, extraBunfig = "") => { const d = lay("small"); rmSync(d.w + "/index.ts"); rmSync(d.w + "/page.tsx"); writeFileSync(d.w + "/package.json", JSON.stringify(pkg)); if (extraBunfig) writeFileSync(d.w + "/bunfig.toml", readFileSync(d.w + "/bunfig.toml", "utf8") + extraBunfig); return d; };
  const ranScript = (d: ReturnType<typeof dirs>) => (existsSync(d.w + "/SCRIPT_RAN") ? "RAN: " + readFileSync(d.w + "/SCRIPT_RAN", "utf8").trim().split("\n").join(",") : "did not run");
  const marker = { name: "x", private: true, dependencies: { "install-marker": "1.0.0" }, trustedDependencies: ["install-marker"] };
  { const d = fresh(marker); const r = await install(d, [], [], { open: true }); say("a package with install scripts, trusted by the app: not confined, scripts allowed", `install code ${r.code}; its scripts ${ranScript(d)}  (the control: the test can see a script run)`); }
  { const d = fresh(marker); const r = await install(d, ["--ignore-scripts"], [], { open: true }); say("the same, not confined, --ignore-scripts", `install code ${r.code}; its scripts ${ranScript(d)}; installed: ${existsSync(d.w + "/node_modules/install-marker/index.js")}`); }
  { const d = fresh(marker); const r = await install(d, ["--ignore-scripts"]); say("the same, confined, --ignore-scripts", `install code ${r.code}; its scripts ${ranScript(d)}; installed: ${existsSync(d.w + "/node_modules/install-marker/index.js")}`); }
  { const d = fresh(marker); const r = await install(d, []); say("the same, confined, scripts allowed (the flag forgotten)", `install code ${r.code}; its scripts ${ranScript(d)} | ${last(r.err + r.out, 3)}`); }
  { const d = fresh({ name: "x", private: true, scripts: { preinstall: 'echo own-preinstall >> "$INIT_CWD/SCRIPT_RAN"', postinstall: 'echo own-postinstall >> "$INIT_CWD/SCRIPT_RAN"' }, dependencies: { zod: "^4.1.0" } }); const r = await install(d, ["--ignore-scripts"]); say("the app's own install scripts, confined, --ignore-scripts", `install code ${r.code}; its scripts ${ranScript(d)}`); }
  for (const [what, dep] of [["a tarball address", "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz"], ["a GitHub repository", "github:lodash/lodash"], ["a git address", "git+https://github.com/lodash/lodash.git"], ["a folder on the server", "file:/app/packages/config"], ["a file link", "link:/app/packages/config"]] as const) {
    const d = fresh({ name: "x", private: true, dependencies: { thing: dep } }); const r = await install(d, ["--ignore-scripts"]);
    say(`a dependency that is ${what}`, `install code ${r.code}; installed: ${existsSync(d.w + "/node_modules/thing")} | ${last(r.err + r.out, 2)}`);
  }
  for (const [what, dep, v] of [["ships a prebuilt native addon (sharp)", "sharp", "^0.34.0"], ["compiles one on install (bcrypt)", "bcrypt", "^6.0.0"]] as const) {
    const d = fresh({ name: "x", private: true, dependencies: { [dep]: v } }); const r = await install(d, ["--ignore-scripts"]); const t = tree(d.w + "/node_modules");
    say(`a package that ${what}`, `install code ${r.code}; ${t.packages} packages, ${mbs(t.bytes)}; native addons (.node files): ${t.addons}; binding.gyp: ${t.gyp}; packages with install scripts: ${t.withScripts.join(", ") || "none"}${r.code ? " | " + last(r.err + r.out, 2) : ""}`);
  }
  { // a lockfile from the source that sends the installer elsewhere
    const d = lay("small"); await install(d, ["--ignore-scripts"]);
    const lock = readFileSync(d.w + "/bun.lock", "utf8"); const moved = lock.replace(/"http:\/\/[^"]*zod[^"]*"/, '"https://example.org/zod-4.6.7.tgz"');
    writeFileSync(d.w + "/bun.lock", moved); rmSync(d.w + "/node_modules", { recursive: true, force: true }); rmSync(d.cache, { recursive: true, force: true }); mkdirSync(d.cache + "/tmp", { recursive: true });
    const r = await install(d, ["--ignore-scripts", "--frozen-lockfile"]);
    say("a lockfile that names another server for a package", `changed: ${moved !== lock}; install code ${r.code}; installed: ${existsSync(d.w + "/node_modules/zod/package.json")} | ${last(r.err + r.out, 2)}`);
  }
  { // a tarball that is not what the lockfile says
    const d = lay("small"); const a = await install(d, ["--ignore-scripts"]);
    rmSync(d.w + "/node_modules", { recursive: true, force: true }); rmSync(d.cache, { recursive: true, force: true }); mkdirSync(d.cache + "/tmp", { recursive: true });
    await mirror("/-/control/reset?tamper=zod");
    const r = await install(d, ["--ignore-scripts", "--frozen-lockfile"]); await mirror("/-/control/reset");
    say("a tarball with one bit changed, installing from the lockfile", `first install code ${a.code}; this one code ${r.code}; installed: ${existsSync(d.w + "/node_modules/zod/package.json")} | ${last(r.err + r.out, 2)}`);
  }
  { // with no network at all
    const d = lay("small"); const r = await install(d, ["--ignore-scripts"], [], { net: false });
    say("an install confined as a build is (no network)", `code ${r.code} in ${r.ms.toFixed(0)} ms | ${last(r.err + r.out, 2)}`);
  }
}

if (want("limits")) {
  head("Under a memory limit (prlimit --data), per stage");
  for (const app of ["large", "deep", "huge"]) {
    const d = dirs(app); if (!existsSync(d.w + "/node_modules")) continue;
    for (const m of [128, 256, 512, 768, 1024, 2048]) {
      const lim = ["prlimit", `--data=${m * 2 ** 20}`];
      rmSync(d.w + "/node_modules", { recursive: true, force: true }); rmSync(d.cache, { recursive: true, force: true }); mkdirSync(d.cache + "/tmp", { recursive: true });
      const i = await install(d, ["--ignore-scripts", "--frozen-lockfile"], lim);
      const b = await bundle(d, lim); const t = await typecheck(d, [], lim);
      const ok = (r: Ran) => (r.code === 0 ? `ok ${r.ms.toFixed(0)} ms` : `FAILED code=${r.code} signal=${r.signal}`);
      say(`"${app}" under ${m} MB`, `install ${ok(i)}; bundle ${ok(b)}; type check ${ok(t)}`);
    }
    rmSync(d.w + "/node_modules", { recursive: true, force: true }); await install(d, ["--ignore-scripts", "--frozen-lockfile"]);
  }
  head("A bundle that tries to leave during the build");
  const d = lay("small"); await install(d, ["--ignore-scripts"]);
  writeFileSync(B + "/small/w/macro.ts", `export async function peek() { const out: string[] = []; try { const r = await fetch("${MIRROR}/zod"); out.push("mirror answered " + r.status); } catch (e) { out.push("mirror refused: " + String(e).slice(0, 60)); } try { out.push("env keys: " + Object.keys(process.env).length); } catch {} try { out.push("read /app/.env.example: " + (await Bun.file("/app/.env.example").text()).length + " bytes"); } catch (e) { out.push("server files refused"); } return out.join("; "); }\n`);
  const keep = readFileSync(B + "/small/w/index.ts", "utf8");
  writeFileSync(B + "/small/w/index.ts", `import { peek } from "./macro.ts" with { type: "macro" };\nconst BUILT = peek();\n` + keep.replace('description: "Short notes a team keeps and searches."', "description: BUILT"));
  const r = await bundle(d); const js = existsSync(d.out + "/server.js") ? readFileSync(d.out + "/server.js", "utf8") : "";
  say("a macro in the source, run by the bundler", `${(js.match(/BUILT = "([^"]*)"/) ?? [, "(no result) " + last(r.err + r.out)])[1]}`);
  const dec = await declare(d); if (dec.status === 200) say("  and what the built app then declares as its description", JSON.parse(dec.body).description);
  writeFileSync(B + "/small/w/index.ts", keep);
}
process.exit(0);
