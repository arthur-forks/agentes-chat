import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { kb, pss, mb, ms, med, out, sleep } from "./lib";
const DENO = "/bench/node_modules/@deno/linux-x64-glibc/deno";
const env = { DENO_DIR: "/tmp/deno", DENO_NO_UPDATE_CHECK: "1", NO_COLOR: "1", HOME: "/tmp", SECRET_TOKEN: "host-secret", PATH: process.env.PATH! };
let conns = 0; const srv = createServer((s) => { conns++; s.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"); }).listen(9911, "127.0.0.1");
const run = (args: string[], t = 20000) => { const s = performance.now(); const r = spawnSync(DENO, ["run", "--no-prompt", ...args], { env, timeout: t, encoding: "utf8" }); return { d: performance.now() - s, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim(), code: r.status, sig: r.signal }; };
const first = run(["/bench/guests/hello.js"]); out("deno: very first run (empty cache)", ms(first.d) + " -> " + first.out + " " + first.err.slice(0, 80));
const hs: number[] = []; for (let i = 0; i < 15; i++) hs.push(run(["/bench/guests/hello.js"]).d); out("deno: start, print, exit (median of 15)", ms(med(hs)));
const b1 = run(["/bench/guests/app-bundled.js"]); out("deno: bundled app (zod inside), first run", ms(b1.d) + " -> " + (b1.out || b1.err.slice(0, 200)));
const bs: number[] = []; for (let i = 0; i < 10; i++) bs.push(run(["/bench/guests/app-bundled.js"]).d); out("deno: bundled app, later runs (median of 10)", ms(med(bs)));
const d1 = run(["/bench/guests/app-direct.ts"]); out("deno: the TypeScript itself with zod from node_modules, first", ms(d1.d) + " -> " + (d1.out || d1.err.slice(0, 300)));
const ds: number[] = []; for (let i = 0; i < 5; i++) ds.push(run(["/bench/guests/app-direct.ts"]).d); out("deno: the TypeScript itself, later runs (median of 5)", ms(med(ds)));
// idle memory
{ const p = spawn(DENO, ["run", "--no-prompt", "/bench/guests/idle.js"], { env, stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => p.stdout!.once("data", r)); await sleep(800); out("deno: one idle process RSS / PSS", mb(kb(p.pid!)) + " / " + mb(pss(p.pid!))); p.kill("SIGKILL"); }
{ const ps = Array.from({ length: 10 }, () => spawn(DENO, ["run", "--no-prompt", "/bench/guests/idle.js"], { env, stdio: ["ignore", "pipe", "inherit"] })); await Promise.all(ps.map((p) => new Promise((r) => p.stdout!.once("data", r)))); await sleep(1000); out("deno: ten idle processes, PSS each (shared pages split)", mb(ps.reduce((a, p) => a + pss(p.pid!), 0) / 10)); ps.forEach((p) => p.kill("SIGKILL")); }
// permissions
console.log("--- deno with no permission flag, what the code can do:"); console.log(run(["/bench/guests/escape-deno.js"]).out); out("connections the host's port actually saw", String(conns));
// runaway loop
{ const p = spawn(DENO, ["run", "--no-prompt", "/bench/guests/loop.js"], { env, stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => p.stdout!.once("data", r)); await sleep(500); const t = performance.now(); p.kill("SIGKILL"); await new Promise((r) => p.once("exit", r)); out("deno: runaway loop, killed from outside in", ms(performance.now() - t)); }
// memory
for (const kind of ["heap", "typed"]) { const r = run(["--v8-flags=--max-old-space-size=64", "/bench/guests/heap.js", kind], 60000); out(`deno: ${kind} bomb with a 64 MB V8 heap flag`, `${ms(r.d)} exit=${r.code} signal=${r.sig} last line: ${r.out.split("\n").pop()} ${r.err.split("\n").find((l) => /heap|memory|fatal/i.test(l))?.slice(0, 80) ?? ""}`); }
{ const r = spawnSync("sh", ["-c", `ulimit -v 2097152; exec ${DENO} run --no-prompt /bench/guests/hello.js`], { env, encoding: "utf8", timeout: 20000 }); out("deno: start under a 2 GB address-space limit", `exit=${r.status} ${(r.stdout + r.stderr).trim().slice(0, 120)}`); }
{ const r = spawnSync("sh", ["-c", `ulimit -t 1; exec ${DENO} run --no-prompt /bench/guests/loop.js`], { env, encoding: "utf8", timeout: 20000 }); out("deno: runaway loop under a 1 s CPU limit (ulimit -t)", `exit=${r.status} signal=${r.signal}`); }
srv.close(); process.exit(0);
