// The server, cut down to an app's files: what an app asks (a write, a read, an outside request) comes here through the
// supervisor, and the scripts outside ask for the rest under /ops. It uses the product's own outbound guard and
// PostgreSQL file store from the image it runs in. Throwaway.
import { request as httpsRequest } from "node:https";
import { folder, bucket, TooLarge, LIMIT, type Opts, type Store } from "./store";
import { s3 } from "./s3";
import { zip, type Entry } from "./zip";
const { publicHttpsFetch, allowOutbound } = await import("/app/packages/engine/src/net-guard.ts");
allowOutbound({ hosts: ["service.test"] });   // the stand-in lives on a private network, as a self-hosted operator's own would
const ROOT = "/data/files", cfg = { endpoint: "http://bucket:9000", region: "us-east-1", bucket: "files", id: "appfiles", secret: "appfiles-local-only" };
const c = s3(cfg), stores: Record<string, Store> = { folder: folder(ROOT), bucket: bucket(c) };
let store = stores.folder, guard = "stream"; const facts = new Map<string, { size: number; crc: number }>(), last: Record<string, unknown> = {};
const opts = (q: URLSearchParams): Opts => ({ fsync: q.get("fsync") === "1", pace: +(q.get("pace") ?? 0) || undefined, atOnce: +(q.get("atonce") ?? 1), part: +(q.get("part") ?? 0) * 2 ** 20 || undefined, facts: q.get("facts") !== "0", limit: +(q.get("limit") ?? 0) || LIMIT });

// The guard as it is takes strings, bytes and form parameters. `stream` keeps every check of it and only swaps how the
// body leaves: the request it makes is handed the pieces as they come, waiting when the socket is full.
const piped = (body: AsyncIterable<Uint8Array>) => publicHttpsFetch({ request: ((o: object, cb: never) => { const req = httpsRequest(o as never, cb), end = req.end.bind(req); req.end = (() => { (async () => { for await (const x of body) if (!req.write(x)) await new Promise((r, j) => { req.once("drain", r); req.once("close", () => j(new Error("the service hung up"))); }); end(); })().catch((e) => req.destroy(e)); return req; }) as never; return req; }) as never }) as typeof fetch;
async function* form(parts: { name: string; value?: string; filename?: string; type?: string; file?: string }[], b: string) { const e = new TextEncoder(); for (const p of parts) { yield e.encode(`--${b}\r\nContent-Disposition: form-data; name="${p.name}"${p.filename ? `; filename="${p.filename}"\r\nContent-Type: ${p.type}` : ""}\r\n\r\n`); if (p.file) yield* (await store.read(p.file))!.body as unknown as AsyncIterable<Uint8Array>; else yield e.encode(p.value!); yield e.encode("\r\n"); } yield e.encode(`--${b}--\r\n`); }
async function outbound(r: Request, url: string) {
  const h: Record<string, string> = {}; for (const k of ["content-type", "content-length", "authorization"]) if (r.headers.get(k)) h[k] = r.headers.get(k)!;
  const named = r.headers.get("x-platform-form");
  if (named) { const parts = JSON.parse(named), b = "----platform-" + crypto.randomUUID(); let n = 0; for await (const x of form(parts.map((p: { file?: string }) => ({ ...p, file: undefined, value: p.file ? "" : (p as { value?: string }).value })), b)) n += x.length; for (const p of parts) if (p.file) n += (await store.size(p.file))!; return piped(form(parts, b))(url, { method: r.method, headers: { "content-type": "multipart/form-data; boundary=" + b, "content-length": String(n) } }); }
  if (guard === "today" || !r.body) return (publicHttpsFetch({}) as typeof fetch)(url, { method: r.method, headers: h, body: r.body ? new Uint8Array(await r.arrayBuffer()) : undefined });
  return piped(r.body as unknown as AsyncIterable<Uint8Array>)(url, { method: r.method, headers: h });
}

// a body that must end with its mark: the last bytes are held back until it is seen
async function* marked(src: AsyncIterable<Uint8Array>, mark: string) { const m = Buffer.from(mark); let held = Buffer.alloc(0); for await (const x of src) { if (x.length >= m.length) { if (held.length) yield held; yield x.subarray(0, x.length - m.length); held = Buffer.from(x.subarray(x.length - m.length)); } else { const b = Buffer.concat([held, x]); const k = Math.max(0, b.length - m.length); if (k) yield b.subarray(0, k); held = b.subarray(k); } } if (!held.equals(m)) throw new Error("the end mark never came"); }
const open = new Set<{ over: boolean }>();
let worst = 0, tick = performance.now(); setInterval(() => { const t = performance.now(); worst = Math.max(worst, t - tick - 5); tick = t; }, 5);
const ops: Record<string, (q: URLSearchParams, r: Request) => Promise<unknown>> = {
  set: async (q) => { if (q.get("store")) store = stores[q.get("store")!]; guard = q.get("guard") ?? guard; return { store: store.kind, guard }; },
  lag: async () => { const w = worst; worst = 0; return w; },
  last: async () => last,
  gc: async () => { Bun.gc(true); return process.memoryUsage().rss; },
  setup: async () => { for (let i = 0; i < 150; i++) { try { await fetch(cfg.endpoint, { signal: AbortSignal.timeout(300) }); break; } catch { await Bun.sleep(200); } } await c.makeBucket(); return "ok"; },
  size: async (q) => store.size(q.get("path")!),
  sha: async (q) => { const f = await store.read(q.get("path")!); if (!f) return null; const h = new Bun.CryptoHasher("sha256"); let n = 0; for await (const x of f.body as unknown as AsyncIterable<Uint8Array>) { h.update(x); n += x.length; } return { bytes: n, sha256: h.digest("hex") }; },
  left: async () => store.left(), sweep: async () => store.sweep(), del: async (q) => store.del(q.get("path")!), copy: async (q) => store.copy(q.get("from")!, q.get("to")!, q.get("how") ?? undefined),
  list: async (q) => (store.kind === "bucket" ? c.list(q.get("prefix") ?? "") : []),
  // a file made by the server itself, for the parts that need one there
  seed: async (q) => { const n = +q.get("bytes")!, b = new Uint8Array(2 ** 20); let x = +(q.get("seed") ?? 7); for (let i = 0; i < b.length; i += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x; b[i + 1] = x >> 8; b[i + 2] = x >> 16; b[i + 3] = x >> 24; } const f = await store.write(q.get("path")!, (async function* () { for (let i = 0; i < n; i += b.length) { b[0] = i / b.length; yield b.slice(0, Math.min(b.length, n - i)); } })(), { limit: 2 ** 40 }); facts.set(store.kind + q.get("path")!, f); return f; },
  // the bytes of one store carried to the other by the server
  across: async (q) => { const f = await stores[q.get("a")!].read(q.get("from")!); return stores[q.get("b")!].write(q.get("to")!, f!.body as never, { limit: +(q.get("limit") ?? 0) || LIMIT }); },
  // the product's own write of today, whole and in place
  put: async (q, r) => { const { createDiskBlobStore } = await import("/app/packages/adapters/src/blob-disk.ts"); await createDiskBlobStore(ROOT).put(q.get("path")!, new Uint8Array(await r.arrayBuffer()), { contentType: "application/octet-stream" }); return "ok"; },
  "put-read": async (q) => { const { createDiskBlobStore } = await import("/app/packages/adapters/src/blob-disk.ts"); const s = createDiskBlobStore(ROOT), k = q.get("path")!; const a = await s.stream!(k); let n = 0, sevens = 0; if (a) for await (const x of a as unknown as AsyncIterable<Uint8Array>) { n += x.length; for (let i = 0; i < x.length; i++) if (x[i] === 7) sevens++; } return { sevens, stream: a ? n : null, get: (await s.get(k))?.body.length ?? null, listed: (await s.list(k)).length }; },
  pack: async (q) => { const n = +q.get("n")!, of = +(q.get("of") ?? n), known = q.get("known") === "1"; const files: Entry[] = Array.from({ length: n }, (_, i) => { const p = `src/${i % of}`, f = facts.get(store.kind + p)!; return { name: `docs/document ${String(i).padStart(6, "0")}.bin`, size: f.size, crc: known ? f.crc : undefined, open: async () => (await store.read(p))!.body as unknown as AsyncIterable<Uint8Array> }; });
    return store.write(q.get("to")!, zip(files, { large: (q.get("large") as "auto") ?? "auto", deflate: +(q.get("deflate") ?? 0) }), { ...opts(q), limit: +(q.get("limit") ?? 2 ** 30) }); },
  // ends=1: when the call's time is up the server also ends what the call still has open here (ADR 0402 section 6)
  call: async (q, r) => { if (q.get("ends") === "1") setTimeout(() => { for (const x of open) x.over = true; }, +q.get("within")!); const x = await fetch(`http://sandbox:8081/call?${q}`, { signal: q.get("within") ? AbortSignal.timeout(+q.get("within")!) : r.signal, timeout: false } as RequestInit); return x.headers.get("content-type")?.includes("json") ? x.json() : { status: x.status, text: await x.text() }; },
};
try { const more = await import("./more"); Object.assign(ops, more.ops({ stores, c, now: () => store })); } catch (e) { console.log("no more ops: " + e); }

Bun.serve({ port: 8080, idleTimeout: 0, maxRequestBodySize: 2 ** 40, fetch: async (r) => {
  const u = new URL(r.url), q = u.searchParams, host = r.headers.get("x-app-host") ?? r.headers.get("host") ?? "";
  if (u.pathname.startsWith("/ops/")) { const f = ops[u.pathname.slice(5)]; try { return Response.json((await f(q, r)) ?? null); } catch (e) { return Response.json({ failed: String(e).slice(0, 400) }); } }
  if (host !== "files.platform" && !u.pathname.startsWith("/files")) { try { const a = await outbound(r, `${r.headers.get("x-forwarded-proto") ?? "https"}://${host}${u.pathname}${u.search}`); return new Response(a.body, { status: a.status, headers: a.headers }); } catch (e) { last.outbound = String(e).slice(0, 300); return Response.json({ code: "outbound_failed", message: String(e).slice(0, 200) }, { status: 502 }); } }
  const path = q.get("path")!;
  if (r.method === "PUT") {
    const length = r.headers.get("content-length"), o = opts(q); const mine = { over: false }; open.add(mine); last.length = length; last.how = r.headers.get("transfer-encoding"); last.got = 0;
    // refused from its size, before a byte is read
    if (length && +length > o.limit!) { last.write = "refused"; return Response.json({ code: "message_too_large" }, { status: 413 }); }
    try { const counting = (async function* () { for await (const x of (r.body ?? []) as unknown as AsyncIterable<Uint8Array>) { if (mine.over) throw new Error("the call is over"); last.got = (last.got as number) + x.length; yield x; } })();
      const f = await store.write(path, r.headers.get("x-end-mark") ? marked(counting, r.headers.get("x-end-mark")!) : counting, o); if (length && f.size !== +length && q.get("check") !== "0") { await store.del(path); throw new Error(`${f.size} bytes came of ${length}`); } last.write = f; return Response.json({ path, ...f }); }
    catch (e) { last.write = "failed: " + String(e).slice(0, 200); return Response.json(e instanceof TooLarge ? { code: "message_too_large" } : { code: "broken", message: String(e).slice(0, 200) }, { status: e instanceof TooLarge ? 413 : 400 }); } finally { open.delete(mine); }
  }
  const f = await store.read(path); if (!f) return Response.json({ code: "not_found" }, { status: 404 });
  return new Response(f.body, { headers: { "content-type": "application/octet-stream", "x-size": String(f.size), ...(q.get("length") === "0" ? {} : { "content-length": String(f.size) }) } });
} } as never);
console.log("server up");
