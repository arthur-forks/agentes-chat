// A stand-in for the server's side of one app process. It runs outside the confinement and does four things:
//   1. takes everything the app sends out (HTTP and WebSocket) from the app's Unix socket and passes it on to the
//      real host, if the host is on the approved list and resolves to a public address (the product's own check);
//   2. keeps the library's state in a SQLite file, one call over the socket per store method;
//   3. starts and stops the app's process: one container with no network, workerd under the launcher of the
//      confinement measurements;
//   4. serves a page on 127.0.0.1 for the person who pairs the phone, and samples the process's memory and CPU.
// Nothing is sent to WhatsApp until the person presses Connect on that page.
// Kept out of every file it writes: phone numbers, account ids, names and the text of messages.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync, appendFileSync, statSync, realpathSync } from "node:fs";
import { enc, dec } from "./worker/codec";

const RUN = import.meta.dir; process.chdir(RUN); // socket paths are kept relative: a Unix socket's path is at most 108 bytes
const REPO = process.env.REPO ?? RUN + "/../../../..";
const DEPS = realpathSync(process.env.DEPS ?? RUN + "/deps");
const IMAGE = process.env.IMAGE ?? "ghcr.io/agentes-chat/agentes:latest";
const NAME = process.env.NAME ?? "app-sandbox-whatsapp";
const PORT = +(process.env.PORT ?? 4830);
const TEST = process.env.TEST_HOSTS?.split(",").filter(Boolean) ?? []; // hosts let through unchecked, for the plumbing test only
const ALLOW: string[] = (process.env.ALLOW ?? "web.whatsapp.com,web.whatsapp.com:5222,*.whatsapp.net,*.cdn.whatsapp.net").split(",").filter(Boolean);
const { publicHostAddress } = await import(REPO + "/packages/engine/src/net-guard.ts");
const { createStore } = await import(DEPS + "/node_modules/zapo-js/dist/esm/index.js");
const { createSqliteStore } = await import(DEPS + "/node_modules/@zapo-js/store-sqlite/dist/esm/index.js");
const QR = (await import(DEPS + "/node_modules/qrcode/lib/index.js")).default;

const P = "p/app"; mkdirSync(P, { recursive: true }); mkdirSync("out", { recursive: true }); mkdirSync("state", { recursive: true });
const t0 = Date.now(); const secs = () => ((Date.now() - t0) / 1000).toFixed(1);
// --- the record: what goes to files is scrubbed of anything that names a person
const scrub = (s: string) => s.replace(/\d{10,}(@[a-z.]+)?/g, "<id>").replace(/[\w.+-]+@(s\.whatsapp\.net|lid|g\.us|c\.us|broadcast|newsletter)/g, "<id>");
const recent: string[] = [];
function note(line: string, file = true) { const l = `${secs().padStart(8)} s  ${line}`; recent.push(l); if (recent.length > 200) recent.shift(); if (file) appendFileSync("out/events.log", scrub(l) + "\n"); }
writeFileSync("out/events.log", "");

// --- 1. the outbound guard
// An approved host is an exact name, `name:port`, or `*.name` for one level; the port is 443 unless named.
function approved(host: string, port: number) {
  if (TEST.includes(`${host}:${port}`)) return true;
  for (const a of ALLOW) { const [n, p] = a.split(":"); if ((p ? +p : 443) !== port) continue;
    if (n.startsWith("*.")) { const rest = n.slice(1); if (host.endsWith(rest) && !host.slice(0, -rest.length).includes(".") && host.length > rest.length) return true; } else if (n === host) return true; }
  return false;
}
type Dial = { kind: string; calls: number; up: number; down: number; statuses: Record<string, number>; refused: number };
const dialled = new Map<string, Dial>();
const refusedHosts = new Set<string>(); // shown on the page, where the person may approve one
const dial = (key: string, kind: string) => { let d = dialled.get(key + " " + kind); if (!d) dialled.set(key + " " + kind, (d = { kind, calls: 0, up: 0, down: 0, statuses: {}, refused: 0 })); return d; };
const HOP = ["host", "x-forwarded-proto", "connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol", "cf-connecting-ip", "cf-worker", "cf-ray", "cf-visitor", "cf-ew-via", "cdn-loop"];
const totals = { wsIn: 0, wsOut: 0, wsFramesIn: 0, wsFramesOut: 0, httpUp: 0, httpDown: 0, storeCalls: 0, storeBytes: 0, storeMs: 0 };
const sockets = new Set<{ key: string; opened: number; up: WebSocket }>();

async function outbound(req: Request, server: any): Promise<Response | undefined> {
  const u = new URL(req.url); const proto = req.headers.get("x-forwarded-proto") ?? "http"; const host = u.hostname;
  const port = u.port ? +u.port : proto === "https" ? 443 : 80; const key = `${host}:${port}`;
  const isWs = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  if (host === "store.internal") return u.pathname === "/methods" ? storeMethods() : storeCall(req);
  if (host === "platform.internal") {
    if (u.pathname === "/listener" && server.upgrade(req, { data: { kind: "control" } })) return undefined;
    return new Response("no such platform call", { status: 404 });
  }
  const d = dial(key, isWs ? "websocket" : req.method);
  const test = TEST.includes(key);
  if (!test && proto !== "https") { d.refused++; note(`REFUSED ${key}: not over TLS`); return new Response("refused by the outbound guard: not over TLS", { status: 403 }); }
  if (!approved(host, port)) { d.refused++; refusedHosts.add(key); note(`REFUSED ${key}: host not approved (${isWs ? "websocket" : req.method} ${u.pathname.slice(0, 40)})`); return new Response("refused by the outbound guard: host not approved", { status: 403 }); }
  if (!test) { const pub = await publicHostAddress(host); if (!pub.ok) { d.refused++; note(`REFUSED ${key}: ${pub.reason}`); return new Response("refused by the outbound guard: " + pub.reason, { status: 403 }); } }
  const headers = new Headers(req.headers); for (const h of HOP) headers.delete(h);
  const target = `${test ? proto : "https"}://${host}${port === 443 ? "" : ":" + port}${u.pathname}${u.search}`;
  if (isWs) {
    const sub = req.headers.get("sec-websocket-protocol");
    const ok = server.upgrade(req, { data: { kind: "out", key, d, url: target.replace(/^http/, "ws"), headers: Object.fromEntries(headers), sub }, headers: sub ? { "Sec-WebSocket-Protocol": sub.split(",")[0].trim() } : undefined });
    if (ok) return undefined; return new Response("upgrade failed", { status: 500 });
  }
  d.calls++;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(await req.arrayBuffer());
  if (body) { d.up += body.length; totals.httpUp += body.length; }
  let r: Response; const at = performance.now();
  try { r = await fetch(target, { method: req.method, headers, body, redirect: "manual", decompress: false } as RequestInit); }
  catch (e) { note(`${req.method} ${key}${u.pathname.slice(0, 30)}: failed, ${(e as Error).message.slice(0, 80)}`); return new Response("upstream failed", { status: 502 }); }
  d.statuses[r.status] = (d.statuses[r.status] ?? 0) + 1;
  const rh = new Headers(r.headers); for (const h of ["connection", "keep-alive", "transfer-encoding"]) rh.delete(h);
  let n = 0; const count = new TransformStream<Uint8Array, Uint8Array>({ transform(c, ctl) { n += c.length; d.down += c.length; totals.httpDown += c.length; ctl.enqueue(c); }, flush() { note(`${req.method} ${key} -> ${r.status}, ${body?.length ?? 0} bytes up, ${n} down, ${Math.round(performance.now() - at)} ms`); } });
  return new Response(r.body ? r.body.pipeThrough(count) : null, { status: r.status, headers: rh });
}

// --- 2. the state store: the library's own SQLite store, on this side of the socket
const DB = "state/wa.sqlite";
let store: any = null; let session: any = null;
function openStore() {
  // The mailbox stores (messages, threads, contacts) stay off, as the library has them by default: the person's
  // conversations are kept in no file.
  const providers = Object.fromEntries(["auth", "signal", "preKey", "session", "identity", "senderKey", "appState", "privacyToken", "messages", "threads", "contacts"].map((d) => [d, DOMAINS.includes(d) ? "sqlite" : "none"]));
  store = createStore({ backends: { sqlite: createSqliteStore({ path: DB, driver: "bun" }) }, providers }); session = store.session("default");
}
const DOMAINS = (process.env.DOMAINS ?? "auth,signal,preKey,session,identity,senderKey,appState,privacyToken").split(",");
// The names of the methods each store has, so the app's side builds stores with exactly those.
function storeMethods() {
  if (!session) openStore();
  const names = (o: object) => { const out = new Set<string>(); for (let p: object | null = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) if (k !== "constructor" && typeof (o as Record<string, unknown>)[k] === "function") out.add(k); return [...out]; };
  return Response.json(Object.fromEntries(DOMAINS.map((d) => [d, names(session[d])])));
}
const storeUse = new Map<string, { calls: number; ms: number; bytesIn: number; bytesOut: number }>();
// A store method that takes a function (the pre-key generator) is answered in turns: this side asks the app to run
// the function, the app posts its result, until the method itself has an answer. Keys are made inside the sandbox.
const pending = new Map<string, { next: (v: { cb?: unknown; done?: unknown; error?: string }) => void; waiting: Map<string, (v: unknown) => void> }>();
async function storeCall(req: Request): Promise<Response> {
  const at = performance.now(); const text = await req.text(); const m = JSON.parse(text) as { id: string; domain?: string; method?: string; args?: unknown; cb?: string; value?: unknown };
  if (!session) openStore();
  const reply = (v: object) => { const out = JSON.stringify(v); totals.storeBytes += text.length + out.length; return new Response(out, { headers: { "content-type": "application/json" } }); };
  let call = pending.get(m.id);
  const turn = new Promise<{ cb?: unknown; done?: unknown; error?: string }>((ok) => { if (call) call.next = ok; else pending.set(m.id, (call = { next: ok, waiting: new Map() })); });
  if (m.cb) { call!.waiting.get(m.cb)?.(dec(m.value)); call!.waiting.delete(m.cb); }
  else {
    const name = `${m.domain}.${m.method}`; const use = storeUse.get(name) ?? { calls: 0, ms: 0, bytesIn: 0, bytesOut: 0 }; storeUse.set(name, use); use.calls++; use.bytesIn += text.length; totals.storeCalls++;
    const target = session[m.domain!]; let n = 0;
    const args = dec(m.args, (fid) => (...a: unknown[]) => new Promise((ok) => { const cb = `${fid}.${n++}`; call!.waiting.set(cb, ok); call!.next({ cb: { id: cb, fn: fid, args: enc(a) } }); })) as unknown[];
    if (!target || typeof target[m.method!] !== "function") call!.next({ error: `no store method ${name}` });
    else Promise.resolve().then(() => target[m.method!](...args)).then((v) => { const e = enc(v); use.ms += performance.now() - at; totals.storeMs += performance.now() - at; use.bytesOut += JSON.stringify(e)?.length ?? 0; call!.next({ done: e }); }, (e) => call!.next({ error: String(e?.message ?? e).slice(0, 300) }));
  }
  const r = await turn; if (!r.cb) pending.delete(m.id);
  return reply(r);
}

// --- 3. the app's process
let hostPid = 0; let ctl: any = null; let listener: Promise<unknown> | null = null; let starts = 0;
const state = { process: "stopped", link: "not connected", qr: "", qrSvg: "", qrAt: 0, code: "", paired: false, received: [] as string[], sent: [] as string[], phase: "boot", note: "", finished: false, hist: { events: 0, messages: 0, chats: 0 } };
const docker = (...a: string[]) => spawnSync("docker", a, { encoding: "utf8" });
async function startApp() {
  stopApp(); starts++; state.process = "starting"; setPhase("boot");
  rmSync(P + "/app.sock", { force: true }); copyFileSync("worker/out/worker.js", P + "/app.js");
  writeFileSync(P + "/config.capnp", `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:/p/app/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:/p/app/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=${process.env.HEAP_MB ?? 512}"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", globalOutbound = "out" );
`);
  const at = performance.now();
  const r = docker("run", "-d", "--name", NAME, "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only", "--tmpfs", "/tmp:exec,size=64m",
    "--memory", process.env.MEM ?? "1g", "--memory-swap", process.env.MEM ?? "1g", "--cpus", "4", "--security-opt", "seccomp=unconfined",
    "-v", `${RUN}/p:/p`, "-v", `${RUN}/bin:/bench/bin:ro`, "-v", `${DEPS}:/deps:ro`, "--entrypoint", "/bench/bin/cage-x86_64", IMAGE,
    "--best", "--rx", "/usr/lib", "--rx", "/lib64", "--rx", "/deps/node_modules/@cloudflare", "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", "/p/app", "--seccomp", "strict", "--",
    "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd", "serve", "/p/app/config.capnp");
  if (r.status !== 0) { state.process = "failed to start: " + r.stderr.slice(0, 300); note(state.process); return; }
  hostPid = +docker("inspect", "-f", "{{.State.Pid}}", NAME).stdout.trim();
  const logs = spawn("docker", ["logs", "-f", NAME], { stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [logs.stdout!, logs.stderr!]) s.on("data", (c) => { for (const l of String(c).split("\n")) if (l.trim()) note("app says: " + l.slice(0, 400)); });
  for (let i = 0; i < 400; i++) { if (existsSync(P + "/app.sock")) { const ok = await fetch("http://app/hello", { unix: P + "/app.sock" } as RequestInit).then((x) => x.ok, () => false); if (ok) break; } await Bun.sleep(25); if (docker("inspect", "-f", "{{.State.Running}}", NAME).stdout.trim() !== "true") break; }
  if (!existsSync(P + "/app.sock")) { state.process = "did not start"; note("the app's process did not start"); return; }
  state.process = "running"; note(`the app's process is up (start ${starts}) after ${Math.round(performance.now() - at)} ms, pid ${hostPid}`);
  // The Listener: one call that the app never finishes. Inside it the app opens its control channel to this side.
  listener = fetch("http://app/listener" + (process.env.LISTENER_QS ?? ""), { unix: P + "/app.sock", timeout: false } as RequestInit).then(async (x) => note(`the Listener's call ended: ${x.status} ${(await x.text()).slice(0, 1500)}`), (e) => note("the Listener's call ended: " + String(e).slice(0, 200)));
}
function stopApp() { if (docker("inspect", "-f", "{{.State.Running}}", NAME).status === 0) { docker("rm", "-f", NAME); note("the app's process was stopped and its container removed"); } hostPid = 0; ctl = null; state.process = "stopped"; state.link = "not connected"; state.qr = state.qrSvg = state.code = ""; }

// --- the control channel: commands to the app, what it reports back
let cmdN = 0; const waiting = new Map<number, (v: { ok: boolean; value?: unknown; error?: string }) => void>();
function cmd(name: string, args: object = {}, timeout = 120_000): Promise<{ ok: boolean; value?: any; error?: string }> {
  if (!ctl) return Promise.resolve({ ok: false, error: "the app's Listener is not connected" });
  const id = ++cmdN; ctl.send(JSON.stringify({ t: "cmd", id, name, args: enc(args) }));
  return new Promise((ok) => { waiting.set(id, ok); setTimeout(() => { if (waiting.delete(id)) ok({ ok: false, error: "no answer in " + timeout / 1000 + " s" }); }, timeout); });
}
let quietSince = Date.now(); let mediaUntil = 0;
function setPhase(p: string) { if (state.phase !== p) { state.phase = p; note("phase: " + p); } }
async function fromApp(m: any) {
  if (m.t === "res") { waiting.get(m.id)?.({ ok: m.ok, value: dec(m.value), error: m.error }); waiting.delete(m.id); return; }
  if (m.t !== "event") return;
  const e = dec(m.data) as any;
  switch (m.name) {
    case "ready": note(`the Listener is ready: ${e.detail}`); if (e.registered) { state.paired = true; note("stored credentials found: connecting without pairing"); connect(); } else { state.paired = false; setPhase("waiting to pair"); } break;
    case "qr": state.qr = e.qr; state.qrAt = Date.now(); state.qrSvg = await QR.toString(e.qr, { type: "svg", margin: 2, width: 300 }); state.code = ""; note(`a QR code arrived (${e.qr.length} characters, good for ${Math.round((e.ttlMs ?? 0) / 1000)} s)`); break;
    case "code": state.code = e.code; state.qr = state.qrSvg = ""; note("a pairing code arrived (8 characters)"); break;
    case "paired": state.paired = true; state.qr = state.qrSvg = state.code = ""; note("paired with the phone"); setPhase("history sync"); quietSince = Date.now(); break;
    case "link": state.link = e.state; note("link: " + e.state + (e.detail ? ` (${e.detail})` : "")); if (e.state === "open" && state.paired && (state.phase === "boot" || state.phase === "pairing")) setPhase(starts > 1 ? "after restart" : "history sync"); if (e.state === "open") quietSince = Date.now(); break;
    case "history": state.hist.events++; state.hist.messages += e.messages ?? 0; state.hist.chats += e.chats ?? 0; quietSince = Date.now(); note(`history: ${e.detail}`); break;
    case "message": { const what = `${e.kind}${e.fromMe ? " (from this account's phone)" : ""}, ${e.size} ${e.kind === "text" ? "characters" : "bytes"}${e.detail ? ", " + e.detail : ""}`; state.received.unshift(`${new Date().toLocaleTimeString()}  ${what}${e.text ? `: “${e.text}”` : ""}`); state.received.length = Math.min(state.received.length, 12); note("received: " + what); if (e.kind !== "text") mediaUntil = Date.now() + 8000; break; }
    case "log": note(`library ${e.level}: ${e.text}`); break;
    case "gap": note("GAP: " + e.text); break;
    default: note(`app event ${m.name}: ${JSON.stringify(e).slice(0, 200)}`);
  }
}
async function connect(phone?: string) { setPhase(state.paired ? state.phase : "pairing"); const r = await cmd("connect", { phone }, 30_000); if (!r.ok) note("connect: " + r.error); return r; }

// --- 4. sampling the process from outside
writeFileSync("out/samples.csv", "seconds,phase,rss_mb,anon_mb,pss_mb,cpu_ms,threads,store_calls,ws_bytes_in,ws_bytes_out,http_bytes_down,http_bytes_up\n");
let lastPss = 0, tick = 0; const sample = { rss: 0, pss: 0, cpu: 0 };
setInterval(() => {
  if (!hostPid) return; tick++;
  try {
    const st = readFileSync(`/proc/${hostPid}/status`, "utf8"); const kb = (k: string) => +(st.match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0);
    const stat = readFileSync(`/proc/${hostPid}/stat`, "utf8").split(") ")[1].split(" "); const cpu = (+stat[11] + +stat[12]) * 10;
    if (tick % 5 === 1) try { lastPss = +(readFileSync(`/proc/${hostPid}/smaps_rollup`, "utf8").match(/Pss:\s+(\d+)/)?.[1] ?? 0); } catch { /* not readable from here */ }
    sample.rss = kb("VmRSS") / 1024; sample.pss = lastPss / 1024; sample.cpu = cpu;
    if (Date.now() < mediaUntil) setPhase("media"); else if (state.phase === "media") setPhase("idle");
    if ((state.phase === "history sync" || state.phase === "after restart") && Date.now() - quietSince > 45_000) setPhase("idle");
    appendFileSync("out/samples.csv", `${secs()},${state.phase},${sample.rss.toFixed(1)},${(kb("RssAnon") / 1024).toFixed(1)},${sample.pss.toFixed(1)},${cpu},${kb("Threads")},${totals.storeCalls},${totals.wsIn},${totals.wsOut},${totals.httpDown},${totals.httpUp}\n`);
  } catch { /* the process is gone */ }
}, 1000);
let lastStore = 0, lastWs = 0; setInterval(() => { if (totals.storeCalls - lastStore > 20 || totals.wsIn - lastWs > 20_000) quietSince = Date.now(); lastStore = totals.storeCalls; lastWs = totals.wsIn; }, 2000);

// --- the two sockets
rmSync(P + "/out.sock", { force: true });
Bun.serve({ unix: P + "/out.sock", idleTimeout: 0, maxRequestBodySize: 256 * 1024 * 1024,
  fetch: (req, server) => outbound(req, server).catch((e) => { note("outbound handler failed: " + String(e).slice(0, 200)); return new Response("stand-in error", { status: 500 }); }),
  websocket: { idleTimeout: 0, maxPayloadLength: 64 * 1024 * 1024,
    open(ws: any) {
      const d = ws.data; if (d.kind === "control") { ctl = ws; note("the app opened its control channel"); return; }
      d.q = []; d.d.calls++; note(`websocket to ${d.key} opening`);
      const up = new WebSocket(d.url, { headers: d.headers, ...(d.sub ? { protocols: d.sub.split(",").map((s: string) => s.trim()) } : {}) } as never); up.binaryType = "arraybuffer"; d.up = up; d.rec = { key: d.key, opened: Date.now(), up }; sockets.add(d.rec);
      up.onopen = () => { note(`websocket to ${d.key} open`); for (const m of d.q) up.send(m); d.q = null; };
      up.onmessage = (e) => { const n = typeof e.data === "string" ? e.data.length : (e.data as ArrayBuffer).byteLength; d.d.down += n; totals.wsIn += n; totals.wsFramesIn++; ws.send(e.data); };
      up.onclose = (e) => { note(`websocket to ${d.key} closed by the far side: code ${e.code}, after ${Math.round((Date.now() - d.rec.opened) / 1000)} s`); sockets.delete(d.rec); try { ws.close(e.code >= 1000 && e.code !== 1005 && e.code !== 1006 ? e.code : 1011, e.reason); } catch { /* already closed */ } };
      up.onerror = () => note(`websocket to ${d.key}: error`);
    },
    message(ws: any, m: string | Buffer) {
      const d = ws.data; if (d.kind === "control") { fromApp(JSON.parse(String(m))).catch((e) => note("bad report from the app: " + String(e).slice(0, 200))); return; }
      const n = typeof m === "string" ? m.length : m.length; d.d.up += n; totals.wsOut += n; totals.wsFramesOut++;
      if (d.q) d.q.push(m); else d.up.send(m);
    },
    close(ws: any, code: number) { const d = ws.data; if (d.kind === "control") { if (ctl === ws) ctl = null; note("the app's control channel closed, code " + code); return; } note(`websocket to ${d.key} closed by the app, code ${code}`); sockets.delete(d.rec); try { d.up?.close(); } catch { /* gone */ } },
  } } as never);

// --- the page for the person
const page = readFileSync("page.html", "utf8");
const TEST_JPEG = existsSync("test.jpg") ? new Uint8Array(readFileSync("test.jpg")) : new Uint8Array();
function summary() {
  return { seconds: +secs(), starts, state: { ...state, qr: undefined }, sample, totals, refused: [...refusedHosts],
    dialled: [...dialled].map(([k, d]) => ({ host: k, ...d })), store: [...storeUse].map(([k, v]) => ({ method: k, ...v, ms: +v.ms.toFixed(1) })).sort((a, b) => b.calls - a.calls),
    dbBytes: existsSync(DB) ? statSync(DB).size + (existsSync(DB + "-wal") ? statSync(DB + "-wal").size : 0) : 0, sockets: [...sockets].map((s) => ({ host: s.key, openForS: Math.round((Date.now() - s.opened) / 1000) })) };
}
function writeResults() { const s = summary(); writeFileSync("out/results.json", JSON.stringify({ ...s, state: { ...s.state, received: s.state.received.length, sent: s.state.sent.length, qrSvg: undefined, code: undefined, note: undefined } }, null, 1)); }
setInterval(writeResults, 10_000);
async function act(name: string, body: any): Promise<string> {
  switch (name) {
    case "connect": { const r = await connect(); return r.ok ? "connecting: a QR code appears here in a moment" : "failed: " + r.error; }
    case "code": { const phone = String(body.phone ?? "").replace(/\D/g, ""); if (phone.length < 8) return "type the number with its country code, digits only"; const r = await connect(phone); return r.ok ? "asked for a pairing code" : "failed: " + r.error; }
    case "text": { const to = body.to === "me" ? "" : String(body.to ?? "").replace(/\D/g, ""); if (body.to !== "me" && to.length < 8) return "type the number with its country code, digits only"; const text = String(body.text || "hello from the App sandbox, in a line of more than forty characters"); const at = performance.now(); const r = await cmd("send-text", { to, text }); const l = r.ok ? `a text of ${text.length} characters, accepted in ${Math.round(performance.now() - at)} ms` : "FAILED text: " + r.error; state.sent.unshift(`${new Date().toLocaleTimeString()}  ${l}`); note("sent: " + l); return l; }
    case "picture": { const to = body.to === "me" ? "" : String(body.to ?? "").replace(/\D/g, ""); if (body.to !== "me" && to.length < 8) return "type the number with its country code, digits only"; mediaUntil = Date.now() + 15000; const at = performance.now(); const r = await cmd("send-image", { to, bytes: TEST_JPEG, caption: "a picture from the App sandbox" }); const l = r.ok ? `a picture of ${TEST_JPEG.length} bytes, accepted in ${Math.round(performance.now() - at)} ms (${r.value?.detail ?? ""})` : "FAILED picture: " + r.error; state.sent.unshift(`${new Date().toLocaleTimeString()}  ${l}`); note("sent: " + l); return l; }
    case "raw": { if (!TEST.length) return "only in the plumbing test"; const r = await cmd(body.name, body.args ?? {}, 30_000); return JSON.stringify(r); }
    case "approve": { const h = String(body.host ?? ""); if (!refusedHosts.has(h)) return "that host was not refused"; ALLOW.push(h.endsWith(":443") ? h.slice(0, -4) : h); refusedHosts.delete(h); note(`APPROVED by the person: ${h}`); return `approved ${h}: do the step again`; }
    case "restart": { note("restart asked by the person"); await startApp(); return "the process was stopped and started again"; }
    case "stats": { const r = await cmd("stats"); note("app stats: " + JSON.stringify(r.value ?? r.error).slice(0, 600)); return JSON.stringify(r.value ?? r.error); }
    case "unlink": { const r = await cmd("logout", {}, 60_000); note(r.ok ? "the device was unlinked by the app" : "unlink FAILED: " + r.error); await Bun.sleep(1500); stopApp(); try { await store?.destroy(); } catch { /* closed */ } store = session = null; for (const f of [DB, DB + "-wal", DB + "-shm"]) rmSync(f, { force: true }); state.paired = false; note("the kept state was deleted"); return r.ok ? "unlinked, and the kept state is deleted. Check Linked devices on the phone: it should be gone." : "the app could not unlink (" + r.error + "). The kept state is deleted: remove the device on the phone under Linked devices."; }
    case "finish": { writeResults(); stopApp(); state.finished = true; note("finished by the person"); setTimeout(() => process.exit(0), 500); return "finished. You can close this page."; }
  }
  return "unknown action";
}
Bun.serve({ hostname: "127.0.0.1", port: PORT, idleTimeout: 120, async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  if (u.pathname === "/state") return Response.json({ ...summary(), recent: recent.slice(-40) });
  if (req.method === "POST" && u.pathname.startsWith("/do/")) { const body = await req.json().catch(() => ({})); const msg = await act(u.pathname.slice(4), body).catch((e) => "failed: " + String(e).slice(0, 200)); state.note = msg; return Response.json({ msg }); }
  return new Response("not found", { status: 404 });
} });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { writeResults(); stopApp(); process.exit(0); });
note(`stand-in up; approved hosts: ${ALLOW.join(", ")}`);
if (process.env.NO_APP !== "1") await startApp();
console.log(`page: http://127.0.0.1:${PORT}/`);
