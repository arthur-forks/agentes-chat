// The made-up WebSocket services. 5222: echo, a ticker, a redirect at the handshake, and what it saw (/stats).
// 5223: "elsewhere", where the redirect points; it only counts who came. 5224: a certificate for another name.
import { readFileSync } from "node:fs";
const C = "/certs";
const tls = { cert: readFileSync(C + "/server.pem"), key: readFileSync(C + "/server.key") };
const seen = { handshakes: [] as any[], closes: [] as any[], elsewhere: 0, slow: 0, frames: 0, bytes: 0, pingsSeen: 0 };
Bun.serve({
  port: 5222, tls, idleTimeout: 0,
  fetch(req, server) {
    const u = new URL(req.url);
    if (u.pathname === "/stats") return Response.json(seen);
    if (u.pathname === "/redirect") return new Response(null, { status: 307, headers: { location: "wss://elsewhere.measure.example:5223/echo" } });
    seen.handshakes.push({ path: u.pathname, host: req.headers.get("host"), authorization: req.headers.get("authorization"), origin: req.headers.get("origin"), at: Date.now() });
    const proto = req.headers.get("sec-websocket-protocol");
    if (server.upgrade(req, { data: { path: u.pathname, n: 0, timer: null as any }, headers: proto ? { "Sec-WebSocket-Protocol": proto.split(",")[0]!.trim() } : undefined })) return;
    return new Response("not a websocket", { status: 400 });
  },
  websocket: {
    idleTimeout: 960, maxPayloadLength: 64 * 1024 * 1024, sendPings: false,
    open(ws: any) { if (ws.data.path === "/ticker") ws.data.timer = setInterval(() => ws.send("tick " + ++ws.data.n), 2000); },
    message(ws: any, m) { seen.frames++; seen.bytes += typeof m === "string" ? m.length : m.byteLength; if (m === "close-me") ws.close(4100, "the service closed"); else if (ws.data.path !== "/sink") ws.send(m); },
    ping() { seen.pingsSeen++; },
    close(ws: any, code, reason) { clearInterval(ws.data.timer); seen.closes.push({ path: ws.data.path, code, reason, at: Date.now() }); },
  },
});
Bun.serve({ port: 5223, tls, fetch(req, server) { seen.elsewhere++; return server.upgrade(req) ? undefined : new Response("elsewhere"); }, websocket: { message() {} } });
Bun.serve({ port: 5224, tls: { cert: readFileSync(C + "/other.pem"), key: readFileSync(C + "/other.key") }, fetch(req, server) { return server.upgrade(req) ? undefined : new Response("other"); }, websocket: { message(ws, m) { ws.send(m); } } });
// 5226: a WebSocket service that reads slowly (a pause of 100 ms after every read) and answers nothing.
import { createHash } from "node:crypto";
import { createServer } from "node:tls";
createServer(tls, (sock) => {
  let head = Buffer.alloc(0); let open = false;
  sock.on("data", (d) => {
    if (open) { seen.slow += d.length; sock.pause(); setTimeout(() => sock.resume(), 100); return; }
    head = Buffer.concat([head, d]); const i = head.indexOf("\r\n\r\n"); if (i < 0) return;
    const key = /^sec-websocket-key: *(.*)$/im.exec(head.toString("latin1"))?.[1]?.trim();
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
    open = true; seen.slow += head.length - i - 4;
  });
  sock.on("error", () => {});
}).listen(5226);
console.log("upstream ready");
