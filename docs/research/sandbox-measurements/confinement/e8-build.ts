// The build as a confined Bun child: Bun.build under the same Landlock and socket rules, with a time and a memory limit.
import { spawn } from "node:child_process";
import { mkdirSync, cpSync, symlinkSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { CAGE, out, ms, sleep, kb } from "./sbx";
const B = "/tmp/build"; mkdirSync(B + "/out", { recursive: true }); cpSync("/bench/build-src", B + "/src", { recursive: true }); symlinkSync("/deps/node_modules", B + "/node_modules");
mkdirSync("/tmp/p/other", { recursive: true }); writeFileSync("/tmp/p/other/secret.txt", "SECRET-OF-ANOTHER-APP");
const BUN = process.execPath;
const lib64 = existsSync("/lib64") ? ["--rx", "/lib64"] : [];
// "wide" lets the child run any program under /usr; "tight" lets it execute Bun and the system's libraries only
const cage = (extra: string[] = [], tight = true) => [CAGE, "--best", ...(tight ? ["--ro", "/usr", "--rx", "/usr/lib", ...lib64, "--rx", BUN, "--ro", "/bench", "--ro", "/deps"] : ["--rx", "/usr", "--rx", "/lib", ...lib64, "--rx", "/bench", "--rx", "/deps"]), "--rf", "/dev/urandom", "--rf", "/dev/null", "--ro", B, "--self-proc", "--rw", B + "/out", ...extra, "--seccomp", "strict", "--"];
async function build(title: string, entry: string, wrap: string[], env: Record<string, string> = {}, wall = 60_000) {
  rmSync(B + "/out", { recursive: true, force: true }); mkdirSync(B + "/out");
  const argv = [...wrap, BUN, "/bench/build-child.ts", `${B}/src/${entry}`, B + "/out"]; const t0 = performance.now(); let o = "", e = "", peak = 0;
  const c = spawn(argv[0], argv.slice(1), { cwd: B, stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: B + "/out", TMPDIR: B + "/out", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", SUP_PID: String(process.pid), ...env } });
  c.stdout!.on("data", (d) => (o += d)); c.stderr!.on("data", (d) => (e += d)); const h = setInterval(() => { try { peak = Math.max(peak, kb(c.pid!)); } catch {} }, 5);
  const timer = setTimeout(() => c.kill("SIGKILL"), wall);
  const end = await new Promise<string>((done) => c.on("exit", (code, sig) => done(`code=${code} signal=${sig}`))); clearInterval(h); clearTimeout(timer);
  let j: any = null; try { j = JSON.parse(o.trim().split("\n").pop()!); } catch {}
  out(title, `${ms(performance.now() - t0)} wall, peak RSS ${(peak / 1024).toFixed(0)} MB, ${end}${j ? `, build ${j.ok ? "ok" : "FAILED"} in ${j.ms} ms: ${j.out.join(", ")}${j.logs.length ? " | " + j.logs.join(" ; ") : ""}` : " | " + (e || o).trim().split("\n").slice(0, 2).join(" ; ").slice(0, 200)}`);
  return { j, e };
}
await build("small app, nothing applied", "small/index.ts", []);
await build("small app, confined", "small/index.ts", cage());
await build("real library (zapo-js), nothing applied", "zapo/worker.ts", []);
await build("real library (zapo-js), confined", "zapo/worker.ts", cage());
for (const m of [256, 384, 512, 768, 1024, 2048]) await build(`real library, confined, prlimit --data=${m} MB`, "zapo/worker.ts", ["prlimit", `--data=${m * 2 ** 20}`, ...cage()]);
// a hostile source: code that runs during the build
{ const r = await build("a macro in the source, nothing applied", "macro/index.ts", []); const f = B + "/out/index.js"; if (existsSync(f)) console.log("   what it could do: " + (readFileSync(f, "utf8").match(/BUILT = "([^"]*)"/)?.[1] ?? "(macro result not found) " + (r.e || "").slice(0, 200))); rmSync(B + "/src/macro/planted.ts", { force: true }); rmSync("/tmp/p/other/planted", { force: true }); }
{ const r = await build("a macro in the source, confined but free to run programs", "macro/index.ts", cage([], false)); const f = B + "/out/index.js"; if (existsSync(f)) console.log("   what it could do: " + (readFileSync(f, "utf8").match(/BUILT = "([^"]*)"/)?.[1] ?? "?").split(" | ").filter((x) => /program|passwd/.test(x)).join(" | ")); }
{ const r = await build("a macro in the source, confined", "macro/index.ts", cage()); const f = B + "/out/index.js"; if (existsSync(f)) console.log("   what it could do: " + (readFileSync(f, "utf8").match(/BUILT = "([^"]*)"/)?.[1] ?? "(macro result not found) " + (r.e || "").slice(0, 200))); }
await build("a macro that loops, confined, prlimit --cpu=5", "macro/index.ts", ["prlimit", "--cpu=5", ...cage()], { MACRO_MODE: "loop" });
await build("a macro that loops, confined, killed by the supervisor at 3 s", "macro/index.ts", cage(), { MACRO_MODE: "loop" }, 3000);
await build("a macro that eats memory, confined, prlimit --data=2048 MB", "macro/index.ts", ["prlimit", `--data=${2048 * 2 ** 20}`, ...cage()], { MACRO_MODE: "bomb" }, 20_000);
process.exit(0);
