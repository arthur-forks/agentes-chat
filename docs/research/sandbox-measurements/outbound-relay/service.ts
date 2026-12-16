// The made-up outside services. All of it is a stand-in started for the measurement; nothing here is a real service.
//   5222  WebSocket over TLS, no compression: /echo /sink /silent /flood, a redirect and a refusal at the handshake,
//         and what it saw (/stats)
//   5227  the same service with compression (permessage-deflate) on offer
//   5223  "elsewhere", where the redirect points; it only counts who came
//   5226  a WebSocket service that reads slowly (a wait after every read) and answers nothing
//   5228  a WebSocket service that demands a client certificate
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:tls";
import { closeFrame, frame, reader } from "./wsframes.ts";

const C = "/certs";
const tls = { cert: readFileSync(C + "/server.pem"), key: readFileSync(C + "/server.key") };
const MiB = 1024 * 1024;
const fresh = () => ({ handshakes: [] as any[], closes: [] as any[], opens: 0, elsewhere: 0, messages: 0, bytes: 0, floods: {} as Record<string, any>, slow: {} as Record<string, any>, cert: [] as any[] });
let seen = fresh();
const open = new Set<any>();
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function service(port: number, perMessageDeflate: boolean) {
  Bun.serve({
    port, tls, idleTimeout: 0,
    async fetch(req, server) {
      const u = new URL(req.url);
      if (u.pathname === "/stats") return Response.json({ ...seen, open: open.size, rss: process.memoryUsage.rss() });
      if (u.pathname === "/reset") { seen = fresh(); Bun.gc(true); return new Response("ok"); }
      if (u.pathname === "/redirect") return new Response(null, { status: 307, headers: { location: "wss://elsewhere.relay.example:5223/echo" } });
      if (u.pathname === "/refuse") return new Response("the service says no", { status: Number(u.searchParams.get("status") ?? 401) });
      seen.handshakes.push({ port, path: u.pathname + u.search, headers: Object.fromEntries(req.headers), at: Date.now() });
      if (seen.handshakes.length > 60) seen.handshakes.shift();
      // The service picks the LAST sub-protocol offered, so what comes back is plainly its own choice.
      const offered = req.headers.get("sec-websocket-protocol")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
      const pick = u.searchParams.get("pick") ?? offered.at(-1);
      const data = { path: u.pathname, q: u.searchParams, port, timer: null as any };
      if (server.upgrade(req, { data, headers: pick && pick !== "none" ? { "Sec-WebSocket-Protocol": pick } : undefined })) return;
      return new Response("not a websocket", { status: 400 });
    },
    websocket: {
      idleTimeout: 0, maxPayloadLength: 512 * MiB, backpressureLimit: 0, sendPings: false, perMessageDeflate,
      open(ws: any) {
        seen.opens++; open.add(ws);
        if (ws.data.path !== "/flood") return;
        // A fast service: n messages of `size` bytes, each numbered, handed to the socket as fast as it takes them.
        const q = ws.data.q as URLSearchParams; const n = Number(q.get("n") ?? 100), size = Number(q.get("size") ?? MiB), id = q.get("id") ?? "flood";
        const f = (seen.floods[id] = { n, size, sent: 0, startedAt: Date.now(), allHandedAt: 0, drainedAt: 0, maxWaiting: 0, waitedMs: 0, longestStallMs: 0, dropped: 0, closed: null as any });
        const chunk = new Uint8Array(size).fill(7); const view = new DataView(chunk.buffer);
        let stallFrom = 0;
        const pump = () => {
          if (f.closed) return;
          while (f.sent < n && ws.getBufferedAmount() < MiB) { view.setUint32(0, f.sent); const r = ws.send(chunk); if (r === 0) f.dropped++; f.sent++; }
          const waiting = ws.getBufferedAmount(); f.maxWaiting = Math.max(f.maxWaiting, waiting);
          if (f.sent < n) { if (!stallFrom) stallFrom = performance.now(); ws.data.timer = setTimeout(pump, 2); return; }
          if (!f.allHandedAt) f.allHandedAt = Date.now();
          if (waiting > 0) { ws.data.timer = setTimeout(pump, 2); return; }
          f.drainedAt = Date.now();
        };
        const watch = setInterval(() => { if (f.closed || f.drainedAt) return clearInterval(watch); if (ws.getBufferedAmount() >= MiB) { f.waitedMs += 10; f.longestStallMs = Math.max(f.longestStallMs, stallFrom ? performance.now() - stallFrom : 0); } else stallFrom = 0; }, 10);
        ws.data.flood = f; setTimeout(pump, Number(q.get("delay") ?? 0));
      },
      message(ws: any, m) {
        seen.messages++; seen.bytes += typeof m === "string" ? Buffer.byteLength(m) : m.byteLength;
        if (typeof m === "string" && m.startsWith("close-me:")) { const [, code, ...r] = m.split(":"); const c = Number(code); if (c) ws.close(c, r.join(":")); else ws.close(); return; }
        if (m === "cut-me") return ws.terminate();
        if (typeof m === "string" && m.startsWith("big:")) { const [, bytes, wait] = m.split(":"); return void setTimeout(() => ws.send(new Uint8Array(Number(bytes)).fill(9)), Number(wait ?? 0)); }
        if (ws.data.path === "/echo") ws.send(m);
      },
      close(ws: any, code, reason) {
        open.delete(ws); clearTimeout(ws.data.timer);
        if (ws.data.flood) ws.data.flood.closed = { code, reason, at: Date.now() };
        if (ws.data.path !== "/silent") { seen.closes.push({ path: ws.data.path, code, reason, at: Date.now() }); if (seen.closes.length > 200) seen.closes.shift(); }
      },
    },
  });
}
service(5222, false);
service(5227, true);
Bun.serve({ port: 5223, tls, fetch(req, server) { seen.elsewhere++; return server.upgrade(req) ? undefined : new Response("elsewhere"); }, websocket: { message() {} } });

// The opening handshake by hand over a TLS socket, for the two services Bun.serve is not used for.
function byHand(sock: any, onOpen: (path: string, rest: Buffer) => void) {
  let head = Buffer.alloc(0);
  const onData = (d: Buffer) => {
    head = Buffer.concat([head, d]); const i = head.indexOf("\r\n\r\n"); if (i < 0) return;
    sock.off("data", onData);
    const text = head.subarray(0, i).toString("latin1"); const key = /^sec-websocket-key: *(.*)$/im.exec(text)?.[1]?.trim();
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(key + GUID).digest("base64")}\r\n\r\n`);
    onOpen(text.split(" ")[1] ?? "/", head.subarray(i + 4));
  };
  sock.on("data", onData); sock.on("error", () => {});
}

// 5226: reads `chunk` bytes' worth and then waits `ms` (defaults: whatever one read gives, 100 ms). It keeps what it
// saw under the `id` in the address: bytes, whole messages, a close frame, and when the socket ended.
createServer(tls, (sock) => byHand(sock, (path, rest) => {
  const q = new URL(path, "https://slow").searchParams; const ms = Number(q.get("ms") ?? 100); const id = q.get("id") ?? "slow";
  const s = (seen.slow[id] = { bytes: 0, messages: 0, openedAt: Date.now(), closeFrame: null as any, endedAt: 0, how: "" });
  const rd = reader({ message: () => void s.messages++, ping: () => {}, close: (code, reason) => { s.closeFrame = { code, reason, at: Date.now() }; sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)); } });
  const take = (d: Buffer) => { s.bytes += d.length; rd(d); sock.pause(); setTimeout(() => sock.resume(), ms); };
  if (rest.length) take(rest);
  sock.on("data", take);
  sock.on("end", () => { s.endedAt ||= Date.now(); s.how ||= "ended"; });
  sock.on("close", () => { s.endedAt ||= Date.now(); s.how ||= "closed"; });
  sock.on("error", (e: any) => { s.endedAt ||= Date.now(); s.how = "error " + (e?.code ?? e?.message); });
})).listen(5226);

// 5228: demands a client certificate signed by the made-up root or its issuing authority, then echoes.
createServer({ ...tls, requestCert: true, rejectUnauthorized: true, ca: [readFileSync(C + "/roots.pem")] }, (sock: any) => byHand(sock, (path, rest) => {
  const peer = sock.getPeerCertificate?.() ?? {};
  seen.cert.push({ path, authorized: sock.authorized, subject: peer.subject ?? null, issuer: peer.issuer?.CN ?? null, at: Date.now() });
  const rd = reader({ message: (m) => void sock.write(frame(typeof m === "string" ? 1 : 2, typeof m === "string" ? Buffer.from(m) : m, false)), ping: () => {}, close: (code) => void sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)) });
  if (rest.length) rd(rest);
  sock.on("data", rd);
})).on("tlsClientError", (e: any) => { seen.cert.push({ refused: String(e?.code ?? e?.message).slice(0, 120), at: Date.now() }); }).listen(5228);
console.log("services ready");
