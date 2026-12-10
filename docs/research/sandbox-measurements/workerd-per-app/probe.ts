import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { kb, pss, mb, ms, sleep, out } from "./lib";
const W = "/bench/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const D = "/tmp/p"; mkdirSync(D, { recursive: true }); copyFileSync("/bench/app.js", D + "/app.js");
// what the server would see of an app's outbound traffic
const seen: unknown[] = [];
Bun.serve({ unix: D + "/out.sock", async fetch(req) { const o = { url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() }; seen.push(o); return Response.json({ viaServer: true, ...o }); } });
{ const f = [[0x20, 0, 0, 4], [0x15, 1, 0, 0xc000003e], [0x06, 0, 0, 0x80000000], [0x20, 0, 0, 0], [0x15, 0, 4, 41], [0x20, 0, 0, 16], [0x15, 1, 0, 2], [0x15, 0, 1, 10], [0x06, 0, 0, 0x00050001], [0x06, 0, 0, 0x7fff0000]];
  const buf = Buffer.alloc(f.length * 8); f.forEach(([c, jt, jf, k], i) => { buf.writeUInt16LE(c, i * 8); buf.writeUInt8(jt, i * 8 + 2); buf.writeUInt8(jf, i * 8 + 3); buf.writeUInt32LE(k >>> 0, i * 8 + 4); }); writeFileSync("/tmp/no-inet.bpf", buf); }
const config = (v8: string[], outbound: boolean) => writeFileSync(D + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${D}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${D}/app.sock", http = (), service = "app") ],
  v8Flags = [${v8.map((f) => JSON.stringify(f)).join(", ")}],
);
const app :Workerd.Worker = (
  modules = [ (name = "app.js", esModule = embed "app.js") ],
  compatibilityDate = "2026-11-01",${outbound ? '\n  globalOutbound = "out",' : ""}
);
`);
const LL = ["setpriv", "--landlock-access", "fs", ...["execute,read-file,read-dir:/usr", "execute,read-file,read-dir:/lib", "execute,read-file,read-dir:/lib64", "execute,read-file,read-dir:/bench", "read-file,read-dir:/proc", "read-file:/dev/urandom", "read-file,read-dir:/etc/ssl", "read-file,read-dir,make-sock,remove-file:" + D].flatMap((r) => ["--landlock-rule", "path-beneath:" + r])];
const SC = ["--seccomp-filter", "/tmp/no-inet.bpf"];
const get = async (p: string, t = 20_000) => { const c = new AbortController(); const h = setTimeout(() => c.abort(), t); try { const r = await fetch("http://app" + p, { unix: D + "/app.sock", signal: c.signal } as RequestInit); return r.status + " " + (await r.text()).slice(0, 700); } catch (e) { return "CLIENT " + (e as Error).name + " " + (e as Error).message.slice(0, 80); } finally { clearTimeout(h); } };
async function start(wrap: string[], v8: string[] = [], outbound = true) {
  config(v8, outbound); if (existsSync(D + "/app.sock")) rmSync(D + "/app.sock");
  const t = performance.now(); let err = "";
  const p = spawn(wrap[0] ?? W, [...wrap.slice(1), ...(wrap.length ? [W] : []), "serve", "--experimental", D + "/config.capnp"], { stdio: ["ignore", "inherit", "pipe"], env: { PATH: "/usr/bin:/bin", HOME: "/tmp" } });
  p.stderr!.on("data", (c) => (err += c));
  let dead: string | null = null; p.on("exit", (c, s) => { dead = `code=${c} signal=${s}`; });
  for (;;) { if (existsSync(D + "/app.sock")) { const r = await get("/?mode=hello&id=1", 500); if (r.startsWith("200")) break; } if (dead) return { p, up: -1, dead: () => dead, err: () => err }; if (performance.now() - t > 15000) { p.kill("SIGKILL"); return { p, up: -2, dead: () => dead ?? "timeout", err: () => err }; } await sleep(2); }
  return { p, up: performance.now() - t, dead: () => dead, err: () => err };
}
type H = Awaited<ReturnType<typeof start>>;
const stop = async (w: H) => { w.p.kill("SIGKILL"); for (let i = 0; i < 200 && !w.dead(); i++) await sleep(5); };
const e1 = (w: H) => w.err().split("\n").filter(Boolean).slice(0, 2).join(" | ").slice(0, 260);

// 1. does it start, and how fast, under each wrap
for (const [name, wrap] of process.env.ONLY_OUT ? [] : [["nothing applied", []], ["Landlock", LL], ["Landlock + seccomp no-inet", [...LL, ...SC]]] as [string, string[]][]) {
  const ups: string[] = []; let last: H | null = null;
  for (let i = 0; i < 4; i++) { const w = await start(wrap); ups.push(w.up < 0 ? `FAILED(${w.dead()}) ${e1(w)}` : ms(w.up)); if (i < 3 || w.up < 0) await stop(w); else last = w; }
  out(`start to first answer, ${name}`, ups.join(", "));
  if (last) { await sleep(400); out(`  idle RSS / PSS, ${name}`, mb(kb(last.p.pid!)) + " / " + mb(pss(last.p.pid!))); await stop(last); }
}
const FULL = [...LL, ...SC];
// 2. outbound under full confinement: everything through the unix socket
{ const w = await start(FULL); if (w.up < 0) out("full confinement", "did not start: " + e1(w)); else {
  out("fetch https://example.com with authorization header", await get("/?mode=fetch&n=1&to=" + encodeURIComponent("https://example.com/v1/things")));
  out("fetch http://169.254.169.254 (metadata address)", await get("/?mode=fetch&n=1&to=" + encodeURIComponent("http://169.254.169.254/latest")));
  out("server-side saw", JSON.stringify(seen).slice(0, 600));
  out("connect() raw TCP to 1.1.1.1:443", await get("/?mode=connect&to=1.1.1.1:443"));
  out("globals that exist", await get("/?mode=globals"));
  await stop(w); } }
// 2b. no globalOutbound at all, under seccomp: can it reach the internet by itself?
{ const w = await start(FULL, [], false); out("no globalOutbound + seccomp: fetch https://example.com", w.up < 0 ? "did not start: " + e1(w) : await get("/?mode=fetch&n=1&to=" + encodeURIComponent("https://example.com/")));
  if (w.up >= 0) out("no globalOutbound + seccomp: connect 1.1.1.1:443", await get("/?mode=connect&to=1.1.1.1:443")); await stop(w); }
if (process.env.ONLY_OUT) process.exit(0);
// 3. a loop that never ends: the supervisor kills at a deadline and starts a new one
{ const w = await start(FULL); const t = performance.now(); const req = get("/?mode=forever", 250); const r = await req; const tAbort = performance.now() - t; const k0 = performance.now(); await stop(w); const tKill = performance.now() - k0; const w2 = await start(FULL);
  out("endless loop: caller gave up after / kill took / new process ready in", `${ms(tAbort)} (${r.slice(0, 40)}) / ${ms(tKill)} / ${ms(w2.up)}`); out("  the new process answers", await get("/?mode=hello&id=2")); await stop(w2); }
// 3b. CPU rlimit as a backstop
{ const w = await start(["prlimit", "--cpu=2", ...FULL]); const t = performance.now(); const r = await get("/?mode=forever", 10000); out("endless loop under prlimit --cpu=2", `${ms(performance.now() - t)} ${r.slice(0, 60)} | process: ${w.dead()}`); await stop(w); }
// 4. memory
const hwm = (w: H) => { try { return mb(kb(w.p.pid!, "VmHWM")); } catch { return "gone"; } };
const bomb = async (title: string, wrap: string[], v8: string[], path: string) => { const w = await start(wrap, v8); if (w.up < 0) { out(title, "did not start: " + w.dead() + " " + e1(w)); return; } const t = performance.now(); const r = await get(path, 60000); const peak = hwm(w); await sleep(200); out(title, `${ms(performance.now() - t)} | ${r.slice(0, 110)} | peak RSS ${peak} | process: ${w.dead() ?? "alive"}${w.dead() ? " " + e1(w).slice(0, 120) : ""}`); if (!w.dead()) out("  still answers", await get("/?mode=hello&id=3", 3000)); await stop(w); };
await bomb("heap bomb (cap 1500 MB of slots), no limit", FULL, [], "/?mode=heap&n=180");
await bomb("heap bomb, v8 --max-old-space-size=128", FULL, ["--max-old-space-size=128"], "/?mode=heap&n=180");
await bomb("typed-array bomb to 1024 MB, no limit", FULL, [], "/?mode=alloc&mb=1024");
await bomb("typed-array bomb, v8 --max-old-space-size=128", FULL, ["--max-old-space-size=128"], "/?mode=alloc&mb=1024");
for (const gbs of [0.5, 1]) { await bomb(`typed-array bomb under prlimit --data=${gbs} GB`, ["prlimit", `--data=${gbs * 2 ** 30}`, ...FULL], [], "/?mode=alloc&mb=1024"); await bomb(`heap bomb under prlimit --data=${gbs} GB`, ["prlimit", `--data=${gbs * 2 ** 30}`, ...FULL], [], "/?mode=heap&n=180"); }
for (const gbs of [2, 8, 64]) { const w = await start(["prlimit", `--as=${gbs * 2 ** 30}`, ...FULL]); out(`start under prlimit --as=${gbs} GB`, w.up < 0 ? `FAILED ${w.dead()} ${e1(w).slice(0, 140)}` : ms(w.up)); await stop(w); }
process.exit(0);
