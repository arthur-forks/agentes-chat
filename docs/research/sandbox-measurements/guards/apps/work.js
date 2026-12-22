// The calls every measured app has. `more` holds what a library's app adds. Addresses are made up: whatever an app
// asks for reaches the stand-in behind its one outbound socket.
import { createHash, randomBytes, scryptSync, generateKeyPairSync, sign, verify, createCipheriv, createDecipheriv } from "node:crypto";
import { gzipSync, gunzipSync, brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { writeFileSync, readFileSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import http from "node:http";
const OUT = "https://service.example", MB = 2 ** 20;
const kept = [];
const rows = async (kb) => (await fetch(`${OUT}/rows?kb=${kb}`)).json();
const wait = async (ms) => { await (await fetch(`${OUT}/wait?ms=${ms}`)).text(); };
const spin = (n) => { let x = 1; for (let i = 0; i < n; i++) x = (Math.imul(x, 31) + i) | 0; return x; };
const same = (a, b, what) => { if (a !== b) throw new Error(`${what}: ${String(a).slice(0, 60)} is not ${String(b).slice(0, 60)}`); };
// about one MB of heap a round, in several shapes; `rows` keeps what a database call answered, parsed
const fill = {
  typed: async (q) => { kept.push(new Uint8Array(+(q.step ?? 16) * MB).fill(1)); return +(q.step ?? 16); },
  arrays: async () => { const a = new Array(262144); for (let i = 0; i < a.length; i++) a[i] = i; kept.push(a); return 1; },
  objects: async () => { const a = []; for (let i = 0; i < 26000; i++) a.push({ id: i, on: true, next: { id: i } }); kept.push(a); return 1; },
  strings: async (_, n) => { for (let i = 0; i < 1000; i++) kept.push(String(n * 1000 + i).padStart(1040, "x")); return 1; },
  rows: async () => { kept.push(await rows(1024)); return 1; },
};
const calls = {
  async hello(q) { return "hi " + q.id; },
  // keeps `mb` more of a shape, whatever was kept before
  async fill(q) { let n = 0; const mb = +(q.mb ?? 1e6); while (n < mb) n += await fill[q.shape](q, n); if (q.stay) await wait(+q.stay); return "held " + n; },
  async drop() { kept.length = 0; return "dropped"; },
  async wait(q) { await wait(+q.ms); return "waited"; },
  // an honest read: `kb` of rows from the database, held while a second call takes `ms`, and a small answer
  async read(q) { const r = await rows(+q.kb); if (q.ms) await wait(+q.ms); let sum = 0; for (const x of r) sum += x.c0 ?? 0; return "rows " + r.length + " sum " + sum; },
  async spin(q) { return "spun " + spin(+q.n); },
  // two pieces of computing with a database call between them
  async steps(q) { for (let i = 0; i < +(q.times ?? 2); i++) { spin(+q.n); await wait(+(q.ms ?? 5)); } return "done"; },
  async echo(_, req) { const b = await req.arrayBuffer(); await wait(300); return new Response(b); },
  async upload(q) { const r = await fetch(`${OUT}/take`, { method: "POST", body: new Uint8Array(+q.kb * 1024).fill(3) }); same(await r.text(), String(+q.kb * 1024), "upload"); return "sent"; },
  // a WebSocket: n messages there and back, then a clean close
  async socket(q) {
    const ws = new WebSocket("wss://service.example/ws"); await new Promise((ok, no) => { ws.addEventListener("open", ok); ws.addEventListener("error", () => no(new Error("the socket did not open"))); });
    for (let i = 0; i < +(q.n ?? 20); i++) { const back = new Promise((ok, no) => { ws.addEventListener("message", (e) => ok(e.data), { once: true }); ws.addEventListener("close", (e) => no(new Error("closed " + e.code)), { once: true }); }); const m = "m" + i + "x".repeat((i % 50) * 100); ws.send(m); same(await back, m, "socket"); if (q.gap) await new Promise((r) => setTimeout(r, +q.gap)); }
    ws.close(1000); return "socket done";
  },
  // what a real app leans on, each checked against itself
  async kit(q) {
    const a = randomBytes(+(q.bytes ?? 60_000)), hash = (x) => createHash("sha256").update(x).digest("hex");
    same(hash(gunzipSync(gzipSync(a))), hash(a), "gzip"); same(hash(brotliDecompressSync(brotliCompressSync(a.subarray(0, 20_000)))), hash(a.subarray(0, 20_000)), "brotli");
    const key = scryptSync("made-up", "salt", 32), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv), sealed = Buffer.concat([c.update(a), c.final()]), d = createDecipheriv("aes-256-gcm", key, iv); d.setAuthTag(c.getAuthTag()); same(hash(Buffer.concat([d.update(sealed), d.final()])), hash(a), "aes");
    const pair = generateKeyPairSync("ed25519"); same(verify(null, a, pair.publicKey, sign(null, a, pair.privateKey)), true, "sign");
    const ec = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]), s = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, ec.privateKey, a); same(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ec.publicKey, s, a), true, "ecdsa");
    mkdirSync("/tmp/k", { recursive: true }); writeFileSync("/tmp/k/a", a); same(hash(readFileSync("/tmp/k/a")), hash(a), "file"); same(readdirSync("/tmp/k").length, 1, "folder"); rmSync("/tmp/k", { recursive: true });
    const z = await new Response(new Response(a).body.pipeThrough(new CompressionStream("gzip")).pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(); same(hash(new Uint8Array(z)), hash(a), "stream");
    const text = await new Promise((ok, no) => http.get("http://service.example/hello", (r) => { let t = ""; r.on("data", (x) => (t += x)); r.on("end", () => ok(t)); }).on("error", no)); same(text, "hello", "node:http");
    await new Promise((r) => setTimeout(r, 20)); return "kit fine";
  },
};
export const serve = (more) => ({ async fetch(req) {
  const u = new URL(req.url), q = Object.fromEntries(u.searchParams), f = { ...calls, ...more }[u.pathname.slice(1)];
  if (!f) return new Response("no such call", { status: 404 });
  try { const r = await f(q, req); return r instanceof Response ? r : new Response(r); } catch (e) { return new Response("CAUGHT " + (e?.stack ?? e), { status: 500 }); }
} });
