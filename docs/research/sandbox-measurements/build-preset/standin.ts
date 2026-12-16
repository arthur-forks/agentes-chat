// A stand-in for every outside server the measurements talk to, on this computer only (127.0.0.1). It plays a
// WebSocket server that says which request headers it saw, one that refuses the opening, and the two Google
// addresses a Drive call needs: the token endpoint and the files API. Every name, key and file here is made up.
// Usage: bun standin.ts [port]
import { createVerify, generateKeyPairSync } from "node:crypto";
const port = Number(process.argv[2] ?? 8787);
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const ROBOT = "robot@made-up-project.example", TOKEN = "made-up-access-token";
const FILES = [{ id: "f1", name: "Budget.xlsx", mimeType: "application/vnd.ms-excel" }, { id: "f2", name: "Notes with a long name that goes past forty characters.txt", mimeType: "text/plain" }, { id: "f3", name: "Plano.pdf", mimeType: "application/pdf" }];
let seen: string[] = [];
const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=UTF-8" } });

Bun.serve({
  hostname: "127.0.0.1", port,
  async fetch(req, server) {
    const u = new URL(req.url); const h = req.headers;
    if (u.pathname === "/health") return new Response("ok");
    if (u.pathname === "/seen") { const s = seen; seen = []; return json(s); }
    // ---- WebSocket
    if (u.pathname === "/ws/echo") {
      const offered = (h.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const saw = { cookie: h.get("cookie"), made: h.get("x-made-up"), offered };
      const ok = server.upgrade(req, { data: { saw }, headers: offered.includes("chat") ? { "Sec-WebSocket-Protocol": "chat" } : {} });
      return ok ? undefined : new Response("expected a WebSocket", { status: 426 });
    }
    if (u.pathname === "/ws/refuse") return new Response("no such number", { status: 403 });
    // ---- Google's token endpoint: a signed assertion for an access token
    if (u.pathname === "/key") return json({ client_email: ROBOT, private_key: privateKey });
    if (u.pathname === "/token") {
      const form = new URLSearchParams(await req.text()); const [head, claims, sig] = (form.get("assertion") ?? "").split(".");
      let why = "";
      try {
        const hd = JSON.parse(b64url(head!).toString()), cl = JSON.parse(b64url(claims!).toString());
        if (hd.alg !== "RS256") why = "alg " + hd.alg; else if (cl.iss !== ROBOT) why = "iss " + cl.iss;
        else if (!createVerify("RSA-SHA256").update(head + "." + claims).verify(publicKey, b64url(sig!))) why = "signature does not verify";
        else seen.push(`token: assertion signed by ${cl.iss} verified, scope ${cl.scope}`);
      } catch (e) { why = "unreadable assertion: " + String(e).slice(0, 80); }
      if (why) { seen.push("token: refused, " + why); return json({ error: "invalid_grant", error_description: why }, 400); }
      return json({ access_token: TOKEN, token_type: "Bearer", expires_in: 3600 });
    }
    // ---- Drive
    if (u.pathname.startsWith("/drive/v3/") || u.pathname.startsWith("/upload/drive/v3/")) {
      seen.push(`drive: ${req.method} ${u.pathname}${u.search} authorization=${h.get("authorization") === "Bearer " + TOKEN ? "the token" : String(h.get("authorization"))} agent=${(h.get("x-goog-api-client") ?? "").split(" ")[0]}`);
      if (h.get("authorization") !== "Bearer " + TOKEN) return json({ error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } }, 401);
      if (u.pathname === "/drive/v3/files" && req.method === "GET") {
        const size = Number(u.searchParams.get("pageSize") ?? 100), from = Number(u.searchParams.get("pageToken") ?? 0);
        return json({ files: FILES.slice(from, from + size), ...(from + size < FILES.length ? { nextPageToken: String(from + size) } : {}) });
      }
      if (u.pathname === "/drive/v3/files/f2" && u.searchParams.get("alt") === "media") return new Response("line one\n".repeat(2000), { headers: { "content-type": "text/plain" } });
      if (u.pathname === "/drive/v3/files/missing") return json({ error: { code: 404, message: "File not found: missing.", errors: [{ reason: "notFound" }] } }, 404);
      if (u.pathname === "/upload/drive/v3/files" && req.method === "POST") {
        const body = await req.text(); const type = h.get("content-type") ?? "";
        const boundary = /boundary=(\S+)/.exec(type)?.[1] ?? ""; const parts = boundary ? body.split("--" + boundary).length - 2 : 0;
        seen.push(`drive: upload type=${type.split(";")[0]} parts=${parts} bytes=${body.length} holds the text=${body.includes("made-up file body")}`);
        return json({ id: "f9", name: /"name":"([^"]+)"/.exec(body)?.[1] ?? "?" });
      }
      return json({ error: { code: 404, message: "no such path" } }, 404);
    }
    return new Response("?", { status: 404 });
  },
  websocket: {
    open(ws) { ws.send(JSON.stringify((ws.data as { saw: unknown }).saw)); },
    message(ws, m) { if (m === "close-me") ws.close(4001, "asked"); else ws.send(m); },
  },
});
console.log("stand-in on 127.0.0.1:" + port);
