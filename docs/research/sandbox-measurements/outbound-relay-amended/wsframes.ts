// The stand-in services' side of RFC 6455, for the services written by hand: frames out and messages in (fragments
// joined, a ping, a pong and a close noticed). The relay's own socket does not use this file: see ownsocket.ts.
import { randomBytes } from "node:crypto";
export function frame(opcode: number, payload: Uint8Array, mask = true): Buffer {
  const n = payload.byteLength; const head = n < 126 ? 2 : n < 65536 ? 4 : 10; const out = Buffer.allocUnsafe(head + (mask ? 4 : 0) + n);
  out[0] = 0x80 | opcode;
  if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeBigUInt64BE(BigInt(n), 2); }
  if (!mask) { out.set(payload, head); return out; }
  out[1]! |= 0x80; const key = randomBytes(4); key.copy(out, head);
  for (let i = 0; i < n; i++) out[head + 4 + i] = payload[i]! ^ key[i & 3]!;
  return out;
}
export const closeFrame = (code: number, reason = "", mask = true) => { const r = Buffer.from(reason); const p = Buffer.allocUnsafe(2 + r.length); p.writeUInt16BE(code, 0); r.copy(p, 2); return frame(8, p, mask); };
export function reader(on: { message: (data: string | Buffer) => void; ping: (p: Buffer) => void; close: (code: number, reason: string) => void }, pong?: (p: Buffer) => void) {
  let buf = Buffer.alloc(0); let parts: Buffer[] = []; let kind = 0;
  return (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0]! & 0x80) !== 0, op = buf[0]! & 15, masked = (buf[1]! & 0x80) !== 0; let n = buf[1]! & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      const key = masked ? buf.subarray(at, at + 4) : null; if (masked) at += 4;
      if (buf.length < at + n) return;
      let p = buf.subarray(at, at + n); buf = buf.subarray(at + n);
      if (key) { p = Buffer.from(p); for (let i = 0; i < n; i++) p[i]! ^= key[i & 3]!; }
      if (op === 9) on.ping(p);
      else if (op === 8) on.close(p.length >= 2 ? p.readUInt16BE(0) : 1005, p.subarray(2).toString());
      else if (op === 10) pong?.(p);
      else { if (op) kind = op; parts.push(p); if (fin) { const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts); parts = []; on.message(kind === 1 ? all.toString() : Buffer.from(all)); } }
    }
  };
}
