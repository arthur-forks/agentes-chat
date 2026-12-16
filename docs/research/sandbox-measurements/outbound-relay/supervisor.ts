// A stand-in for the App sandbox's supervisor. It starts each app's workerd under the confinement launcher, with no
// internet socket and one Unix socket outward, and stands between that socket and the server. Two forms are measured:
//   "bytes"     every connection from the app is joined to a TCP connection to the server and bytes pass untouched;
//   "messages"  the supervisor ends the app's WebSocket itself (Bun.serve) and opens one to the server (Bun's client).
// It also reads each process's memory every 10 ms from /proc, as the App sandbox's memory watch would, and lets the
// measurement call an app, stop reading from it, pause it and kill it. Nothing here is product code.
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";

const SERVER = process.env.SERVER ?? "wf57-srv";
const W = "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const CAGE = "/bench/bin/cage-x86_64";
const ROOT = "/tmp/p";
const MiB = 1024 * 1024;
const HOLD_AT = 2 * MiB, RELEASE_AT = 512 * 1024;
type Conn = { app: net.Socket; srv: net.Socket; toSrv: number; toApp: number; held: boolean; waitSrv: boolean; waitApp: boolean };
type App = { name: string; form: "bytes" | "messages"; port: number; dir: string; p: ChildProcess | null; pid: number; conns: Set<Conn>; rss: number; anon: number; peak: number; capMb: number; killed: null | { rssMb: number; at: number }; log: string[]; startMs: number };
const apps: Record<string, App> = {};
let selfPeak = 0;

// --- the "bytes" form: no parsing at all. Reading from one side stops while the other side's writes are waiting.
function joinBytes(a: App, c: net.Socket) {
  const s = net.connect(a.port, SERVER);
  const k: Conn = { app: c, srv: s, toSrv: 0, toApp: 0, held: false, waitSrv: false, waitApp: false };
  a.conns.add(k);
  c.on("data", (d) => { k.toSrv += d.length; if (!s.write(d)) { k.waitSrv = true; c.pause(); s.once("drain", () => { k.waitSrv = false; if (!k.held) c.resume(); }); } });
  s.on("data", (d) => { k.toApp += d.length; if (!c.write(d)) { k.waitApp = true; s.pause(); c.once("drain", () => { k.waitApp = false; s.resume(); }); } });
  c.on("end", () => s.end()); s.on("end", () => c.end());
  c.on("error", () => s.destroy()); s.on("error", () => c.destroy());
  const gone = () => { if (c.destroyed && s.destroyed) a.conns.delete(k); };
  c.on("close", () => { s.end(); gone(); }); s.on("close", () => { c.end(); gone(); });
}

// --- the "messages" form: Bun's own sockets on both sides, the same waiting rule each way.
const HOP = ["connection", "upgrade", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol", "keep-alive", "transfer-encoding"];
function serveMessages(a: App) {
  Bun.serve({ unix: a.dir + "/out.sock", idleTimeout: 0,
    async fetch(req, server) {
      const u = new URL(req.url);
      const headers: Record<string, string> = {}; for (const [k, v] of req.headers) if (!HOP.includes(k)) headers[k] = v;
      if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return fetch(`http://${SERVER}:${a.port}${u.pathname}${u.search}`, { method: req.method, headers, redirect: "manual" });
      const protocols = req.headers.get("sec-websocket-protocol")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
      const up = new WebSocket(`ws://${SERVER}:${a.port}${u.pathname}${u.search}`, { headers, ...(protocols.length ? { protocols } : {}), perMessageDeflate: false } as never);
      up.binaryType = "arraybuffer"; const early: unknown[] = []; up.onmessage = (e) => early.push(e.data);
      try { await new Promise<void>((ok, no) => { up.onopen = () => ok(); up.onerror = (e: any) => no(new Error(String(e?.message ?? "failed"))); up.onclose = (e) => no(new Error("closed, code " + e.code)); }); }
      catch (e) {
        // Bun's client gives the status in its error's text and nothing of the body: the refusal's word is lost here.
        const m = (e as Error).message; const status = Number(/Expected 101 status code: (\d+)/.exec(m)?.[1] ?? 502);
        return new Response(JSON.stringify({ error: "unknown_to_the_supervisor", detail: m.replace(/^WebSocket connection to '[^']*' failed: /, "") }), { status, headers: { "content-type": "application/json" } });
      }
      if (server.upgrade(req, { data: { up, early }, headers: up.protocol ? { "Sec-WebSocket-Protocol": up.protocol } : undefined })) return undefined as never;
      up.close(1000); return new Response("no websocket", { status: 400 });
    },
    websocket: { idleTimeout: 0, sendPings: false, maxPayloadLength: 64 * MiB, backpressureLimit: 0,
      open(ws: any) {
        const up = ws.data.up as WebSocket; let paused = false;
        const down = (d: any) => { ws.send(d); if (paused || ws.getBufferedAmount() <= HOLD_AT) return; paused = true; (up as any).pause(); const t = setInterval(() => { if (ws.getBufferedAmount() > RELEASE_AT && ws.readyState === 1) return; clearInterval(t); paused = false; (up as any).resume(); }, 10); };
        for (const d of ws.data.early) down(d);
        up.onmessage = (e) => down(e.data); up.onerror = () => {};
        up.onclose = (e) => { ws.data.upClosed = true; if (ws.data.closed) return; try { if (e.code === 1006) ws.terminate(); else if (e.code === 1005) ws.close(); else ws.close(e.code, e.reason); } catch { try { ws.close(1011, "bad_close_code"); } catch { /* gone */ } } };
      },
      message(ws: any, m: string | Buffer) {
        const up = ws.data.up as WebSocket; up.send(m);
        if (ws.data.held || up.bufferedAmount <= HOLD_AT) return;
        ws.data.held = true; ws.pause(); const t = setInterval(() => { if (up.bufferedAmount > RELEASE_AT && up.readyState === 1) return; clearInterval(t); ws.data.held = false; try { ws.resume(); } catch { /* gone */ } }, 10);
      },
      close(ws: any, code: number, reason: string) {
        ws.data.closed = true; if (ws.data.upClosed) return; const up = ws.data.up as WebSocket;
        try { if (code === 1006) (up as any).terminate(); else if (code === 1005) up.close(); else up.close(code, reason); } catch { try { up.close(4999, `the app closed with ${code}, which Bun's client does not send`); } catch { (up as any).terminate(); } }
      },
    } } as never);
}

async function start(a: App) {
  rmSync(a.dir, { recursive: true, force: true }); mkdirSync(a.dir, { recursive: true });
  copyFileSync("/bench/app.js", a.dir + "/app.js");
  writeFileSync(a.dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${a.dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${a.dir}/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=${process.env.HEAP_MB ?? 512}"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
`);
  if (a.form === "bytes") await new Promise<void>((ok) => net.createServer((c) => joinBytes(a, c)).listen(a.dir + "/out.sock", ok)); else serveMessages(a);
  await launch(a);
}
async function launch(a: App) {
  rmSync(a.dir + "/app.sock", { force: true }); a.killed = null; a.peak = 0; a.capMb = 0;
  const at = performance.now();
  // The tightest rules of the confinement measurements: Landlock by what the kernel has, execute on workerd and the
  // system's libraries only, read and write on the app's own folder, every socket family but Unix refused.
  a.p = spawn(CAGE, ["--best", "--rx", "/usr/lib", "--rx", "/lib64", "--rx", "/deps/node_modules/@cloudflare", "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", a.dir, "--seccomp", "strict", "--", W, "serve", a.dir + "/config.capnp"], { stdio: ["ignore", "pipe", "pipe"], env: { CAGE_REPORT: "1" } });
  a.pid = a.p.pid ?? 0;
  for (const s of [a.p.stdout!, a.p.stderr!]) s.on("data", (c) => { for (const l of String(c).split("\n")) if (l.trim()) { a.log.push(l.slice(0, 300)); if (a.log.length > 60) a.log.shift(); } });
  const mine = a.pid;
  a.p.on("exit", (code, sig) => { a.log.push(`exited: code ${code}, signal ${sig}`); if (a.pid === mine) a.pid = 0; });
  for (let i = 0; i < 400; i++) { if (existsSync(a.dir + "/app.sock") && (await fetch("http://app/hello", { unix: a.dir + "/app.sock" } as RequestInit).then((x) => x.ok, () => false))) break; await Bun.sleep(25); }
  a.startMs = Math.round(performance.now() - at);
}

// --- the memory watch: each process's RSS from /proc every 10 ms, and a kill past a cap when one is set
setInterval(() => {
  const mine = process.memoryUsage.rss(); if (mine > selfPeak) selfPeak = mine;
  for (const a of Object.values(apps)) {
    if (!a.pid) continue;
    try {
      const st = readFileSync(`/proc/${a.pid}/status`, "utf8"); const kb = (k: string) => +(st.match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0);
      a.rss = kb("VmRSS") * 1024; a.anon = kb("RssAnon") * 1024; if (a.rss > a.peak) a.peak = a.rss;
      if (a.capMb && a.rss > a.capMb * MiB && !a.killed && a.pid) { a.killed = { rssMb: Math.round(a.rss / MiB), at: Date.now() }; process.kill(a.pid, "SIGKILL"); }
    } catch { /* gone */ }
  }
}, 10);

Bun.serve({ port: 7800, idleTimeout: 0, async fetch(req) {
  const u = new URL(req.url); const [, verb, name, ...rest] = u.pathname.split("/"); const a = apps[name ?? ""];
  if (verb === "self") { if (u.searchParams.has("reset")) { Bun.gc(true); selfPeak = process.memoryUsage.rss(); } return Response.json({ rss: process.memoryUsage.rss(), peak: selfPeak, apps: Object.values(apps).map((x) => ({ name: x.name, form: x.form, pid: x.pid, startMs: x.startMs, conns: x.conns.size })) }); }
  if (!a) return new Response("no such app", { status: 404 });
  switch (verb) {
    // the server calls the app: the call lasts as long as the app's code takes
    case "call": return fetch(`http://app/${rest.join("/")}${u.search}`, { unix: a.dir + "/app.sock", timeout: false, headers: req.headers } as RequestInit).catch((e) => new Response(JSON.stringify({ callFailed: String(e).slice(0, 200), log: a.log.slice(-6) }), { status: 599 }));
    case "mem": { const out = { rss: a.rss, anon: a.anon, peak: a.peak, pid: a.pid, killed: a.killed, conns: [...a.conns].map((k) => ({ toSrv: k.toSrv, toApp: k.toApp, held: k.held, waitSrv: k.waitSrv, waitApp: k.waitApp })) }; if (u.searchParams.has("reset")) a.peak = a.rss; return Response.json(out); }
    // stop reading what the app sends (the "bytes" form): what it has not been read waits in the app's own process
    case "hold": { const on = u.searchParams.get("on") === "1"; for (const k of a.conns) { k.held = on; if (on) k.app.pause(); else if (!k.waitSrv) k.app.resume(); } return Response.json({ held: on, conns: a.conns.size }); }
    case "stop": { const ms = Number(u.searchParams.get("ms") ?? 2000); const pid = a.pid; if (!pid) return new Response("not running", { status: 409 }); process.kill(pid, "SIGSTOP"); setTimeout(() => { try { process.kill(pid, "SIGCONT"); } catch { /* gone */ } }, ms); return Response.json({ stoppedFor: ms }); }
    case "cap": a.capMb = Number(u.searchParams.get("mb") ?? 0); return Response.json({ capMb: a.capMb });
    case "kill": if (a.pid) process.kill(a.pid, "SIGKILL"); return Response.json({ killedAt: Date.now() });
    case "restart": if (a.pid) try { process.kill(a.pid, "SIGKILL"); } catch { /* gone */ } await Bun.sleep(50); await launch(a); return Response.json({ startMs: a.startMs, pid: a.pid });
    case "log": return Response.json(a.log);
  }
  return new Response("?", { status: 404 });
} });

// t: the path as written (bytes form, the relay as written). m: the messages form. u: bytes form to the relay's variant.
for (const [name, form, port] of [["t", "bytes", 7700], ["m", "messages", 7700], ["u", "bytes", 7702]] as const) {
  apps[name] = { name, form, port, dir: `${ROOT}/${name}`, p: null, pid: 0, conns: new Set(), rss: 0, anon: 0, peak: 0, capMb: 0, killed: null, log: [], startMs: 0 };
  await start(apps[name]!);
  console.log(`app ${name} (${form}) up in ${apps[name]!.startMs} ms, pid ${apps[name]!.pid}: ${apps[name]!.log.slice(0, 2).join(" | ")}`);
}
console.log("supervisor ready");
