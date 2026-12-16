// The server's side of the measurement: the message relay as chosen. A WebSocket's opening arrives from the App
// sandbox's supervisor; the host is checked (the approved list, then the repository's own outbound guard), the service
// is dialled with Bun's own WebSocket at the checked address with a Host header and the name in TLS, and from then on
// whole messages pass both ways under the caps. Nothing here is product code.
//   7700  the relay as written: Bun refuses a message over 8 MiB by itself, Bun's default limit on what one socket queues
//   7702  a variant: Bun takes up to 64 MiB and the relay's own code checks the 8 MiB, no limit on what a socket queues
//   7701  the measurement's handle on it: numbers, and the server's own closings
import { publicHostAddress } from "/app/packages/engine/src/net-guard.ts";
import { readFileSync } from "node:fs";

const MiB = 1024 * 1024;
const C = "/certs";
const LIM = { message: 8 * MiB, holdAt: 2 * MiB, releaseAt: 512 * 1024, tooSlow: 16 * MiB, pollMs: 10 };
// What the measurement turns: "close" is the decision as written (too much waiting for the service closes the socket),
// "hold" stops reading from the app's side instead.
// "drainFirst": at a closing of the server's own, wait (within the grace) until nothing waits for the app before the
// close frame is sent, since Bun's close() does not send what a socket still has queued.
const set = { mode: "close" as "close" | "hold", maxSockets: 100_000, paused: false, graceMs: 1000, drainFirst: false };
const APPROVED = ["chat.relay.example:5222", "chat.relay.example:5226", "chat.relay.example:5227", "cert.relay.example:5228", "reconnect.relay.example:5222", "printer.local"];
const NEEDS_RECONNECT = ["reconnect.relay.example"];
const CLIENT = { cert: readFileSync(C + "/client.pem", "utf8") + readFileSync(C + "/int.pem", "utf8"), key: readFileSync(C + "/client.key", "utf8") };
const STRANGER = { cert: readFileSync(C + "/stranger.pem", "utf8"), key: readFileSync(C + "/stranger.key", "utf8") };
const HOP = ["host", "x-forwarded-proto", "connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol", "x-app-ticket", "x-app-generation", "cf-connecting-ip", "cf-worker", "cf-ray", "cf-visitor", "cf-ew-via", "cdn-loop"];

type Rec = {
  id: number; variant: string; ticket: string; generation: string; host: string; opened: number; ws: any; up: WebSocket;
  toApp: { messages: number; bytes: number }; toService: { messages: number; bytes: number };
  paused: boolean; pauses: number; pausedMs: number; afterPause: { messages: number; bytes: number }; worstAfterPause: number; maxWaitingForApp: number; dropped: number;
  held: boolean; holds: number; heldMs: number; maxWaitingForService: number;
  closing: null | { why: string; at: number; epoch: number }; appClose: any; upClose: any; sentUp: string; sentApp: string; poll: any; killer: any;
};
const recs = new Set<Rec>(); const closedLog: any[] = []; const ended = new Set<string>(); const retired = new Set<string>();
let nextId = 1; let peak = 0; let refusals: any[] = [];
setInterval(() => { const r = process.memoryUsage.rss(); if (r > peak) peak = r; }, 10);

const refuse = (status: number, word: string, extra: object = {}) => { refusals.push({ status, word, ...extra, at: Date.now() }); return Response.json({ error: word, ...extra }, { status }); };
const sizeOf = (d: unknown) => (typeof d === "string" ? Buffer.byteLength(d) : (d as ArrayBuffer).byteLength);
const brief = (r: Rec) => ({ dialMs: (r as any).dialMs, withService: (r as any).withService, fromApp: (r as any).fromApp, id: r.id, variant: r.variant, ticket: r.ticket, generation: r.generation, host: r.host, openForMs: Date.now() - r.opened, toApp: r.toApp, toService: r.toService, waitingForApp: r.ws?.getBufferedAmount?.() ?? 0, waitingForService: r.up.bufferedAmount, pauses: r.pauses, pausedMs: Math.round(r.pausedMs), afterPause: r.afterPause, worstAfterPause: r.worstAfterPause, maxWaitingForApp: r.maxWaitingForApp, dropped: r.dropped, holds: r.holds, heldMs: Math.round(r.heldMs), maxWaitingForService: r.maxWaitingForService, closing: r.closing, appClose: r.appClose, upClose: r.upClose, sentUp: r.sentUp, sentApp: r.sentApp, held: r.held });

/** Closes the service's side, saying what Bun's client let through. */
function closeUp(r: Rec, code?: number, reason?: string) {
  if (r.sentUp) return;
  r.sentUp = code === undefined ? "close()" : `close(${code}${reason ? `, "${reason.length > 40 ? reason.length + " characters" : reason}"` : ""})`;
  try { if (code === undefined) r.up.close(); else r.up.close(code, reason); }
  catch (e) { r.sentUp += ` threw ${(e as Error).name}: ${(e as Error).message.slice(0, 90)}; `; try { r.up.close(1000, reason); r.sentUp += "sent 1000 instead"; } catch { (r.up as any).terminate?.(); r.sentUp += "cut instead"; } }
}
function closeApp(r: Rec, code?: number, reason?: string) {
  if (r.sentApp) return;
  r.sentApp = code === undefined ? "close()" : `close(${code}${reason ? `, "${reason.length > 40 ? reason.length + " characters" : reason}"` : ""})`;
  try { if (code === undefined) r.ws.close(); else r.ws.close(code, reason); }
  catch (e) { r.sentApp += ` threw ${(e as Error).name}: ${(e as Error).message.slice(0, 90)}`; try { r.ws.close(1011, "bad_close_code"); } catch { /* gone */ } }
}
/** The server closes a socket for its own reasons: a listed code and word to the app, 1001 and no reason to the service. */
function shut(r: Rec, code: number, reason: string, why = reason) {
  if (r.closing) return;
  r.closing = { why, at: performance.now(), epoch: Date.now() };
  closeUp(r, 1001);
  if (set.drainFirst && r.ws.getBufferedAmount() > 0) { const until = performance.now() + set.graceMs; const t = setInterval(() => { if (r.ws.getBufferedAmount() > 0 && performance.now() < until && !r.appClose) return; clearInterval(t); closeApp(r, code, reason); }, 5); }
  else closeApp(r, code, reason);
  r.killer = setTimeout(() => { if (!r.appClose) try { r.ws.terminate(); } catch { /* gone */ } if (!r.upClose) try { (r.up as any).terminate(); } catch { /* gone */ } }, set.graceMs + 50);
}
function done(r: Rec) {
  if (!r.appClose || !r.upClose || !recs.has(r)) return;
  recs.delete(r); clearInterval(r.poll); clearTimeout(r.killer);
  closedLog.push(brief(r)); if (closedLog.length > 700) closedLog.shift();
}

async function opening(req: Request, server: any, variant: string): Promise<Response | undefined> {
  const u = new URL(req.url); const host = u.hostname.toLowerCase(); const port = Number(u.port || 443); const hostPort = `${host}:${port}`;
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("this stand-in relays WebSockets only", { status: 404 });
  if (req.headers.get("x-forwarded-proto") !== "https") return refuse(403, "host_not_approved", { detail: "not over TLS" });
  const ticket = req.headers.get("x-app-ticket") ?? u.searchParams.get("_t") ?? ""; const generation = req.headers.get("x-app-generation") ?? u.searchParams.get("_g") ?? "";
  const compress = u.searchParams.get("_c") === "1"; const certWish = u.searchParams.get("_cert");
  for (const k of ["_t", "_g", "_c", "_cert"]) u.searchParams.delete(k);
  if ((ticket && ended.has(ticket)) || (generation && retired.has(generation))) return refuse(401, generation ? "generation_retired" : "call_ended");
  if (set.paused) return refuse(423, "app_paused");
  if (!APPROVED.includes(hostPort) && !(port === 443 && APPROVED.includes(host))) return refuse(403, "host_not_approved");
  if (NEEDS_RECONNECT.includes(host)) return refuse(409, "account_needs_reconnect");
  if (recs.size >= set.maxSockets) return refuse(429, "too_many_sockets", { open: recs.size });
  const found = await publicHostAddress(host);
  if (!found.ok) return refuse(403, "host_not_approved", { detail: found.reason });
  const headers: Record<string, string> = {};
  for (const [k, v] of req.headers) if (!HOP.includes(k)) headers[k] = k === "authorization" && v === "Bearer STAND-IN" ? "Bearer the-real-token" : v;
  const protocols = req.headers.get("sec-websocket-protocol")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const cert = certWish === "none" ? {} : certWish === "stranger" ? STRANGER : certWish === "client" || host === "cert.relay.example" ? CLIENT : {};
  const at = found.address.includes(":") ? `[${found.address}]` : found.address;
  const t0 = performance.now();
  const up = new WebSocket(`wss://${at}:${port}${u.pathname}${u.search}`, { headers: { Host: port === 443 ? host : hostPort, ...headers }, tls: { servername: host, ...cert }, ...(protocols.length ? { protocols } : {}), ...(compress ? {} : { perMessageDeflate: false }) } as never);
  up.binaryType = "arraybuffer";
  const early: unknown[] = []; up.onmessage = (e) => early.push(e.data);
  try {
    await new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error("no answer in 8 s")), 8000); up.onopen = () => { clearTimeout(t); ok(); }; up.onerror = (e: any) => { clearTimeout(t); no(new Error(String(e?.message ?? "failed").replace(/^WebSocket connection to '[^']*' failed: /, ""))); }; up.onclose = (e) => { clearTimeout(t); no(new Error("closed during the handshake, code " + e.code)); }; });
  } catch (e) {
    try { (up as any).terminate?.(); } catch { /* never opened */ }
    const m = (e as Error).message; const status = Number(/Expected 101 status code: (\d+)/.exec(m)?.[1] ?? 0);
    if (status >= 300 && status < 400) return refuse(502, "service_redirected", { status, location: null, detail: "Bun's client says the status and not where it pointed" });
    return refuse(502, "service_failed", { ...(status ? { status } : {}), detail: m.slice(0, 160) });
  }
  const r: Rec = { id: nextId++, variant, ticket, generation, host: hostPort, opened: Date.now(), ws: null, up, toApp: { messages: 0, bytes: 0 }, toService: { messages: 0, bytes: 0 }, paused: false, pauses: 0, pausedMs: 0, afterPause: { messages: 0, bytes: 0 }, worstAfterPause: 0, maxWaitingForApp: 0, dropped: 0, held: false, holds: 0, heldMs: 0, maxWaitingForService: 0, closing: null, appClose: null, upClose: null, sentUp: "", sentApp: "", poll: null, killer: null };
  (r as any).early = early; (r as any).dialMs = +(performance.now() - t0).toFixed(1); (r as any).withService = { extensions: up.extensions, protocol: up.protocol };
  (r as any).fromApp = { extensions: req.headers.get("sec-websocket-extensions"), protocols: req.headers.get("sec-websocket-protocol") };
  if (server.upgrade(req, { data: r, headers: up.protocol ? { "Sec-WebSocket-Protocol": up.protocol } : undefined })) return undefined;
  try { up.close(1000); } catch { /* gone */ }
  return new Response("the app's side is no WebSocket", { status: 400 });
}

/** Toward the app: when 2 MiB waits for it, stop reading from the service; start again at 512 KiB. */
function down(r: Rec, d: any) {
  if (r.closing || r.appClose) return;
  const n = sizeOf(d);
  if (n > LIM.message) return shut(r, 1009, "message_too_big", "message_too_big, from the service");
  if (r.paused) { r.afterPause.messages++; r.afterPause.bytes += n; (r as any).thisPause += n; r.worstAfterPause = Math.max(r.worstAfterPause, (r as any).thisPause); }
  const sent = r.ws.send(d); r.toApp.messages++; r.toApp.bytes += n;
  if (sent === 0 && n > 0 && r.ws.readyState === 1) r.dropped++;
  const waiting = r.ws.getBufferedAmount(); if (waiting > r.maxWaitingForApp) r.maxWaitingForApp = waiting;
  if (r.paused || waiting <= LIM.holdAt) return;
  r.paused = true; r.pauses++; (r as any).thisPause = 0; const at = performance.now(); (r.up as any).pause();
  r.poll = setInterval(() => { if (r.ws.getBufferedAmount() > LIM.releaseAt && !r.appClose) return; clearInterval(r.poll); r.paused = false; r.pausedMs += performance.now() - at; (r.up as any).resume(); }, LIM.pollMs);
}
/** Toward the service: past 16 MiB waiting the socket closes as too slow, or (hold) the app's side is no longer read. */
function upward(r: Rec, m: string | Buffer) {
  if (r.closing || r.upClose) return;
  const n = sizeOf(m);
  if (n > LIM.message) return shut(r, 1009, "message_too_big", "message_too_big, from the app (the relay's own check)");
  r.up.send(m); r.toService.messages++; r.toService.bytes += n;
  const waiting = r.up.bufferedAmount; if (waiting > r.maxWaitingForService) r.maxWaitingForService = waiting;
  if (set.mode === "close") { if (waiting > LIM.tooSlow) shut(r, 1013, "too_slow"); return; }
  if (r.held || waiting <= LIM.holdAt) return;
  r.held = true; r.holds++; const at = performance.now(); r.ws.pause();
  const poll = setInterval(() => { if (r.up.bufferedAmount > LIM.releaseAt && !r.upClose && !r.closing) return; clearInterval(poll); r.held = false; r.heldMs += performance.now() - at; try { r.ws.resume(); } catch { /* gone */ } }, LIM.pollMs);
}

const sockets = (variant: string, maxPayloadLength: number, backpressureLimit?: number) => ({
  idleTimeout: 0, sendPings: false, maxPayloadLength, ...(backpressureLimit === undefined ? {} : { backpressureLimit }),
  open(ws: any) {
    const r = ws.data as Rec; r.ws = ws; recs.add(r);
    for (const d of (r as any).early as unknown[]) down(r, d);
    r.up.onmessage = (e) => down(r, e.data);
    r.up.onerror = () => {};
    // The service closed or was cut: its own code and reason pass to the app; a cut is passed as a cut.
    r.up.onclose = (e) => {
      r.upClose = { code: e.code, reason: e.reason, wasClean: e.wasClean, afterMs: r.closing ? Math.round(performance.now() - r.closing.at) : null, at: Date.now() };
      if (!r.closing && !r.appClose) { if (e.code === 1006) { r.sentApp = "a cut"; try { ws.terminate(); } catch { /* gone */ } } else closeApp(r, e.code, e.reason); }
      done(r);
    };
  },
  message(ws: any, m: string | Buffer) { upward(ws.data, m); },
  // The app closed or its side was cut: code's own code and reason pass to the service.
  close(ws: any, code: number, reason: string) {
    const r = ws.data as Rec;
    r.appClose = { code, reason, afterMs: r.closing ? Math.round(performance.now() - r.closing.at) : null, at: Date.now() };
    if (!r.closing && !r.upClose) { if (code === 1006) closeUp(r, 1001); else if (code === 1005) closeUp(r); else closeUp(r, code, reason); }
    if (!r.upClose && !r.killer) r.killer = setTimeout(() => { if (!r.upClose) try { (r.up as any).terminate(); } catch { /* gone */ } }, set.graceMs);
    done(r);
  },
});
Bun.serve({ port: 7700, idleTimeout: 0, fetch: (req, server) => opening(req, server, "as written"), websocket: sockets("as written", LIM.message) } as never);
Bun.serve({ port: 7702, idleTimeout: 0, fetch: (req, server) => opening(req, server, "variant"), websocket: sockets("variant", 64 * MiB, 0) } as never);

const pick = (u: URL) => [...recs].filter((r) => (u.searchParams.has("ticket") ? r.ticket === u.searchParams.get("ticket") : u.searchParams.has("generation") ? r.generation === u.searchParams.get("generation") : true));
Bun.serve({ port: 7701, idleTimeout: 0, fetch(req) {
  const u = new URL(req.url); const q = u.searchParams;
  switch (u.pathname) {
    case "/stats": return Response.json({ rss: process.memoryUsage.rss(), peak, cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000), heap: process.memoryUsage().heapUsed, open: recs.size, set, lim: LIM, bun: Bun.version, sockets: [...recs].slice(0, Number(q.get("show") ?? 12)).map(brief), closed: closedLog.slice(-Number(q.get("closed") ?? 12)), refusals: refusals.slice(-10) });
    case "/reset": Bun.gc(true); peak = process.memoryUsage.rss(); closedLog.length = 0; refusals = []; return new Response("ok");
    case "/set": if (q.has("mode")) set.mode = q.get("mode") as never; if (q.has("maxSockets")) set.maxSockets = Number(q.get("maxSockets")); if (q.has("paused")) set.paused = q.get("paused") === "1"; if (q.has("grace")) set.graceMs = Number(q.get("grace")); if (q.has("drainFirst")) set.drainFirst = q.get("drainFirst") === "1"; return Response.json(set);
    // a call ended, or a Listener copy's generation was retired: everything it opened is closed and its next dial refused
    case "/end": { const t = q.get("ticket")!; ended.add(t); const at = Date.now(); const n = pick(u); for (const r of n) shut(r, Number(q.get("code") ?? 1001), q.get("reason") ?? "call_ended"); return Response.json({ at, closed: n.length }); }
    case "/retire": { const g = q.get("generation")!; retired.add(g); const at = Date.now(); const n = pick(u); for (const r of n) shut(r, Number(q.get("code") ?? 1001), q.get("reason") ?? "generation_retired"); return Response.json({ at, closed: n.length }); }
    // the server's other closings: 4403 host_removed, 4403 account_removed, 1012 restarting
    case "/close": { const at = Date.now(); const n = pick(u); for (const r of n) shut(r, Number(q.get("code")), q.get("reason") ?? ""); return Response.json({ at, closed: n.length }); }
    // both sides cut with no close frame, as a server that died would leave them
    case "/cut": { const n = pick(u); for (const r of n) { r.closing = { why: "cut", at: performance.now(), epoch: Date.now() }; try { r.ws.terminate(); } catch { /* gone */ } try { (r.up as any).terminate(); } catch { /* gone */ } } return Response.json({ cut: n.length }); }
  }
  return new Response("?", { status: 404 });
} });
console.log(`relay ready, Bun ${Bun.version}`);
