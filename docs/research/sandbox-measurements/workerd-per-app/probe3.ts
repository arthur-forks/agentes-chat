import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { sleep, out } from "./lib";
const W = "/bench/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const D = "/tmp/p"; mkdirSync(D, { recursive: true }); copyFileSync("/bench/app2.js", D + "/app.js");
const ticks: Record<string, number[]> = {}; const t0 = performance.now();
Bun.serve({ unix: D + "/out.sock", fetch(req) { const [, id] = new URL(req.url).pathname.split("/"); (ticks[id] ??= []).push(Math.round(performance.now() - t0)); return new Response("ok"); } });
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
const p = spawn("setpriv", [...LL, "--seccomp-filter", "/tmp/no-inet.bpf", W, "serve", D + "/config.capnp"], { stdio: ["ignore", "inherit", "inherit"], env: { PATH: "/usr/bin:/bin" } });
const call = (path: string, abortAt?: number) => { const c = new AbortController(); if (abortAt) setTimeout(() => c.abort(), abortAt); return fetch("http://app" + path, { unix: D + "/app.sock", signal: c.signal } as RequestInit).then(async (r) => r.status + " " + (await r.text()), (e) => "CALLER " + (e as Error).name); };
for (let i = 0; i < 2000; i++) { if (existsSync(D + "/app.sock") && (await call("/?mode=hello")).startsWith("200")) break; await sleep(5); }
const start = Math.round(performance.now() - t0);
const a = call("/?id=A", 350), b = call("/?id=B");
out("call A, given up by its caller at 350 ms", await a);
await sleep(1500);
out("ticks from A reached the server at (ms after start)", (ticks.A ?? []).map((t) => t - start).join(", ") || "none");
out("ticks from B by then", (ticks.B ?? []).length + " (still going)");
out("call B, left alone", await b);
out("ticks from A in total / from B in total", `${(ticks.A ?? []).length} / ${(ticks.B ?? []).length}`);
p.kill("SIGKILL"); process.exit(0);
