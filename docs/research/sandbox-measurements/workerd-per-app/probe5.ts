import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { sleep, out } from "./lib";
const W = "/bench/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const D = "/tmp/p"; mkdirSync(D, { recursive: true }); copyFileSync("/bench/zapo/worker.js", D + "/app.js");
const seen: string[] = []; const t0 = performance.now();
Bun.serve({ unix: D + "/out.sock", fetch(req, server) { seen.push(`${req.method} ${req.url} upgrade=${req.headers.get("upgrade")} proto=${req.headers.get("x-forwarded-proto")} origin=${req.headers.get("origin")} ua=${(req.headers.get("user-agent") || "").slice(0, 60)}`); if (server.upgrade(req)) return; return new Response("no", { status: 404 }); },
  websocket: { message(ws, m) { const b = typeof m === "string" ? Buffer.from(m) : Buffer.from(m as Uint8Array); seen.push(`frame of ${b.length} bytes, starts ${b.subarray(0, 8).toString("hex")}`); }, close(ws, code) { seen.push("closed by app, code " + code); } } });
{ const f = [[0x20, 0, 0, 4], [0x15, 1, 0, 0xc000003e], [0x06, 0, 0, 0x80000000], [0x20, 0, 0, 0], [0x15, 0, 4, 41], [0x20, 0, 0, 16], [0x15, 1, 0, 2], [0x15, 0, 1, 10], [0x06, 0, 0, 0x00050001], [0x06, 0, 0, 0x7fff0000]];
  const buf = Buffer.alloc(f.length * 8); f.forEach(([c, jt, jf, k], i) => { buf.writeUInt16LE(c, i * 8); buf.writeUInt8(jt, i * 8 + 2); buf.writeUInt8(jf, i * 8 + 3); buf.writeUInt32LE(k >>> 0, i * 8 + 4); }); writeFileSync("/tmp/no-inet.bpf", buf); }
writeFileSync(D + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${D}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${D}/app.sock", http = (), service = "app") ],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
`);
const LL = ["--landlock-access", "fs", ...["execute,read-file,read-dir:/usr", "execute,read-file,read-dir:/lib", "execute,read-file,read-dir:/lib64", "execute,read-file,read-dir:/bench", "read-file,read-dir:/proc", "read-file:/dev/urandom", "read-file,read-dir:/etc/ssl", "read-file,read-dir,make-sock,remove-file:" + D].flatMap((r) => ["--landlock-rule", "path-beneath:" + r])];
const p = spawn("setpriv", [...LL, "--seccomp-filter", "/tmp/no-inet.bpf", W, "serve", D + "/config.capnp"], { stdio: ["ignore", "inherit", "pipe"], env: { PATH: "/usr/bin:/bin" } });
let err = ""; p.stderr!.on("data", (c) => (err += c)); p.on("exit", (c, sg) => { console.log("workerd exited", c, sg, err.slice(0, 1500)); process.exit(1); });
const call = (path: string, abortAt?: number) => { const c = new AbortController(); if (abortAt) setTimeout(() => c.abort(), abortAt); return fetch("http://app" + path, { unix: D + "/app.sock", signal: c.signal } as RequestInit).then(async (r) => r.status + " " + (await r.text()), (e) => "CALLER " + (e as Error).name); };
for (let i = 0; i < 2000; i++) { if (existsSync(D + "/app.sock") && (await call("/?mode=hello")).startsWith("200")) break; await sleep(5); }
const tr = performance.now(); out("worker with zapo-js: connect()", (await call("/?run=1")).slice(0, 1800)); out("took", Math.round(performance.now() - tr) + " ms");
await sleep(300); out("what the server's socket saw", seen.join(" | ").slice(0, 900));
p.kill("SIGKILL"); process.exit(0);
