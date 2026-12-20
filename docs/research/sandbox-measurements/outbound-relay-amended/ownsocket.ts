// A WebSocket client of the relay's own, toward an outside service: Bun.connect with TLS to the checked address with
// the name in TLS, the opening handshake written by hand with no compression offered, and RFC 6455 frames read header
// by header, so that a message over the limit is refused when its length is known and before its bytes are taken in.
// Measurement code, not product code. What it leaves out is listed in the README.
import { createHash, randomBytes } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const HEAD_MAX = 16 * 1024; // the most of an answer's status line and headers that is kept
export type Why = "tls" | "status" | "protocol" | "no_answer";
export class Refusal extends Error {
  constructor(public reason: Why, public detail: string, public status?: number, public location?: string) { super(`${reason}: ${detail}`); }
}
export type Dial = {
  address: string; port: number; host: string; path: string; headers?: Record<string, string>; protocols?: string[];
  tls?: { ca?: string; cert?: string; key?: string }; maxMessage: number; timeoutMs?: number;
};
export type Handlers = {
  message(data: string | Buffer): void;
  /** `clean` is true when both close frames crossed. `refused` says why this side ended it. `taken` is the bytes read. */
  close(e: { code: number; reason: string; clean: boolean; refused?: "message_too_big" | "protocol" | "bad_text"; detail?: string }): void;
};
export type OwnSocket = {
  protocol: string; send(data: string | Uint8Array): void; ping(): void; buffered(): number; taken(): number;
  pause(): void; resume(): void; close(code?: number, reason?: string): void; cut(): void;
  on: Handlers; stats: { pings: number; pongs: number; fragments: number; maskMs: number };
};
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const validClose = (c: number) => (c >= 1000 && c <= 1003) || (c >= 1007 && c <= 1014) || (c >= 3000 && c <= 4999);
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** One frame as a client must send it: masked with four fresh random bytes. */
export function clientFrame(opcode: number, payload: Uint8Array): Buffer {
  const n = payload.byteLength; const head = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const pad = (4 - ((head + 4) & 3)) & 3; // the payload starts on a 4-byte boundary, so it can be masked a word at a time
  const whole = Buffer.from(new ArrayBuffer(pad + head + 4 + n)); const out = whole.subarray(pad);
  out[0] = 0x80 | opcode;
  if (n < 126) out[1] = 0x80 | n; else if (n < 65536) { out[1] = 0x80 | 126; out.writeUInt16BE(n, 2); } else { out[1] = 0x80 | 127; out.writeBigUInt64BE(BigInt(n), 2); }
  const key = randomBytes(4); out.set(key, head); out.set(payload, head + 4);
  const words = new Uint32Array(whole.buffer, pad + head + 4, n >>> 2); const k = new Uint32Array(new Uint8Array(key).buffer)[0]!;
  for (let i = 0; i < words.length; i++) words[i]! ^= k;
  for (let i = n & ~3; i < n; i++) out[head + 4 + i]! ^= key[i & 3]!;
  return out;
}

export function dial(o: Dial, on: Handlers): Promise<OwnSocket> {
  return new Promise<OwnSocket>((opened, refuse) => {
    const key = randomBytes(16).toString("base64"); const protocols = o.protocols ?? [];
    let phase: "tls" | "http" | "open" | "closed" = "tls";
    let sock: any = null; let taken = 0;
    let head: Buffer = Buffer.alloc(0); // the answer's headers so far, then the bytes of a frame's header not yet whole
    // --- what waits for the service: whole frames, the first possibly half written
    const queue: Buffer[] = []; let queued = 0; let pongAt: Buffer | null = null; let midFrame = false;
    // --- the message being read
    let parts: Buffer[] = []; let total = 0; let kind = 0; // kind: 1 text, 2 binary, 0 none in progress
    let body: Buffer | null = null; let have = 0; let frameOp = 0; let frameFin = false; // the frame being read
    let paused = false; let rest: Buffer | null | undefined = null; // bytes read but not parsed while paused
    let skip = 0; // after this side's close frame the service's messages are read past, not kept
    let sentClose = false; let gotClose: { code: number; reason: string } | null = null; let ended = false; let wasOpen = false;
    let gone: null | { code: number; reason: string; clean: boolean } = null; let rites: any = null; // the connection ended while bytes waited unparsed
    const stats = { pings: 0, pongs: 0, fragments: 0, maskMs: 0 };
    const timer = setTimeout(() => fail("no_answer", `no answer in ${o.timeoutMs ?? 8000} ms`), o.timeoutMs ?? 8000);

    const fail = (reason: Why, detail: string, status?: number, location?: string) => { if (phase === "open" || phase === "closed") return; phase = "closed"; clearTimeout(timer); try { sock?.terminate(); } catch { /* gone */ } refuse(new Refusal(reason, detail, status, location)); };
    /** The socket's end as the relay hears it. The connection itself is cut a second later if the service leaves it open. */
    const finish = (e: Parameters<Handlers["close"]>[0]) => { if (ended || !wasOpen) return; ended = true; phase = "closed"; parts = []; body = null; rest = null; rites = setTimeout(() => { try { sock?.terminate(); } catch { /* gone */ } }, 1000); api.on.close(e); };
    const flush = () => {
      while (sock && queue.length) {
        const b = queue[0]!; const n = sock.write(b); if (n <= 0) return;
        queued -= n; if (n < b.length) { queue[0] = b.subarray(n); midFrame = true; return; }
        queue.shift(); midFrame = false;
      }
    };
    const put = (f: Buffer) => { queue.push(f); queued += f.length; flush(); };
    /** A pong goes ahead of the messages that wait, and only the latest unsent one is kept (RFC 6455, 5.5.3). */
    const sendPong = (p: Buffer) => {
      const f = clientFrame(10, p); const i = pongAt ? queue.indexOf(pongAt) : -1;
      if (i > 0 || (i === 0 && !midFrame)) { queued += f.length - queue[i]!.length; queue[i] = f; } else { queue.splice(midFrame ? 1 : 0, 0, f); queued += f.length; }
      pongAt = f; flush();
    };
    const closeFrame = (code?: number, reason = "") => { if (sentClose) return; sentClose = true; const r = Buffer.from(reason).subarray(0, 123); const p = code === undefined ? Buffer.alloc(0) : Buffer.concat([Buffer.from([code >> 8, code & 255]), r]); put(clientFrame(8, p)); };
    /** This side ends it: a close frame to the service, no more reading, and the reason handed up. */
    const giveUp = (refused: "message_too_big" | "protocol" | "bad_text", code: number, detail: string) => { closeFrame(code); paused = true; try { sock.pause(); } catch { /* gone */ } finish({ code, reason: "", clean: false, refused, detail }); };

    const message = () => {
      const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts, total); const text = kind === 1; parts = []; total = 0; kind = 0;
      if (!text) return api.on.message(all);
      let s: string; try { s = utf8.decode(all); } catch { return giveUp("bad_text", 1007, "a text message that is not UTF-8"); }
      api.on.message(s);
    };
    const control = (op: number, p: Buffer) => {
      if (op === 9) { stats.pings++; sendPong(p); return; }
      if (op === 10) { stats.pongs++; return; }
      if (p.length === 1) return giveUp("protocol", 1002, "a close frame of one byte");
      const code = p.length ? p.readUInt16BE(0) : 1005; let reason = "";
      if (p.length && !validClose(code)) return giveUp("protocol", 1002, `close code ${code}`);
      try { reason = utf8.decode(p.subarray(2)); } catch { return giveUp("protocol", 1002, "a close reason that is not UTF-8"); }
      gotClose = { code, reason };
      const mine = sentClose; closeFrame(code === 1005 ? undefined : code);
      if (mine) try { sock.end(); } catch { /* gone */ } // the answer to this side's close
      finish({ code, reason, clean: true }); // else the service's own close: answered, and it ends the connection
    };
    /** Reads frames out of `d`. Returns what it did not read (when paused in the middle), else null. */
    const frames = (d: Buffer): Buffer | null | undefined => {
      let at = 0;
      while (at < d.length && !ended) {
        if (paused) return Buffer.from(d.subarray(at));
        if (skip) { const k = Math.min(skip, d.length - at); skip -= k; at += k; continue; }
        if (body) { // in a frame's payload
          const k = Math.min(body.length - have, d.length - at); d.copy(body, have, at, at + k); have += k; at += k;
          if (have < body.length) return null;
          const p = body; body = null;
          if (frameOp >= 8) control(frameOp, p); else { parts.push(p); if (frameFin) message(); }
          continue;
        }
        // a header: 2 bytes, then 0, 2 or 8 of length. Kept in `head` until whole.
        const need0 = head.length < 2 ? 2 : 2 + ((head[1]! & 127) === 126 ? 2 : (head[1]! & 127) === 127 ? 8 : 0);
        const k = Math.min(need0 - head.length, d.length - at); head = head.length ? Buffer.concat([head, d.subarray(at, at + k)]) : Buffer.from(d.subarray(at, at + k)); at += k;
        if (head.length < 2) return null;
        const b0 = head[0]!, b1 = head[1]!; const len7 = b1 & 127; const need = 2 + (len7 === 126 ? 2 : len7 === 127 ? 8 : 0);
        if (head.length < need) continue;
        const fin = (b0 & 0x80) !== 0, op = b0 & 15;
        let n = len7; if (len7 === 126) n = head.readUInt16BE(2); else if (len7 === 127) { const big = head.readBigUInt64BE(2); n = big > 0x1fffffffffffffn ? Number.MAX_SAFE_INTEGER : Number(big); }
        head = Buffer.alloc(0);
        if (b0 & 0x70) return void giveUp("protocol", 1002, "a reserved bit is set, and no extension was agreed");
        if (b1 & 0x80) return void giveUp("protocol", 1002, "a masked frame from the service");
        if (op >= 8) { if (op > 10 || !fin || n > 125) return void giveUp("protocol", 1002, `a bad control frame (opcode ${op}, ${n} bytes)`); }
        else if (op > 2) return void giveUp("protocol", 1002, `opcode ${op}`);
        else if (sentClose) { skip = n; continue; }
        else if (op === 0 ? kind === 0 : kind !== 0) return void giveUp("protocol", 1002, op === 0 ? "a continuation of nothing" : "a new message inside another");
        else {
          // The bound: refused here, when the length is known, before any of this frame's payload is taken in.
          if (n > o.maxMessage - total) return void giveUp("message_too_big", 1009, `${total + n} bytes declared after ${total} taken`);
          if (op) kind = op; if (!fin || op === 0) stats.fragments++; total += n;
        }
        frameOp = op; frameFin = fin;
        if (n === 0) { if (op >= 8) control(op, Buffer.alloc(0)); else { if (fin) message(); } continue; }
        if (d.length - at >= n) { // the whole payload is in this read: no copy for a control frame, one copy for data
          const p = d.subarray(at, at + n); at += n;
          if (op >= 8) control(op, p); else { parts.push(parts.length || !fin ? Buffer.from(p) : p); if (fin) message(); }
          continue;
        }
        body = Buffer.allocUnsafeSlow(n); have = 0;
      }
      return null;
    };
    const answer = (d: Buffer) => {
      head = Buffer.concat([head, d]); const i = head.indexOf("\r\n\r\n");
      if (i < 0) { if (head.length > HEAD_MAX) fail("protocol", "the answer's headers are over 16 KiB"); return; }
      const lines = head.subarray(0, i).toString("latin1").split("\r\n"); const after = head.subarray(i + 4); head = Buffer.alloc(0);
      const status = Number(/^HTTP\/1\.1 (\d{3})(?: |$)/.exec(lines[0] ?? "")?.[1] ?? 0);
      const h = new Map<string, string>(); for (const l of lines.slice(1)) { const c = l.indexOf(":"); if (c > 0) { const k = l.slice(0, c).trim().toLowerCase(); h.set(k, h.has(k) ? h.get(k) + ", " + l.slice(c + 1).trim() : l.slice(c + 1).trim()); } }
      if (!status) return fail("protocol", "not an HTTP/1.1 answer");
      if (status !== 101) return fail("status", `status ${status}`, status, h.get("location"));
      if (h.get("upgrade")?.toLowerCase() !== "websocket" || !h.get("connection")?.toLowerCase().split(",").some((x) => x.trim() === "upgrade")) return fail("protocol", "101 without the upgrade headers");
      if (h.get("sec-websocket-accept") !== createHash("sha1").update(key + GUID).digest("base64")) return fail("protocol", "the wrong Sec-WebSocket-Accept");
      if (h.has("sec-websocket-extensions")) return fail("protocol", "an extension was answered and none was offered");
      const chosen = h.get("sec-websocket-protocol") ?? "";
      if (protocols.length ? !protocols.includes(chosen) : chosen !== "") return fail("protocol", chosen ? "a sub-protocol that was not offered" : "no sub-protocol was answered");
      phase = "open"; wasOpen = true; clearTimeout(timer); api.protocol = chosen; opened(api);
      if (after.length) queueMicrotask(() => data(Buffer.from(after)));
    };
    const data = (d: Buffer) => {
      taken += d.length;
      if (phase === "http") return answer(d);
      if (phase !== "open" || ended) return;
      if (rest) { rest = Buffer.concat([rest, d]); return; }
      rest = frames(d);
    };
    const api: OwnSocket = {
      protocol: "", on, stats,
      send(m) { if (sentClose || ended) return; const t = performance.now(); const f = typeof m === "string" ? clientFrame(1, Buffer.from(m)) : clientFrame(2, m); stats.maskMs += performance.now() - t; put(f); },
      ping() { if (!sentClose && !ended) put(clientFrame(9, Buffer.alloc(0))); },
      buffered: () => queued, taken: () => taken,
      pause() { if (paused) return; paused = true; try { sock.pause(); } catch { /* gone */ } },
      resume() { if (!paused || ended) return; paused = false; const r = rest; rest = null; if (r) rest = frames(r); if (paused) return; if (gone) return finish(gone); try { sock.resume(); } catch { /* gone */ } },
      /** A close frame behind whatever waits. From then on the service's messages are read past until its own close frame. */
      close(code, reason) { if (ended && sentClose) return; closeFrame(code, reason); parts = []; total = 0; kind = 0; if (body && frameOp < 8) { skip = body.length - have; body = null; } api.resume(); },
      cut() { clearTimeout(rites); queue.length = 0; queued = 0; try { sock?.terminate(); } catch { /* gone */ } finish({ code: 1006, reason: "", clean: false }); },
    };
    for (const [k, v] of Object.entries(o.headers ?? {})) if (!TOKEN.test(k) || /[\r\n\0]/.test(v)) return fail("protocol", `a header that cannot be sent: ${k}`);
    Bun.connect({
      hostname: o.address, port: o.port, tls: { serverName: o.host, ...o.tls },
      socket: {
        open(s) { sock = s; },
        handshake(s, ok, err) {
          sock = s;
          if (!ok || err) return fail("tls", String((err as any)?.code ?? err?.message ?? "the TLS handshake failed"));
          phase = "http";
          s.write(`GET ${o.path} HTTP/1.1\r\nHost: ${o.port === 443 ? o.host : `${o.host}:${o.port}`}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n${protocols.length ? `Sec-WebSocket-Protocol: ${protocols.join(", ")}\r\n` : ""}${Object.entries(o.headers ?? {}).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
        },
        data(_s, d) { data(d); },
        drain() { flush(); },
        end() { /* the service ended its side: `close` follows */ },
        close(_s, e) {
          fail(phase === "tls" ? "tls" : "no_answer", String((e as any)?.code ?? (e as any)?.message ?? "the connection ended before the answer"));
          clearTimeout(rites); queue.length = 0; queued = 0; sock = null;
          const how = gotClose && sentClose ? { ...gotClose, clean: true } : { code: 1006, reason: "", clean: false };
          if (rest && !ended) gone = how; else finish(how); // what was read and not yet parsed is still handed over first
        },
        error(_s, e) { fail(phase === "tls" ? "tls" : "no_answer", String((e as any)?.code ?? e?.message)); },
        connectError(_s, e) { fail("no_answer", String((e as any)?.code ?? e?.message)); },
        timeout() { /* silence is not an error here */ },
      },
    }).then((s) => { sock = s; try { (s as any).timeout(0); } catch { /* no such call */ } }, (e) => fail("no_answer", String(e?.code ?? e?.message ?? e)));
  });
}
