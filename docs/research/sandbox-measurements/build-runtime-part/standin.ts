// The stand-in for the server and for every outside service, on this computer only. Every name here is made up.
//   8787  the earlier measurement's stand-in, unchanged: an echo WebSocket and Google's two addresses
//   8788  answers written byte by byte, so that header names keep their case, their order and their repeats
//   8789  the server's refusals, a socket that is closed in every way, and a sink for messages
process.argv[2] = "8787";
await import("/m/build-preset/standin.ts");
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

const RAW: Record<string, string> = {
  "/mixed": "HTTP/1.1 200 OK\r\nX-Zebra: 1\r\nContent-Type: application/json; charset=utf-8\r\nX-Made-UP: one\r\nx-made-up: two\r\nSet-Cookie: a=1; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT\r\nSet-Cookie: b=2; HttpOnly\r\nEmpty:\r\nVary: accept, origin\r\nContent-Length: 13\r\n\r\n{\"ok\":\"mixed\"}".replace("Length: 13", "Length: 14"),
  "/none": "HTTP/1.1 204 No Content\r\n\r\n",
  "/moved": "HTTP/1.1 302 Found\r\nLocation: /mixed\r\nContent-Length: 0\r\n\r\n",
};
Bun.listen({ hostname: "127.0.0.1", port: 8788, socket: { data(s, d) {
  const ask = d.toString("latin1"), path = /^\S+ (\S+)/.exec(ask)?.[1] ?? "";
  if (!path) return; // what follows an opened socket
  if (path === "/ws-broken") { // opens a WebSocket and sends a frame with an opcode that does not exist
    const key = /sec-websocket-key: *(\S+)/i.exec(ask)![1]!; s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`); setTimeout(() => s.write(new Uint8Array([0xf7, 0x02, 0x61, 0x62])), 30); return;
  } const text = RAW[path] ?? "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
  s.write(text.replace("\r\n", "\r\nConnection: close\r\n")); s.end();
} } });

let attempts: Record<string, number> = {}; let got: string[] = [];
const refuse = (code: string, host: string, reason?: string) => new Response(JSON.stringify({ what: host, ...(reason ? { reason } : {}), retryable: code === "rate_limited", message: `This app may not call ${host}` }), { status: 403, headers: { "content-type": "application/json", "x-agentes-refused": code } });
Bun.serve({
  hostname: "127.0.0.1", port: 8789, idleTimeout: 60,
  async fetch(req, server) {
    const u = new URL(req.url), h = req.headers, host = h.get("host") ?? "";
    if (u.pathname === "/attempts") { const a = attempts; attempts = {}; return Response.json(a); }
    if (u.pathname === "/got") { const g = got; got = []; return Response.json(g); }
    const tag = u.searchParams.get("tag") ?? host; attempts[tag] = (attempts[tag] ?? 0) + 1;
    if (/googleapis\.com$/.test(host) || u.pathname.startsWith("/refused")) return refuse("host_not_approved", "refused.example");
    if (u.pathname.startsWith("/failed")) return new Response("", { status: 502, headers: { "x-agentes-failed": "ECONNREFUSED" } });
    if (u.pathname === "/json") return Response.json({ ok: true }, { headers: { "x-made-up": "yes" } });
    if (u.pathname === "/bad-json") return new Response("{ not json", { headers: { "content-type": "application/json" } });
    if (u.pathname === "/missing") return Response.json({ error: "no such thing" }, { status: 404 });
    if (u.pathname === "/moved") return new Response(null, { status: 302, headers: { location: "/json" } });
    if (u.pathname === "/slow") { await Bun.sleep(2000); return new Response("late"); }
    if (u.pathname === "/gzip") return new Response(gzipSync("squeezed text"), { headers: { "content-encoding": "gzip", "content-type": "text/plain" } });
    if (u.pathname === "/big") return new Response("line one\n".repeat(20_000));
    if (u.pathname === "/post") { const b = Buffer.from(await req.arrayBuffer()); const type = h.get("content-type") ?? "none"; return Response.json({ method: req.method, type: type.replace(/boundary=.*/, "boundary=…"), body: b.toString("latin1").replace(/-{2,}[0-9a-f]{16,}(--)?|-{4,}[\w-]+/g, "--…").replace(/\r\n/g, "~").slice(0, 260) }); }
    if (u.pathname === "/headers") return Response.json({ agent: (h.get("user-agent") ?? "none").split("/")[0], accept: h.get("accept"), encoding: h.get("accept-encoding"), made: h.get("x-made-up") });
    if (u.pathname === "/ws") {
      const offered = (h.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const choice = offered.includes("v2.chat") ? "v2.chat" : offered[0];
      return server.upgrade(req, { data: { cookie: h.get("cookie"), route: h.get("x-route") }, headers: choice ? { "Sec-WebSocket-Protocol": choice } : {} }) ? undefined : new Response("expected a WebSocket", { status: 426 });
    }
    return new Response("?", { status: 404 });
  },
  websocket: {
    maxPayloadLength: 8 * 1024 * 1024, perMessageDeflate: false, backpressureLimit: 64 * 1024 * 1024,
    open(ws) { ws.send(JSON.stringify({ hello: ws.data })); },
    message(ws, m) {
      if (typeof m === "string" && m.length < 100) {
        const [verb, a, b] = m.split(" ");
        if (verb === "close") return ws.close(Number(a), b ?? "");
        if (verb === "close-and-cut") { ws.close(Number(a), b ?? ""); return ws.terminate(); }
        if (verb === "close-then-cut") { ws.close(Number(a), b ?? ""); setTimeout(() => ws.terminate(), 5); return; }
        if (verb === "say-and-close") { for (let i = 0; i < 20; i++) ws.send("n" + i); return ws.close(Number(a), b ?? ""); }
        if (verb === "cut") return ws.terminate();
      }
      const bytes = typeof m === "string" ? Buffer.from(m) : m;
      const line = `${typeof m === "string" ? "text" : "bytes"} ${bytes.length} ${createHash("sha1").update(bytes).digest("hex").slice(0, 8)}`;
      got.push(line); ws.send(line);
    },
    close(_ws, code, reason) { got.push(`close ${code} ${reason}`.trim()); },
  },
});
console.log("ready");
