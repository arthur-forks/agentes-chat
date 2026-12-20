// The made-up outside services. All of it is a stand-in started for the measurement; nothing here is a real service.
//   5222  WebSocket over TLS on Bun.serve, no compression: /echo /sink /flood, and what it saw (/stats)
//   5226  a reader written by hand: it reads at a set pace (?rate= bytes a second), can stop for a while
//         (?pauseAt= bytes, ?pauseMs=), answers nothing and records the close frame it gets
//   5228  an echo written by hand that demands a client certificate
//   5230  a hostile service written by hand (?attack=frame|fragments|partial|pings|deflate|rsv|masked|badclose)
//   5232  a sender written by hand that closes in a chosen way after its messages; it runs in a process of its own
//         so that it can be killed (CLOSER=1)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:tls";
import { closeFrame, frame, reader } from "./wsframes.ts";

const C = "/certs";
const tls = { cert: readFileSync(C + "/server.pem"), key: readFileSync(C + "/server.key") };
const MiB = 1024 * 1024;
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const fresh = () => ({ closes: [] as any[], opens: 0, messages: 0, bytes: 0, floods: {} as Record<string, any>, slow: {} as Record<string, any>, cert: [] as any[], hostile: {} as Record<string, any>, closer: {} as Record<string, any>, names: [] as any[] });
let seen = fresh();
const open = new Set<any>();

// The opening handshake by hand over a TLS socket. `answer` may add header lines or change the status line.
function byHand(sock: any, onOpen: (path: string, rest: Buffer, head: string) => void, answer: (path: string) => { extra?: string; accept?: string } = () => ({})) {
  let head = Buffer.alloc(0);
  const onData = (d: Buffer) => {
    head = Buffer.concat([head, d]); const i = head.indexOf("\r\n\r\n"); if (i < 0) return;
    sock.off("data", onData);
    const text = head.subarray(0, i).toString("latin1"); const key = /^sec-websocket-key: *(.*)$/im.exec(text)?.[1]?.trim(); const path = text.split(" ")[1] ?? "/";
    seen.names.push({ port: sock.localPort, servername: sock.servername ?? null, host: /^host: *(.*)$/im.exec(text)?.[1]?.trim() ?? null, extensions: /^sec-websocket-extensions: *(.*)$/im.exec(text)?.[1]?.trim() ?? null, at: Date.now() }); if (seen.names.length > 80) seen.names.shift();
    const a = answer(path);
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${a.accept ?? createHash("sha1").update(key + GUID).digest("base64")}\r\n${a.extra ?? ""}\r\n`);
    onOpen(path, head.subarray(i + 4), text);
  };
  sock.on("data", onData); sock.on("error", () => {});
}
const params = (path: string) => new URL(path, "https://x").searchParams;

if (process.env.CLOSER) {
  // 5232: sends n numbered messages, then at `at` ms after the opening does `then`:
  //   closeframe  a close frame (1000 "bye") behind its messages, then waits for the answer
  //   closecut    the same, and cuts `cutMs` later if no answer came (as a service with a close timeout does); `cut=reset` drops it
  //   end         ends the connection behind its messages with no close frame
  //   reset       drops the connection at once (what is not yet sent is lost)
  //   (kill)      nothing here: the parent kills this process
  const log: Record<string, any> = {};
  createServer(tls, (sock: any) => byHand(sock, (path, rest) => {
    const q = params(path); const n = Number(q.get("n") ?? 40), size = Number(q.get("size") ?? 256 * 1024), id = q.get("id") ?? "closer", then = q.get("then") ?? "closeframe", at = Number(q.get("at") ?? 1000);
    const s = (log[id] = { n, size, then, openedAt: Date.now(), actedAt: 0, allWrittenAt: 0, gotCloseFrame: null as any, endedAt: 0, how: "", bytesWritten: 0 });
    const rd = reader({ message: () => {}, ping: () => {}, close: (code, reason) => { s.gotCloseFrame = { code, reason, at: Date.now() }; } });
    if (rest.length) rd(rest); sock.on("data", rd);
    const chunk = Buffer.alloc(size, 7);
    for (let i = 0; i < n; i++) { chunk.writeUInt32BE(i, 0); sock.write(frame(2, chunk, false), i === n - 1 ? () => { s.allWrittenAt = Date.now(); } : undefined); }
    const stamp = setInterval(() => { s.bytesWritten = sock.bytesWritten; }, 20);
    setTimeout(() => {
      s.actedAt = Date.now(); s.bytesWritten = sock.bytesWritten;
      if (then === "closeframe" || then === "closecut") { sock.write(closeFrame(Number(q.get("code") ?? 1000), "bye", false)); if (then === "closecut") setTimeout(() => { if (!s.gotCloseFrame) { s.cutAt = Date.now(); if (q.get("cut") === "reset") { s.how = "reset by its own close timeout"; (sock.resetAndDestroy ?? sock.destroy).call(sock); } else { s.how = "cut by its own close timeout"; sock.destroy(); } } }, Number(q.get("cutMs") ?? 2000)); }
      else if (then === "end") sock.end();
      else if (then === "reset") { s.how = "reset"; (sock.resetAndDestroy ?? sock.destroy).call(sock); }
    }, at);
    sock.on("end", () => { s.endedAt ||= Date.now(); s.how ||= "ended by the other side"; });
    sock.on("close", () => { s.endedAt ||= Date.now(); s.how ||= "closed"; clearInterval(stamp); });
    sock.on("error", (e: any) => { s.endedAt ||= Date.now(); s.how ||= "error " + (e?.code ?? e?.message); });
  })).listen(5232);
  Bun.serve({ port: 5233, tls, fetch: () => Response.json({ pid: process.pid, log }) });
  console.log("closer ready, pid " + process.pid);
} else {
  Bun.serve({
    port: 5222, tls, idleTimeout: 0,
    async fetch(req, server) {
      const u = new URL(req.url);
      if (u.pathname === "/stats") return Response.json({ ...seen, open: open.size, rss: process.memoryUsage.rss() });
      if (u.pathname === "/reset") { seen = fresh(); Bun.gc(true); return new Response("ok"); }
      if (u.pathname === "/closer") { const r = await fetch("https://127.0.0.1:5233/", { tls: { rejectUnauthorized: false } } as never).then((x) => x.json(), () => null); return Response.json(r); }
      if (u.pathname === "/kill-closer") { const at = Date.now(); closer?.kill("SIGKILL"); return Response.json({ killedAt: at }); }
      if (u.pathname === "/redirect") return new Response(null, { status: 307, headers: { location: "wss://elsewhere.relay.example:5223/echo" } });
      if (u.pathname === "/refuse") return new Response("the service says no", { status: Number(u.searchParams.get("status") ?? 401) });
      const offered = req.headers.get("sec-websocket-protocol")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
      const pick = u.searchParams.get("pick") ?? offered.at(-1);
      const data = { path: u.pathname, q: u.searchParams, timer: null as any };
      if (server.upgrade(req, { data, headers: pick && pick !== "none" ? { "Sec-WebSocket-Protocol": pick } : undefined })) return;
      return new Response("not a websocket", { status: 400 });
    },
    websocket: {
      idleTimeout: 0, maxPayloadLength: 512 * MiB, backpressureLimit: 0, sendPings: false, perMessageDeflate: false,
      open(ws: any) {
        seen.opens++; open.add(ws);
        if (ws.data.path !== "/flood") return;
        // A fast service: n messages of `size` bytes, each numbered, handed to the socket as fast as it takes them.
        const q = ws.data.q as URLSearchParams; const n = Number(q.get("n") ?? 100), size = Number(q.get("size") ?? MiB), id = q.get("id") ?? "flood";
        const f = (seen.floods[id] = { n, size, sent: 0, startedAt: Date.now(), allHandedAt: 0, drainedAt: 0, closed: null as any, sentAt: [] as number[] });
        const chunk = new Uint8Array(size).fill(7); const view = new DataView(chunk.buffer);
        const pump = () => {
          if (f.closed) return;
          while (f.sent < n && ws.getBufferedAmount() < MiB) { view.setUint32(0, f.sent); ws.send(chunk); f.sent++; f.sentAt.push(Date.now()); }
          if (f.sent < n) { ws.data.timer = setTimeout(pump, 2); return; }
          if (!f.allHandedAt) f.allHandedAt = Date.now();
          if (ws.getBufferedAmount() > 0) { ws.data.timer = setTimeout(pump, 2); return; }
          f.drainedAt = Date.now();
        };
        ws.data.flood = f; setTimeout(pump, Number(q.get("delay") ?? 0));
      },
      message(ws: any, m) {
        seen.messages++; seen.bytes += typeof m === "string" ? Buffer.byteLength(m) : m.byteLength;
        if (ws.data.flood) { ws.data.flood.gotAt ??= []; ws.data.flood.gotAt.push(Date.now()); }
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
  Bun.serve({ port: 5223, tls, fetch(req, server) { return server.upgrade(req) ? undefined : new Response("elsewhere"); }, websocket: { message() {} } });

  // 5226: a paced reader. It keeps what it saw under the `id` in the address.
  createServer(tls, (sock: any) => byHand(sock, (path, rest) => {
    const q = params(path); const rate = Number(q.get("rate") ?? 0), ms = Number(q.get("ms") ?? 0), id = q.get("id") ?? "slow"; const pauseAt = Number(q.get("pauseAt") ?? 0), pauseMs = Number(q.get("pauseMs") ?? 0);
    const s = (seen.slow[id] = { bytes: 0, messages: 0, openedAt: Date.now(), closeFrame: null as any, endedAt: 0, how: "", lastMessageAt: 0, pausedFrom: 0, pausedTo: 0, afterStop: 0, markAt: 0 });
    const rd = reader({ message: () => { s.messages++; s.lastMessageAt = Date.now(); }, ping: () => {}, close: (code, reason) => { s.closeFrame = { code, reason, at: Date.now() }; sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)); } });
    const t0 = performance.now(); let paused = false;
    const take = (d: Buffer) => {
      s.bytes += d.length; if (s.markAt && Date.now() > s.markAt) s.afterStop += d.length; rd(d);
      let wait = ms; if (rate) wait = Math.max(0, (s.bytes / rate) * 1000 - (performance.now() - t0));
      if (pauseAt && !paused && s.bytes >= pauseAt) { paused = true; s.pausedFrom = Date.now(); wait = pauseMs; setTimeout(() => { s.pausedTo = Date.now(); }, pauseMs); }
      if (wait >= 1) { sock.pause(); setTimeout(() => sock.resume(), wait); }
    };
    if (rest.length) take(rest);
    sock.on("data", take);
    sock.on("end", () => { s.endedAt ||= Date.now(); s.how ||= "ended"; });
    sock.on("close", () => { s.endedAt ||= Date.now(); s.how ||= "closed"; });
    sock.on("error", (e: any) => { s.endedAt ||= Date.now(); s.how = "error " + (e?.code ?? e?.message); });
  })).listen(5226);

  // 5228: demands a client certificate signed by the made-up root or its issuing authority, then echoes.
  createServer({ ...tls, requestCert: true, rejectUnauthorized: true, ca: [readFileSync(C + "/roots.pem")] }, (sock: any) => byHand(sock, (path, rest) => {
    const peer = sock.getPeerCertificate?.() ?? {};
    seen.cert.push({ path, authorized: sock.authorized, subject: peer.subject ?? null, issuer: peer.issuer?.CN ?? null, servername: sock.servername ?? null, at: Date.now() });
    const rd = reader({ message: (m) => void sock.write(frame(typeof m === "string" ? 1 : 2, typeof m === "string" ? Buffer.from(m) : m, false)), ping: () => {}, close: (code) => void sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)) });
    if (rest.length) rd(rest);
    sock.on("data", rd);
  })).on("tlsClientError", (e: any) => { seen.cert.push({ refused: String(e?.code ?? e?.message).slice(0, 120), at: Date.now() }); }).listen(5228);

  // 5230: the hostile service. Whatever it sends comes from one fixed 64 KiB block, so its own memory stays flat, and
  // it writes only as fast as its socket takes: `wrote` is what left its process, an upper bound on what the other
  // side took in (the kernel's buffers on both ends hold the difference).
  const BLOCK = Buffer.alloc(64 * 1024, 0x41);
  const head = (op: number, fin: boolean, n: number, rsv = 0) => { const h = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10); h[0] = (fin ? 0x80 : 0) | rsv | op; if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h.writeUInt16BE(n, 2); } else { h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); } return h; };
  createServer(tls, (sock: any) => byHand(sock, (path, rest) => {
    const q = params(path); const attack = q.get("attack") ?? "frame", bytes = Number(q.get("bytes") ?? 128 * MiB), id = q.get("id") ?? "hostile", chunk = Number(q.get("chunk") ?? 64 * 1024);
    const s = (seen.hostile[id] = { attack, bytes, openedAt: Date.now(), wrote: 0, wroteAtClose: -1, closeFrame: null as any, pongs: 0, messages: 0, endedAt: 0, how: "", firstByteAt: 0 });
    let stop = false;
    const rd = reader({ message: () => void s.messages++, ping: () => {}, close: (code, reason) => { s.closeFrame = { code, reason, at: Date.now() }; s.wroteAtClose = s.wrote; if (q.get("deaf") !== "1") { stop = true; sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)); } } }, () => void s.pongs++);
    if (rest.length) rd(rest); sock.on("data", rd);
    const gone = (how: string) => { stop = true; s.endedAt ||= Date.now(); s.how ||= how; if (s.wroteAtClose < 0) s.wroteAtClose = s.wrote; };
    sock.on("end", () => gone("ended")); sock.on("close", () => gone("closed")); sock.on("error", (e: any) => gone("error " + (e?.code ?? e?.message)));
    // writes `n` bytes of payload from the block, waiting for the socket whenever it is full
    const pour = async (n: number, each?: () => Buffer | null) => { let left = n; while (left > 0 && !stop) { const k = Math.min(left, BLOCK.length); const pre = each?.(); if (pre) sock.write(pre); const ok = sock.write(k === BLOCK.length ? BLOCK : BLOCK.subarray(0, k)); left -= k; s.wrote += k; if (!ok) await new Promise<void>((r) => { sock.once("drain", r); sock.once("close", r); }); } };
    const go = async () => {
      await new Promise((r) => setTimeout(r, Number(q.get("delay") ?? 50))); s.firstByteAt = Date.now();
      if (attack === "frame") { sock.write(head(2, true, bytes)); await pour(bytes); }
      else if (attack === "fragments") { let first = true; let left = bytes; while (left > 0 && !stop) { const k = Math.min(left, chunk); sock.write(head(first ? 2 : 0, false, k)); first = false; await pour(k); left -= k; } }
      else if (attack === "partial") { sock.write(head(2, true, bytes)); await pour(bytes - 1); }
      else if (attack === "partial-fragments") { sock.write(head(2, false, bytes - 1)); await pour(bytes - 1); }
      else if (attack === "pings") { const p = Buffer.concat([head(9, true, 125), BLOCK.subarray(0, 125)]); const many = Buffer.concat(Array.from({ length: 400 }, () => p)); let left = bytes; while (left > 0 && !stop) { const ok = sock.write(many); left -= many.length; s.wrote += many.length; if (!ok) await new Promise<void>((r) => { sock.once("drain", r); sock.once("close", r); }); } }
      else if (attack === "rsv") { sock.write(head(2, true, 5, 0x40)); sock.write("hello"); }
      else if (attack === "masked") { sock.write(frame(2, Buffer.from("hello"), true)); }
      else if (attack === "bigcontrol") { sock.write(head(9, true, 126)); await pour(126); }
      else if (attack === "badclose") { sock.write(Buffer.concat([head(8, true, 1), Buffer.from([3])])); }
      else if (attack === "badutf8") { sock.write(Buffer.concat([head(1, true, 3), Buffer.from([0xe2, 0x28, 0xa1])])); }
      else if (attack === "orphan") { sock.write(Buffer.concat([head(0, true, 2), Buffer.from("hi")])); }
      else if (attack === "polite") { // a well-behaved exchange in awkward shapes: a fragmented text with a ping in the middle, then an echo of each message
        sock.write(Buffer.concat([head(1, false, 3), Buffer.from("fra"), head(9, true, 4), Buffer.from("ping"), head(0, false, 3), Buffer.from("gme"), head(0, true, 3), Buffer.from("nts")]));
        sock.off("data", rd); const echo = reader({ message: (m) => { s.messages++; sock.write(frame(typeof m === "string" ? 1 : 2, typeof m === "string" ? Buffer.from(m) : m, false)); }, ping: () => {}, close: (code, reason) => { s.closeFrame = { code, reason, at: Date.now() }; sock.end(closeFrame(code === 1005 ? 1000 : code, "", false)); } }, () => void s.pongs++); sock.on("data", echo);
      }
    };
    void go();
  }, (path) => (params(path).get("attack") === "deflate" ? { extra: "Sec-WebSocket-Extensions: permessage-deflate\r\n" } : params(path).get("attack") === "badaccept" ? { accept: "bm90IHRoZSByaWdodCBhbnN3ZXI=" } : {}))).listen(5230);

  // 5232 runs in a child that is started again whenever it ends.
  let closer: any = null;
  const startCloser = () => { closer = Bun.spawn(["bun", import.meta.path], { env: { ...process.env, CLOSER: "1" }, stdout: "inherit", stderr: "inherit", onExit: () => setTimeout(startCloser, 50) }); };
  startCloser();
  console.log("services ready");
}
