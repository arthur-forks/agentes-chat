import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { createSocket } from "node:dgram";
import { writeFileSync } from "node:fs";
import { kb, pss, mb, ms, med, out, sleep } from "./lib";
const BUN = process.execPath; const env = { ...process.env, HOME: "/tmp", SECRET_TOKEN: "host-secret", NO_COLOR: "1", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/tmp/bun-cache" };
let conns = 0, packets = 0; const srv = createServer((s) => { conns++; s.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok"); }).listen(9911, "127.0.0.1"); const udp = createSocket("udp4"); udp.on("message", () => packets++); udp.bind(9913, "127.0.0.1");
const run = (cmd: string[], t = 30000, e: Record<string, string> = {}) => { const s = performance.now(); const r = spawnSync(cmd[0], cmd.slice(1), { env: { ...env, ...e }, timeout: t, encoding: "utf8" }); return { d: performance.now() - s, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim(), code: r.status, sig: r.signal }; };
const hs: number[] = []; for (let i = 0; i < 15; i++) hs.push(run([BUN, "/bench/guests/hello.js"]).d); out("bun: start, print, exit (median of 15)", ms(med(hs)));
const bs: number[] = []; for (let i = 0; i < 10; i++) bs.push(run([BUN, "/bench/guests/app-bundled.js"]).d); out("bun: bundled app (zod inside) (median of 10)", ms(med(bs)) + " -> " + run([BUN, "/bench/guests/app-bundled.js"]).out);
const ds: number[] = []; for (let i = 0; i < 10; i++) ds.push(run([BUN, "/bench/guests/app-direct.ts"]).d); out("bun: the TypeScript itself with zod from node_modules", ms(med(ds)) + " -> " + run([BUN, "/bench/guests/app-direct.ts"]).out);
{ const p = spawn(BUN, ["/bench/guests/idle.js"], { env, stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => p.stdout!.once("data", r)); await sleep(800); out("bun: one idle process RSS / PSS", mb(kb(p.pid!)) + " / " + mb(pss(p.pid!))); p.kill("SIGKILL"); }
{ const ps = Array.from({ length: 10 }, () => spawn(BUN, ["/bench/guests/idle.js"], { env, stdio: ["ignore", "pipe", "inherit"] })); await Promise.all(ps.map((p) => new Promise((r) => p.stdout!.once("data", r)))); await sleep(1000); out("bun: ten idle processes, PSS each", mb(ps.reduce((a, p) => a + pss(p.pid!), 0) / 10)); ps.forEach((p) => p.kill("SIGKILL")); }
const show = (title: string, r: ReturnType<typeof run>) => { console.log("--- " + title); console.log(r.out || "(no output)"); if (r.err) console.log("stderr: " + r.err.slice(0, 300)); console.log(`exit=${r.code} signal=${r.sig} | host saw ${conns} TCP connections, ${packets} UDP packets so far`); };
show("bun child, nothing applied", run([BUN, "/bench/guests/escape-bun.js"]));
// rlimits
{ const r = run(["prlimit", "--cpu=1", BUN, "/bench/guests/loop.js"]); out("bun: runaway loop under prlimit --cpu=1", `${ms(r.d)} exit=${r.code} signal=${r.sig}`); }
for (const gb of [1, 4, 16]) { const r = run(["prlimit", `--as=${gb * 2 ** 30}`, BUN, "/bench/guests/hello.js"]); out(`bun: start under a ${gb} GB address-space limit`, `exit=${r.code} signal=${r.sig} ${(r.out + " " + r.err).trim().slice(0, 90)}`); }
for (const kind of ["heap", "typed"]) { const r = run(["prlimit", `--as=${16 * 2 ** 30}`, BUN, "/bench/guests/heap.js", kind], 90000); out(`bun: ${kind} bomb under a 16 GB address-space limit`, `${ms(r.d)} exit=${r.code} signal=${r.sig} last: ${r.out.split("\n").pop()} ${r.err.slice(0, 80)}`); }
{ const r = run(["prlimit", "--nproc=0", "--nofile=64", "--fsize=0", BUN, "/bench/guests/escape-bun.js"]); show("bun child under prlimit --nproc=0 --nofile=64 --fsize=0", r); }
// Landlock by the image's own setpriv, before bun starts
const ll = ["setpriv", "--landlock-access", "fs", "--landlock-rule", "path-beneath:execute,read-file,read-dir:/usr", "--landlock-rule", "path-beneath:execute,read-file,read-dir:/lib", "--landlock-rule", "path-beneath:execute,read-file,read-dir:/lib64", "--landlock-rule", "path-beneath:read-file,read-dir:/bench", "--landlock-rule", "path-beneath:read-file:/dev/null"];
{ const t: number[] = []; for (let i = 0; i < 10; i++) t.push(run([...ll, BUN, "/bench/guests/hello.js"]).d); const r = run([...ll, BUN, "/bench/guests/hello.js"]); out("bun under setpriv + Landlock: start, print, exit", ms(med(t)) + " -> " + (r.out || r.err.slice(0, 200))); }
show("bun child under setpriv Landlock (files only)", run([...ll, BUN, "/bench/guests/escape-bun.js"]));
// seccomp filter from a file: socket(AF_INET|AF_INET6) answers EPERM
{ const f = [[0x20, 0, 0, 4], [0x15, 1, 0, 0xc000003e], [0x06, 0, 0, 0x80000000], [0x20, 0, 0, 0], [0x15, 0, 4, 41], [0x20, 0, 0, 16], [0x15, 1, 0, 2], [0x15, 0, 1, 10], [0x06, 0, 0, 0x00050001], [0x06, 0, 0, 0x7fff0000]];
  const buf = Buffer.alloc(f.length * 8); f.forEach(([c, jt, jf, k], i) => { buf.writeUInt16LE(c, i * 8); buf.writeUInt8(jt, i * 8 + 2); buf.writeUInt8(jf, i * 8 + 3); buf.writeUInt32LE(k >>> 0, i * 8 + 4); }); writeFileSync("/tmp/no-inet.bpf", buf);
  show("bun child under setpriv Landlock + a seccomp filter that refuses internet sockets", run([...ll, "--seccomp-filter", "/tmp/no-inet.bpf", BUN, "/bench/guests/escape-bun.js"])); }
// Landlock applied by the child itself through bun:ffi
show("bun child restricting itself with Landlock through bun:ffi (calling thread)", run([BUN, "/bench/guests/escape-bun.js"], 30000, { SELF_LANDLOCK: "thread" }));
show("bun child restricting itself with Landlock through bun:ffi (all threads)", run([BUN, "/bench/guests/escape-bun.js"], 30000, { SELF_LANDLOCK: "tsync" }));
srv.close(); udp.close(); process.exit(0);
