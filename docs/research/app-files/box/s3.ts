// A small S3 client that can write an object in parts, copy one inside the bucket, and list what is left unfinished.
// The signing is copied from packages/adapters/src/s3.ts (which writes whole objects only); the parts are new here.
import { createHash, createHmac } from "node:crypto";
export type Bucket = { endpoint: string; region: string; bucket: string; id: string; secret: string };
const hex = (d: string | Uint8Array) => createHash("sha256").update(d).digest("hex");
const hmac = (k: string | Buffer, d: string) => createHmac("sha256", k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const path = (p: string) => p.split("/").map(enc).join("/");
export type Http = (url: string, init: RequestInit) => Promise<Response>;
export function s3(b: Bucket, http: Http = (u, i) => fetch(u, i)) {
  const origin = new URL(b.endpoint).origin, host = new URL(b.endpoint).host;
  async function send(method: string, key: string, o: { query?: Record<string, string>; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal } = {}) {
    const p = `/${enc(b.bucket)}${key ? "/" + path(key) : ""}`, now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""), day = now.slice(0, 8);
    const sha = hex(o.body ?? new Uint8Array()), h: Record<string, string> = { host, "x-amz-content-sha256": sha, "x-amz-date": now, ...o.headers };
    const names = Object.keys(h).sort(), signed = names.join(";"), q = Object.keys(o.query ?? {}).sort().map((k) => `${enc(k)}=${enc(o.query![k])}`).join("&");
    const canon = [method, p, q, names.map((n) => `${n}:${h[n].trim()}\n`).join(""), signed, sha].join("\n"), scope = `${day}/${b.region}/s3/aws4_request`;
    const key4 = hmac(hmac(hmac(hmac("AWS4" + b.secret, day), b.region), "s3"), "aws4_request");
    const sig = createHmac("sha256", key4).update(["AWS4-HMAC-SHA256", now, scope, hex(canon)].join("\n")).digest("hex");
    const { host: _, ...rest } = h;
    const r = await http(`${origin}${p}${q ? "?" + q : ""}`, { method, body: o.body as BodyInit, headers: { ...rest, authorization: `AWS4-HMAC-SHA256 Credential=${b.id}/${scope}, SignedHeaders=${signed}, Signature=${sig}` }, signal: o.signal ?? AbortSignal.timeout(120_000) });
    if (!r.ok && !(r.status === 404 && (method === "GET" || method === "HEAD" || method === "DELETE"))) throw new Error(`s3 ${method} ${r.status} ${(await r.text()).match(/<Code>([^<]*)/)?.[1] ?? ""}`);
    return r;
  }
  const tag = (x: string, n: string) => [...x.matchAll(new RegExp(`<${n}>([^<]*)</${n}>`, "g"))].map((m) => m[1].replace(/&quot;/g, '"').replace(/&#34;/g, '"').replace(/&amp;/g, "&"));
  return {
    send,
    put: async (key: string, body: Uint8Array) => { await send("PUT", key, { body }); },
    get: async (key: string) => { const r = await send("GET", key); return r.status === 404 ? null : r; },
    head: async (key: string) => { const r = await send("HEAD", key); return r.status === 404 ? null : +r.headers.get("content-length")!; },
    del: async (key: string) => { await send("DELETE", key); },
    delMany: async (keys: string[]) => { const body = new TextEncoder().encode(`<Delete><Quiet>true</Quiet>${keys.map((k) => `<Object><Key>${k.replace(/&/g, "&amp;")}</Key></Object>`).join("")}</Delete>`); await (await send("POST", "", { query: { delete: "" }, body, headers: { "content-md5": createHash("md5").update(body).digest("base64") } })).text(); },
    copy: async (from: string, to: string) => { const t = await (await send("PUT", to, { headers: { "x-amz-copy-source": `/${b.bucket}/${path(from)}` } })).text(); if (!t.includes("ETag")) throw new Error("copy: " + t.slice(0, 200)); },
    list: async (prefix: string) => tag(await (await send("GET", "", { query: { "list-type": "2", prefix } })).text(), "Key"),
    unfinished: async (prefix = "") => tag(await (await send("GET", "", { query: { uploads: "", prefix } })).text(), "UploadId"),
    makeBucket: async () => { try { await send("PUT", ""); } catch (e) { if (!/AlreadyOwned/.test(String(e))) throw e; } },
    begin: async (key: string) => tag(await (await send("POST", key, { query: { uploads: "" } })).text(), "UploadId")[0],
    part: async (key: string, id: string, n: number, body: Uint8Array) => (await send("PUT", key, { query: { partNumber: String(n), uploadId: id }, body })).headers.get("etag")!,
    finish: async (key: string, id: string, tags: string[]) => { const t = await (await send("POST", key, { query: { uploadId: id }, body: new TextEncoder().encode(`<CompleteMultipartUpload>${tags.map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${e}</ETag></Part>`).join("")}</CompleteMultipartUpload>`) })).text(); if (t.includes("<Error>")) throw new Error("finish: " + t.slice(0, 200)); },
    abort: async (key: string, id: string) => { await send("DELETE", key, { query: { uploadId: id } }); },
  };
}
