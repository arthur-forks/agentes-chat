// The server's side of the measurement: the message relay as amended. A WebSocket's opening arrives from the App
// sandbox's supervisor; the host is checked (the approved list, then the repository's own outbound guard), the service
// is dialled at the checked address one of three ways (ups.ts), and whole messages pass both ways:
//   - toward either side, reading the other stops when 2 MiB waits and starts again at 512 KiB;
//   - a read of the app stopped for `tooSlowMs` without starting again closes the socket with 1013 too_slow;
//   - the supervisor reports an app's process that ended, and that process's sockets are closed;
//   - at a closing of the server's own both directions stop at once, what already waits for the app is delivered
//     for up to `queueWaitMs`, then the listed code is sent; the service gets 1001 behind what waits, a grace, a cut.
//   7700 Bun's global WebSocket toward the service   7702 Bun's "ws" module with maxPayload   7704 the relay's own socket
//   7701 the measurement's handle on it: numbers, settings, and the server's own closings
// Nothing here is product code.
import { publicHostAddress } from "/app/packages/engine/src/net-guard.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { dial, Refused, type Up, type UpClose, type Way } from "./ups.ts";

const MiB = 1024 * 1024;
const C = "/certs";
const LIM = { message: 8 * MiB, holdAt: 2 * MiB, releaseAt: 512 * 1024, pollMs: 10 };
// What the measurement turns. `tooSlowRule`: "stopped" is the rule as written (the read stopped for `tooSlowMs` without
// starting again); "progress" starts the time over each time the service has taken another 512 KiB. `serviceCloseWaits`: a close the service started waits for the app's queue as the
// server's own closings do (off: it is passed on at once, as the earlier relay did).
const set = { tooSlowMs: 60_000, tooSlowRule: "stopped" as "stopped" | "progress", queueWaitMs: 10_000, graceMs: 1000, shutdownMs: 15_000, restartWaits: "bounded" as "bounded" | "full", serviceCloseWaits: true, maxSockets: 100_000, paused: false };
const APPROVED = ["chat.relay.example:5222", "chat.relay.example:5226", "cert.relay.example:5228", "hostile.relay.example:5230", "closer.relay.example:5232", "othername.relay.example:5226"];
const CA = readFileSync(C + "/ca.pem", "utf8");
const CLIENT = { cert: readFileSync(C + "/client.pem", "utf8") + readFileSync(C + "/int.pem", "utf8"), key: readFileSync(C + "/client.key", "utf8") };
const STRANGER = { cert: readFileSync(C + "/stranger.pem", "utf8"), key: readFileSync(C + "/stranger.key", "utf8") };
const HOP = ["host", "x-forwarded-proto", "connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol", "x-app-ticket", "x-app-generation", "cf-connecting-ip", "cf-worker", "cf-ray", "cf-visitor", "cf-ew-via", "cdn-loop"];

type Count = { messages: number; bytes: number };
type Rec = {
  id: number; way: Way; ticket: string; generation: string; host: string; proc: number; opened: number; ws: any; up: Up;
  toApp: Count; toService: Count; dropped: number;
  paused: boolean; pauses: number; pausedMs: number; maxWaitingForApp: number; poll: any;
  held: boolean; holds: number; heldMs: number; longestHoldMs: number; heldSince: number; maxWaitingForService: number;
  // a closing of the server's own (or the app's process ended, or the service closed): from here nothing more crosses
  stop: null | { why: string; code: number; reason: string; at: number; epoch: number; waitingForApp: number; waitingForService: number; takenFromService: number; waitedMs?: number; leftForApp?: number };
  afterStop: { fromService: Count; fromApp: Count };
  appClose: any; upClose: any; sentUp: string; sentApp: string; closedBy: string; timers: any[];
};
const recs = new Set<Rec>(); const closedLog: any[] = []; const ended = new Set<string>(); const retired = new Set<string>();
let nextId = 1; let refusals: any[] = []; let stopping = false; const reports: any[] = [];

const vm = (k: string) => Number(readFileSync("/proc/self/status", "utf8").match(new RegExp(k + ":\\s+(\\d+)"))?.[1] ?? 0) * 1024;
const refuse = (status: number, word: string, extra: object = {}) => { refusals.push({ status, word, ...extra, at: Date.now() }); return Response.json({ error: word, ...extra }, { status }); };
const sizeOf = (d: unknown) => (typeof d === "string" ? Buffer.byteLength(d) : (d as ArrayBuffer).byteLength);
const waitingForApp = (r: Rec) => { try { return r.ws?.getBufferedAmount?.() ?? 0; } catch { return 0; } };
const brief = (r: Rec) => ({ id: r.id, way: r.way, ticket: r.ticket, generation: r.generation, host: r.host, proc: r.proc, openForMs: Date.now() - r.opened, toApp: r.toApp, toService: r.toService, dropped: r.dropped, waitingForApp: waitingForApp(r), waitingForService: r.up.buffered(), takenFromService: r.up.taken(), paused: r.paused, pauses: r.pauses, pausedMs: Math.round(r.pausedMs), maxWaitingForApp: r.maxWaitingForApp, held: r.held, holds: r.holds, heldMs: Math.round(r.heldMs + (r.held ? performance.now() - r.heldSince : 0)), longestHoldMs: Math.round(Math.max(r.longestHoldMs, r.held ? performance.now() - r.heldSince : 0)), maxWaitingForService: r.maxWaitingForService, stop: r.stop, afterStop: r.afterStop, appClose: r.appClose, upClose: r.upClose, sentUp: r.sentUp, sentApp: r.sentApp, closedBy: r.closedBy, dialMs: (r as any).dialMs, protocol: r.up.protocol });
const later = (r: Rec, ms: number, f: () => void) => { const t = setTimeout(f, ms); r.timers.push(t); return t; };

/** The service's side: a close frame behind what waits for it, the grace, then a cut. */
function closeUp(r: Rec, code?: number, reason?: string) {
  if (r.sentUp || r.upClose) return;
  r.sentUp = code === undefined ? "close()" : `close(${code}${reason ? `, "${reason.length > 40 ? reason.length + " characters" : reason}"` : ""})`;
  r.up.close(code, reason);
  later(r, set.graceMs, () => { if (!r.upClose) { r.sentUp += ", then a cut after the grace"; r.up.cut(); } });
}
function closeApp(r: Rec, code?: number, reason?: string) {
  if (r.sentApp || r.appClose) return;
  r.sentApp = code === undefined ? "close()" : `close(${code}${reason ? `, "${reason.length > 40 ? reason.length + " characters" : reason}"` : ""})`;
  try { if (code === undefined) r.ws.close(); else r.ws.close(code, reason); }
  catch (e) { r.sentApp += ` threw ${(e as Error).name}: ${(e as Error).message.slice(0, 90)}`; try { r.ws.close(1011, "bad_close_code"); } catch { /* gone */ } }
  later(r, set.graceMs, () => { if (!r.appClose) try { r.ws.terminate(); } catch { /* gone */ } });
}
/** From here nothing more crosses: neither side is read, and what arrives all the same is counted and dropped. */
function stopBoth(r: Rec, why: string, code: number, reason: string) {
  r.stop = { why, code, reason, at: performance.now(), epoch: Date.now(), waitingForApp: waitingForApp(r), waitingForService: r.up.buffered(), takenFromService: r.toApp.messages };
  r.closedBy ||= why === "app_ended" ? "the app's process ended" : `the server: ${why}`;
  try { r.ws.pause(); } catch { /* gone */ }
  r.up.pause();
}
/** What already waits for the app is delivered for up to `waitMs`; then `last` runs. */
function afterQueue(r: Rec, waitMs: number, last: () => void) {
  if (waitMs <= 0 || waitingForApp(r) === 0) { if (r.stop) { r.stop.waitedMs = 0; r.stop.leftForApp = waitingForApp(r); } return last(); }
  const from = performance.now();
  const t = setInterval(() => { if (waitingForApp(r) > 0 && performance.now() - from < waitMs && !r.appClose) return; clearInterval(t); if (r.stop) { r.stop.waitedMs = Math.round(performance.now() - from); r.stop.leftForApp = waitingForApp(r); } last(); }, 5);
  r.timers.push(t);
}
/** The server closes a socket for its own reasons: a listed code and word to the app, 1001 and no reason to the service. */
function shut(r: Rec, code: number, reason: string, o: { why?: string; waitMs?: number } = {}) {
  if (r.stop) return;
  stopBoth(r, o.why ?? reason, code, reason);
  closeUp(r, 1001);
  afterQueue(r, o.waitMs ?? set.queueWaitMs, () => closeApp(r, code, reason));
}
/** The supervisor's report: the process is gone, so nothing is sent to it; the service is told as at any closing. */
function appEnded(r: Rec) {
  if (r.stop) return;
  stopBoth(r, "app_ended", 0, "");
  r.sentApp = "nothing: its side is dropped"; try { r.ws.terminate(); } catch { /* gone */ }
  closeUp(r, 1001);
}
function done(r: Rec) {
  if (!r.appClose || !r.upClose || !recs.has(r)) return;
  recs.delete(r); clearInterval(r.poll); for (const t of r.timers) { clearTimeout(t); clearInterval(t); }
  closedLog.push(brief(r)); if (closedLog.length > 900) closedLog.shift();
}

async function opening(req: Request, server: any, way: Way): Promise<Response | undefined> {
  const u = new URL(req.url); const host = u.hostname.toLowerCase(); const port = Number(u.port || 443); const hostPort = `${host}:${port}`;
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("this stand-in relays WebSockets only", { status: 404 });
  if (req.headers.get("x-forwarded-proto") !== "https") return refuse(403, "host_not_approved", { detail: "not over TLS" });
  const ticket = req.headers.get("x-app-ticket") ?? u.searchParams.get("_t") ?? ""; const generation = req.headers.get("x-app-generation") ?? u.searchParams.get("_g") ?? "";
  const certWish = u.searchParams.get("_cert");
  for (const k of ["_t", "_g", "_cert"]) u.searchParams.delete(k);
  if (stopping) return refuse(503, "restarting");
  if ((ticket && ended.has(ticket)) || (generation && retired.has(generation))) return refuse(409, "stopping");
  if (set.paused) return refuse(423, "paused");
  if (!APPROVED.includes(hostPort)) return refuse(403, "host_not_approved");
  if (recs.size >= set.maxSockets) return refuse(429, "too_many_sockets", { open: recs.size });
  const found = await publicHostAddress(host);
  if (!found.ok) return refuse(403, "host_not_approved", { detail: found.reason });
  const headers: Record<string, string> = {};
  for (const [k, v] of req.headers) if (!HOP.includes(k)) headers[k] = k === "authorization" && v === "Bearer STAND-IN" ? "Bearer the-real-token" : v;
  const protocols = req.headers.get("sec-websocket-protocol")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const cert = certWish === "none" ? {} : certWish === "stranger" ? STRANGER : certWish === "client" || host === "cert.relay.example" ? CLIENT : {};
  const t0 = performance.now(); let up: Up;
  try { up = await dial(way, { address: found.address, port, host, path: u.pathname + u.search, headers, protocols, tls: { ca: CA, ...cert }, maxMessage: LIM.message }); }
  catch (e) {
    if (!(e instanceof Refused)) return refuse(502, "handshake_failed", { reason: "no_answer", detail: String((e as Error).message).slice(0, 160) });
    if (e.reason === "status" && e.status! >= 300 && e.status! < 400) return refuse(502, "redirected", { status: e.status, whereTheServiceKnows: e.location ? "the way read where it pointed (not passed on)" : "the way did not say where it pointed" });
    return refuse(502, "handshake_failed", { reason: e.reason, ...(e.status ? { status: e.status } : {}), detail: e.detail.slice(0, 200) });
  }
  if (way === "own") up.pause(); // until the app's side is open, nothing is read from the service
  const r: Rec = { id: nextId++, way, ticket, generation, host: hostPort, proc: server.requestIP(req)?.port ?? 0, opened: Date.now(), ws: null, up, toApp: { messages: 0, bytes: 0 }, toService: { messages: 0, bytes: 0 }, dropped: 0, paused: false, pauses: 0, pausedMs: 0, maxWaitingForApp: 0, poll: null, held: false, holds: 0, heldMs: 0, longestHoldMs: 0, heldSince: 0, maxWaitingForService: 0, stop: null, afterStop: { fromService: { messages: 0, bytes: 0 }, fromApp: { messages: 0, bytes: 0 } }, appClose: null, upClose: null, sentUp: "", sentApp: "", closedBy: "", timers: [] };
  (r as any).dialMs = +(performance.now() - t0).toFixed(1);
  if (server.upgrade(req, { data: r, headers: up.protocol ? { "Sec-WebSocket-Protocol": up.protocol } : undefined })) return undefined;
  up.close(1000); setTimeout(() => up.cut(), 1000);
  return new Response("the app's side is no WebSocket", { status: 400 });
}

/** A message from the service. When 2 MiB waits for the app, reading the service stops; it starts again at 512 KiB. */
function down(r: Rec, d: any) {
  const n = sizeOf(d);
  if (r.stop || r.appClose) { if (r.stop) { r.afterStop.fromService.messages++; r.afterStop.fromService.bytes += n; } return; }
  // Only the global WebSocket gets this far with a message over the limit: the other two ways refuse it themselves.
  if (n > LIM.message) return shut(r, 1009, "message_too_big", { why: "message_too_big, from the service (checked after the whole message arrived)" });
  const sent = r.ws.send(d); r.toApp.messages++; r.toApp.bytes += n;
  if (sent === 0 && n > 0 && r.ws.readyState === 1) r.dropped++;
  const waiting = waitingForApp(r); if (waiting > r.maxWaitingForApp) r.maxWaitingForApp = waiting;
  if (r.paused || waiting <= LIM.holdAt) return;
  r.paused = true; r.pauses++; const at = performance.now(); r.up.pause();
  r.poll = setInterval(() => { if (waitingForApp(r) > LIM.releaseAt && !r.appClose && !r.stop && !r.upClose) return; clearInterval(r.poll); r.paused = false; r.pausedMs += performance.now() - at; if (!r.stop) r.up.resume(); }, LIM.pollMs);
}
/** A message from the app. When 2 MiB waits for the service, reading the app stops; a stop that lasts `tooSlowMs` closes. */
function upward(r: Rec, m: string | Buffer) {
  const n = sizeOf(m);
  if (r.stop || r.upClose) { if (r.stop) { r.afterStop.fromApp.messages++; r.afterStop.fromApp.bytes += n; } return; }
  r.up.send(m); r.toService.messages++; r.toService.bytes += n;
  const waiting = r.up.buffered(); if (waiting > r.maxWaitingForService) r.maxWaitingForService = waiting;
  if (r.held || waiting <= LIM.holdAt) return;
  r.held = true; r.holds++; r.heldSince = performance.now(); r.ws.pause(); let since = r.heldSince; let mark = waiting;
  const poll = setInterval(() => {
    const lasted = performance.now() - r.heldSince;
    const over = () => { clearInterval(poll); r.held = false; r.heldMs += lasted; if (lasted > r.longestHoldMs) r.longestHoldMs = lasted; };
    if (r.stop || r.upClose || r.appClose) return over();
    if (r.up.buffered() <= LIM.releaseAt) { over(); try { r.ws.resume(); } catch { /* gone */ } return; }
    if (set.tooSlowRule === "progress" && r.up.buffered() <= mark - LIM.releaseAt) { mark = r.up.buffered(); since = performance.now(); }
    if (performance.now() - since >= set.tooSlowMs) { over(); shut(r, 1013, "too_slow"); }
  }, LIM.pollMs);
  r.timers.push(poll);
}
/** The service closed, was cut, or sent what this side refuses. */
function upClosed(r: Rec, e: UpClose) {
  if (r.upClose) return;
  r.upClose = { ...e, afterMs: r.stop ? Math.round(performance.now() - r.stop.at) : null, at: Date.now() };
  if (!r.stop && !r.appClose) {
    if (e.refused) later(r, set.graceMs, () => r.up.cut()); // this side refused what the service sent: its 1009 or 1002 went out, then the cut
    if (e.refused === "message_too_big") shut(r, 1009, "message_too_big", { why: `message_too_big, from the service (refused by the ${r.way === "own" ? "relay's own socket" : '"ws" module'} at the frame's header)` });
    else {
      // The service's own close, or a cut: its code and reason pass to the app, behind what waits for the app.
      stopBoth(r, e.refused ? `the service broke the protocol (${e.refused})` : e.code === 1006 ? "the service's side was cut" : "the service closed", e.code, e.reason); r.closedBy = e.refused ? "the server: the service broke the protocol" : "the service";
      const pass = () => { if (e.code === 1006 || e.refused) { r.sentApp = "a cut"; try { r.ws.terminate(); } catch { /* gone */ } } else if (e.code === 1005) closeApp(r); else closeApp(r, e.code, e.reason); };
      afterQueue(r, set.serviceCloseWaits ? set.queueWaitMs : 0, pass);
    }
  }
  done(r);
}

const sockets = () => ({
  idleTimeout: 0, sendPings: false, maxPayloadLength: LIM.message,
  open(ws: any) {
    const r = ws.data as Rec; r.ws = ws; recs.add(r);
    r.up.onmessage = (d) => down(r, d); r.up.onclose = (e) => upClosed(r, e);
    for (const d of (r.up as any).early as unknown[]) down(r, d);
    const c = (r.up as any).closedEarly(); if (c) upClosed(r, c);
    if (r.way === "own" && !r.paused && !r.stop) r.up.resume();
  },
  message(ws: any, m: string | Buffer) { upward(ws.data, m); },
  // The app closed or its side was cut: code's own code and reason pass to the service.
  close(ws: any, code: number, reason: string) {
    const r = ws.data as Rec;
    r.appClose = { code, reason, afterMs: r.stop ? Math.round(performance.now() - r.stop.at) : null, at: Date.now() };
    if (!r.stop && !r.upClose) { r.closedBy ||= code === 1006 ? "the app's side was cut" : code === 1009 ? "the server: message_too_big, from the app (refused by Bun)" : "the app's code"; if (code === 1006 || code === 1009) closeUp(r, 1001); else if (code === 1005) closeUp(r); else closeUp(r, code, reason); }
    done(r);
  },
});
for (const [port, way] of [[7700, "global"], [7702, "ws"], [7704, "own"]] as const) Bun.serve({ port, idleTimeout: 0, fetch: (req, server) => opening(req, server, way), websocket: sockets() } as never);

/** A restart. Every socket closes with 1012 restarting, and the process is gone when the shutdown time is over. */
function restart() {
  if (stopping) return; stopping = true; const t0 = performance.now(); const epoch = Date.now();
  // "bounded": the wait for the app's queue ends half a second before the shutdown time does. "full": it is the 10 s whatever the time.
  const waitMs = set.restartWaits === "full" ? set.queueWaitMs : Math.min(set.queueWaitMs, Math.max(0, set.shutdownMs - 500));
  const all = [...recs]; for (const r of all) shut(r, 1012, "restarting", { waitMs });
  const leave = () => { try { writeFileSync("/tmp/last-run.json", JSON.stringify({ orderedAt: epoch, leftAfterMs: Math.round(performance.now() - t0), shutdownMs: set.shutdownMs, restartWaits: set.restartWaits, waitMs, stillOpen: recs.size, sockets: [...all].map(brief) })); } catch { /* no place to write */ } process.exit(0); };
  const watch = setInterval(() => { if (recs.size === 0) { clearInterval(watch); leave(); } }, 5);
  setTimeout(leave, set.shutdownMs);
}
process.on("SIGTERM", restart);

const pick = (u: URL) => [...recs].filter((r) => (u.searchParams.has("ticket") ? r.ticket === u.searchParams.get("ticket") : u.searchParams.has("generation") ? r.generation === u.searchParams.get("generation") : true));
Bun.serve({ port: 7701, idleTimeout: 0, async fetch(req) {
  const u = new URL(req.url); const q = u.searchParams;
  switch (u.pathname) {
    case "/stats": return Response.json({ pid: process.pid, rss: vm("VmRSS"), peak: vm("VmHWM"), cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000), open: recs.size, set, lim: LIM, bun: Bun.version, sockets: [...recs].slice(0, Number(q.get("show") ?? 12)).map(brief), closed: closedLog.slice(-Number(q.get("closed") ?? 12)), refusals: refusals.slice(-10), reports: reports.slice(-10) });
    case "/reset": Bun.gc(true); try { writeFileSync("/proc/self/clear_refs", "5"); } catch { /* the peak then counts from the start */ } closedLog.length = 0; refusals = []; reports.length = 0; return new Response("ok");
    case "/set": for (const k of ["tooSlowMs", "queueWaitMs", "graceMs", "shutdownMs", "maxSockets"] as const) if (q.has(k)) set[k] = Number(q.get(k)); if (q.has("tooSlowRule")) set.tooSlowRule = q.get("tooSlowRule") as never; if (q.has("restartWaits")) set.restartWaits = q.get("restartWaits") as never; if (q.has("serviceCloseWaits")) set.serviceCloseWaits = q.get("serviceCloseWaits") === "1"; if (q.has("paused")) set.paused = q.get("paused") === "1"; return Response.json(set);
    // These two do not wait for the app's queue: the call's code is over.
    case "/end": { const t = q.get("ticket")!; ended.add(t); const at = Date.now(); const n = pick(u); for (const r of n) shut(r, 1001, "call_ended", { waitMs: 0 }); return Response.json({ at, closed: n.length }); }
    case "/retire": { const g = q.get("generation")!; retired.add(g); const at = Date.now(); const n = pick(u); for (const r of n) shut(r, 1001, "generation_retired", { waitMs: 0 }); return Response.json({ at, closed: n.length }); }
    // The closings that wait: 4403 host_removed, 4403 account_removed (and any other code the measurement orders).
    case "/close": { const at = Date.now(); const n = pick(u); for (const r of n) shut(r, Number(q.get("code")), q.get("reason") ?? "", q.has("wait") ? { waitMs: Number(q.get("wait")) } : {}); return Response.json({ at, closed: n.length }); }
    case "/cut": { const n = pick(u); for (const r of n) { stopBoth(r, "cut", 0, ""); try { r.ws.terminate(); } catch { /* gone */ } r.up.cut(); } return Response.json({ cut: n.length }); }
    // The supervisor's report: an app's process ended, with the ports its connections to this server came from.
    case "/app-ended": { const b = (await req.json()) as { app: string; ports: number[]; exitedAt: number; killedAt?: number }; const at = Date.now(); const n = [...recs].filter((r) => b.ports.includes(r.proc)); for (const r of n) appEnded(r); reports.push({ ...b, receivedAt: at, closed: n.length }); return Response.json({ at, closed: n.length }); }
  }
  return new Response("?", { status: 404 });
} });
console.log(`relay ready, Bun ${Bun.version}, pid ${process.pid}`);
