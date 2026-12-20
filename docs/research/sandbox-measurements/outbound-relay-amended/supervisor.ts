// A stand-in for the App sandbox's supervisor, as amended: it starts each app's workerd under the confinement
// launcher, with no internet socket and one Unix socket outward, joins every connection the app opens to a TCP
// connection to the server and copies bytes, stopping its reads on one side while it cannot write on the other. It
// is not a WebSocket server. When an app's process ends it tells the server at once (when `report` is on), naming
// the ports that process's connections came from. It also reads each process's memory every 10 ms from /proc, and
// lets the measurement call, stop and kill an app. Nothing here is product code.
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";

const SERVER = process.env.SERVER ?? "wf67-srv";
const W = "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const CAGE = "/bench/bin/cage-x86_64";
const ROOT = "/tmp/p";
const MiB = 1024 * 1024;
type Conn = { app: net.Socket; srv: net.Socket; toSrv: number; toApp: number; waitSrv: boolean; waitApp: boolean };
type App = { name: string; port: number; dir: string; p: ChildProcess | null; pid: number; conns: Set<Conn>; rss: number; peak: number; capMb: number; killed: null | { rssMb: number; at: number }; log: string[]; startMs: number; killedAt: number; lastReport: any };
const apps: Record<string, App> = {};
let selfPeak = 0; let report = true;

function join(a: App, c: net.Socket) {
  const s = net.connect(a.port, SERVER);
  const k: Conn = { app: c, srv: s, toSrv: 0, toApp: 0, waitSrv: false, waitApp: false };
  a.conns.add(k);
  c.on("data", (d) => { k.toSrv += d.length; if (!s.write(d)) { k.waitSrv = true; c.pause(); s.once("drain", () => { k.waitSrv = false; c.resume(); }); } });
  s.on("data", (d) => { k.toApp += d.length; if (!c.write(d)) { k.waitApp = true; s.pause(); c.once("drain", () => { k.waitApp = false; s.resume(); }); } });
  c.on("end", () => s.end()); s.on("end", () => c.end());
  c.on("error", () => s.destroy()); s.on("error", () => c.destroy());
  const gone = () => { if (c.destroyed && s.destroyed) a.conns.delete(k); };
  c.on("close", () => { s.end(); gone(); }); s.on("close", () => { c.end(); gone(); });
}

async function start(a: App) {
  rmSync(a.dir, { recursive: true, force: true }); mkdirSync(a.dir, { recursive: true });
  copyFileSync("/bench/app.js", a.dir + "/app.js");
  writeFileSync(a.dir + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${a.dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${a.dir}/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=512"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
`);
  await new Promise<void>((ok) => net.createServer((c) => join(a, c)).listen(a.dir + "/out.sock", ok));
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
  a.p.on("exit", (code, sig) => {
    const exitedAt = Date.now(); a.log.push(`exited: code ${code}, signal ${sig}`); if (a.pid === mine) a.pid = 0;
    // The report: this process is gone. Its connections are named by the ports they left this supervisor from.
    const ports = [...a.conns].map((k) => k.srv.localPort).filter((x): x is number => typeof x === "number");
    a.lastReport = { exitedAt, killedAt: a.killedAt, ports: ports.length, sent: report, answeredAt: 0, closed: -1 };
    if (!report) return;
    const mineReport = a.lastReport;
    fetch(`http://${SERVER}:7701/app-ended`, { method: "POST", body: JSON.stringify({ app: a.name, ports, exitedAt, killedAt: a.killedAt }) }).then((r) => r.json()).then((x: any) => { mineReport.answeredAt = Date.now(); mineReport.closed = x.closed; }, () => {});
  });
  for (let i = 0; i < 400; i++) { if (existsSync(a.dir + "/app.sock") && (await fetch("http://app/hello", { unix: a.dir + "/app.sock" } as RequestInit).then((x) => x.ok, () => false))) break; await Bun.sleep(25); }
  a.startMs = Math.round(performance.now() - at);
}

// --- the memory watch: each process's resident size from /proc every 10 ms, and a kill past a cap when one is set
setInterval(() => {
  const mine = process.memoryUsage.rss(); if (mine > selfPeak) selfPeak = mine;
  for (const a of Object.values(apps)) {
    if (!a.pid) continue;
    try {
      const st = readFileSync(`/proc/${a.pid}/status`, "utf8"); a.rss = Number(st.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0) * 1024; if (a.rss > a.peak) a.peak = a.rss;
      if (a.capMb && a.rss > a.capMb * MiB && !a.killed && a.pid) { a.killed = { rssMb: Math.round(a.rss / MiB), at: Date.now() }; a.killedAt = Date.now(); process.kill(a.pid, "SIGKILL"); }
    } catch { /* gone */ }
  }
}, 10);

Bun.serve({ port: 7800, idleTimeout: 0, async fetch(req) {
  const u = new URL(req.url); const [, verb, name, ...rest] = u.pathname.split("/"); const a = apps[name ?? ""];
  if (verb === "self") { if (u.searchParams.has("reset")) { Bun.gc(true); selfPeak = process.memoryUsage.rss(); } return Response.json({ rss: process.memoryUsage.rss(), peak: selfPeak, report, apps: Object.values(apps).map((x) => ({ name: x.name, port: x.port, pid: x.pid, startMs: x.startMs, conns: x.conns.size })) }); }
  if (verb === "report") { report = u.searchParams.get("on") === "1"; return Response.json({ report }); }
  if (!a) return new Response("no such app", { status: 404 });
  switch (verb) {
    // the server calls the app: the call lasts as long as the app's code takes
    case "call": return fetch(`http://app/${rest.join("/")}${u.search}`, { unix: a.dir + "/app.sock", timeout: false, headers: req.headers } as RequestInit).catch((e) => new Response(JSON.stringify({ callFailed: String(e).slice(0, 200), log: a.log.slice(-6) }), { status: 599 }));
    case "mem": { const out = { rss: a.rss, peak: a.peak, pid: a.pid, killed: a.killed, lastReport: a.lastReport, conns: [...a.conns].map((k) => ({ port: k.srv.localPort, toSrv: k.toSrv, toApp: k.toApp, waitSrv: k.waitSrv, waitApp: k.waitApp })) }; if (u.searchParams.has("reset")) a.peak = a.rss; return Response.json(out); }
    case "stop": { const ms = Number(u.searchParams.get("ms") ?? 2000); const pid = a.pid; if (!pid) return new Response("not running", { status: 409 }); process.kill(pid, "SIGSTOP"); setTimeout(() => { try { process.kill(pid, "SIGCONT"); } catch { /* gone */ } }, ms); return Response.json({ stoppedFor: ms, at: Date.now() }); }
    case "cap": a.capMb = Number(u.searchParams.get("mb") ?? 0); return Response.json({ capMb: a.capMb });
    case "kill": a.killedAt = Date.now(); if (a.pid) process.kill(a.pid, u.searchParams.get("signal") ?? "SIGKILL" as never); return Response.json({ killedAt: a.killedAt });
    case "restart": if (a.pid) { a.killedAt = Date.now(); try { process.kill(a.pid, "SIGKILL"); } catch { /* gone */ } } await Bun.sleep(50); await launch(a); return Response.json({ startMs: a.startMs, pid: a.pid });
    case "log": return Response.json(a.log);
  }
  return new Response("?", { status: 404 });
} });

// One app per way of holding the service's side, and a second on the relay's own socket (to see that a report closes
// only the sockets of the process that ended).
for (const [name, port] of [["g", 7700], ["w", 7702], ["o", 7704], ["p", 7704]] as const) {
  apps[name] = { name, port, dir: `${ROOT}/${name}`, p: null, pid: 0, conns: new Set(), rss: 0, peak: 0, capMb: 0, killed: null, log: [], startMs: 0, killedAt: 0, lastReport: null };
  await start(apps[name]!);
  console.log(`app ${name} (relay port ${port}) up in ${apps[name]!.startMs} ms, pid ${apps[name]!.pid}: ${apps[name]!.log.slice(0, 2).join(" | ")}`);
}
console.log("supervisor ready");
