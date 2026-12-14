// The server's side of the measurement: calls through the product's outbound guard with a client certificate,
// signing with that certificate's key, and outbound WebSockets that keep the guard's guarantees, relayed both ways.
// ONLY=cert,sign,open,relay picks parts. Runs in the product's image; the guard is the repository's own file.
import { publicHostAddress, publicHttpsFetch, pinnedLookup } from "/app/packages/engine/src/net-guard.ts";
import crypto from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { closeFrame, frame, reader } from "./wsframes.ts";

const C = "/certs";
const UP = "44.55.66.10"; // the made-up services' address: public by the guard's rules, on a network that leads nowhere
const PASS = "made-up-password";
const ACCENT = "certificação-2026";
const want = (p: string) => !process.env.ONLY || process.env.ONLY.split(",").includes(p);
const say = (k: string, v: string) => console.log(k.padEnd(66) + " " + v);
const head = (t: string) => console.log("\n## " + t);
const why = (e: unknown) => { const x = e as any; return `${x?.name ?? "Error"}${x?.code ? " " + x.code : ""}: ${String(x?.message ?? x).split("\n")[0]!.slice(0, 160)}`; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pfx = (n: string) => readFileSync(`${C}/${n}.pfx`);
const sha = (b: Uint8Array | string) => crypto.createHash("sha256").update(b).digest("hex").slice(0, 16);

head("Where this ran");
say("Bun, and the guard under test", `${Bun.version}; net-guard.ts sha256 ${sha(readFileSync("/app/packages/engine/src/net-guard.ts"))}`);
say("the test authority is trusted through", `NODE_EXTRA_CA_CERTS=${process.env.NODE_EXTRA_CA_CERTS ?? "(unset)"}`);

// ---------------------------------------------------------------------------------------------------------------
// The guard with a client certificate: its own `request` option takes a wrapper that adds the TLS options. Every
// check and the pinning stay the guard's.
const withTls = (extra: object, resolve?: (h: string) => Promise<{ address: string; family: number }[]>) =>
  publicHttpsFetch({ ...(resolve ? { resolve } : {}), request: ((o: object, cb: never) => https.request({ ...o, ...extra }, cb)) as never });
const sawOf = (page: string) => (/no client certificate available/i.test(page) ? "no client certificate" : (/subject=([^\n<]+)/i.exec(page)?.[1] ?? /Subject: ([^\n<]+)/.exec(page)?.[1] ?? "?").trim());
async function call(label: string, f: typeof fetch, url: string) {
  const t = performance.now();
  try { const r = await f(url); const page = await r.text(); say(label, `status ${r.status} in ${(performance.now() - t).toFixed(0)} ms; the service saw: ${sawOf(page)}`); if (process.env.SHOW_PAGE) console.log(page.slice(0, 1500)); return true; }
  catch (e) { say(label, `refused in ${(performance.now() - t).toFixed(0)} ms: ${why(e)}`); return false; }
}

// A .pfx opened in this process with node-forge: the certificate chain and the key as PEM.
let forge: any = null;
async function unpack(file: Buffer, pass: string, utf8 = false) {
  forge ??= (await import("/app/node_modules/.bun/node-forge@1.4.0/node_modules/node-forge/lib/index.js")).default;
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(file.toString("binary"))), utf8 ? forge.util.encodeUtf8(pass) : pass);
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag][0];
  const certs = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag].map((b: any) => b.cert);
  const n = keyBag.key.n.toString(16);
  const leaf = certs.find((c: any) => c.publicKey.n.toString(16) === n);
  return { key: forge.pki.privateKeyToPem(keyBag.key) as string, cert: forge.pki.certificateToPem(leaf) as string, chain: certs.filter((c: any) => c !== leaf).map((c: any) => forge.pki.certificateToPem(c)) as string[], subject: leaf.subject.attributes.map((a: any) => `${a.shortName}=${a.value}`).join(", ") };
}

if (want("cert")) {
  head("A call with a client certificate, through the guard");
  const MTLS = "https://mtls.measure.example/";
  await call("no certificate (the control)", withTls({}), MTLS);
  await call(".pfx as it is, modern packing (AES-256, SHA-256)", withTls({ pfx: pfx("modern"), passphrase: PASS }), MTLS);
  await call(".pfx as it is, legacy packing (RC2-40 and 3DES, SHA-1)", withTls({ pfx: pfx("legacy"), passphrase: PASS }), MTLS);
  await call(".pfx as it is, 3DES packing (SHA-1)", withTls({ pfx: pfx("tripledes"), passphrase: PASS }), MTLS);
  await call(".pfx as it is, a password with accents", withTls({ pfx: pfx("accent"), passphrase: ACCENT }), MTLS);
  await call(".pfx as it is, legacy packing and a password with accents", withTls({ pfx: pfx("accentlegacy"), passphrase: ACCENT }), MTLS);
  await call(".pfx as it is, the wrong password", withTls({ pfx: pfx("modern"), passphrase: "not-it" }), MTLS);
  await call(".pfx as it is, no password given", withTls({ pfx: pfx("modern") }), MTLS);
  await call(".pfx from an authority the service does not know", withTls({ pfx: pfx("stranger"), passphrase: PASS }), MTLS);
  await call("a service that trusts the root alone: .pfx with its chain", withTls({ pfx: pfx("modern"), passphrase: PASS }), "https://mtls.measure.example:8443/");
  await call("a service that trusts the root alone: .pfx without its chain", withTls({ pfx: pfx("nochain"), passphrase: PASS }), "https://mtls.measure.example:8443/");

  head("The same .pfx unpacked first");
  for (const [name, pass] of [["modern", PASS], ["legacy", PASS], ["tripledes", PASS], ["accent", ACCENT], ["accentlegacy", ACCENT]] as const) {
    for (const utf8 of name.startsWith("accent") ? [false, true] : [false]) {
      const t = performance.now();
      try {
        const u = await unpack(pfx(name), pass, utf8); const ms = performance.now() - t;
        say(`node-forge opens ${name}.pfx${name.startsWith("accent") ? (utf8 ? " (password as UTF-8 bytes)" : " (password as it is)") : ""}`, `yes in ${ms.toFixed(0)} ms: ${u.subject}; ${u.chain.length} more certificate(s)`);
        await call(`  then cert and key through the guard (${name})`, withTls({ cert: u.cert + u.chain.join(""), key: u.key }), name === "modern" ? "https://mtls.measure.example:8443/" : MTLS);
      } catch (e) { say(`node-forge opens ${name}.pfx${name.startsWith("accent") ? (utf8 ? " (password as UTF-8 bytes)" : " (password as it is)") : ""}`, `no: ${why(e)}`); }
    }
  }
  for (const [name, extra] of [["modern", []], ["legacy", []], ["legacy", ["-legacy"]], ["modern", ["-legacy"]], ["tripledes", ["-legacy"]], ["accent", ["-legacy"]], ["accentlegacy", ["-legacy"]]] as const) {
    const t = performance.now();
    const p = Bun.spawnSync(["openssl", "pkcs12", "-in", `${C}/${name}.pfx`, "-nodes", "-passin", "stdin", ...extra], { stdin: Buffer.from((name.startsWith("accent") ? ACCENT : PASS) + "\n") });
    const out = p.stdout.toString();
    say(`the openssl program opens ${name}.pfx${extra.length ? " with -legacy" : ""}`, p.exitCode === 0 ? `yes in ${(performance.now() - t).toFixed(0)} ms: ${(out.match(/BEGIN CERTIFICATE/g) ?? []).length} certificate(s), ${(out.match(/BEGIN PRIVATE KEY/g) ?? []).length} key (the key crosses a pipe from another process)` : `no: ${p.stderr.toString().split("\n").find((l) => /error|unsupported|invalid/i.test(l))?.slice(0, 150)}`);
  }

  head("Bun's own fetch with a client certificate (not through the guard: what the runtime can do)");
  const u = await unpack(pfx("modern"), PASS);
  const bunFetch = (tlsOpt: object) => ((url: string) => fetch(url, { tls: tlsOpt } as never)) as typeof fetch;
  await call("fetch with tls: { cert, key }", bunFetch({ cert: u.cert + u.chain.join(""), key: u.key }), MTLS);
  await call("fetch with tls: { pfx, passphrase }", bunFetch({ pfx: pfx("modern"), passphrase: PASS }), MTLS);
  await call("fetch with no certificate (the control)", bunFetch({}), MTLS);

  head("What the guard still does with a certificate attached");
  const cert = { pfx: pfx("modern"), passphrase: PASS };
  await call("a name the resolver cannot find again, pinned to the checked address", withTls(cert, async () => [{ address: UP, family: 4 }]), "https://pinned.measure.example/");
  await call("a name that resolves to a private address", withTls(cert, async () => [{ address: "10.0.0.7", family: 4 }]), "https://pinned.measure.example/");
  await call("a name that resolves to a public and a private address", withTls(cert, async () => [{ address: UP, family: 4 }, { address: "169.254.169.254", family: 4 }]), "https://pinned.measure.example/");
  await call("an address typed as a number, private", withTls(cert), "https://192.168.1.1/");
  await call("http instead of https", withTls(cert), "http://mtls.measure.example/");
  try { const r = await withTls(cert)("https://chat.measure.example:5222/stats"); await r.text(); say("a call to another service with the certificate attached", `status ${r.status}: the guard ties no certificate to a host; attaching it only for the account's hosts is the caller's work`); } catch (e) { say("a call to another service with the certificate attached", "refused: " + why(e)); }

  head("One account's certificate and the next call");
  // A socket opened with a certificate must not serve a call made without one.
  const a = await call("call 1, with the certificate", withTls(cert), MTLS);
  const b = await call("call 2 right after, with no certificate", withTls({}), MTLS);
  const c = await call("call 3, with another account's certificate (unknown authority)", withTls({ pfx: pfx("stranger"), passphrase: PASS }), MTLS);
  say("a later call rode the first call's socket", a && (b || c) ? "YES: the certificate leaked across calls" : "no");
  const times: number[] = [];
  for (let i = 0; i < 20; i++) { const t = performance.now(); const r = await withTls(cert)(MTLS); await r.text(); times.push(performance.now() - t); }
  times.sort((x, y) => x - y);
  say("20 calls in a row with the certificate", `median ${times[10]!.toFixed(1)} ms, slowest ${times[19]!.toFixed(1)} ms (each a new TLS handshake that signs with the key)`);
}

// ---------------------------------------------------------------------------------------------------------------
if (want("sign")) {
  head("Signing bytes with the certificate's key, inside this process");
  const data = Buffer.from('<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><Reference URI="#lote1"/></SignedInfo>');
  for (const [label, make] of [
    ["the .pfx given to createPrivateKey", () => crypto.createPrivateKey({ key: pfx("modern"), format: "der", type: "pkcs8", passphrase: PASS })],
    ["the .pfx given to tls.createSecureContext", () => tls.createSecureContext({ pfx: pfx("modern"), passphrase: PASS })],
  ] as const) {
    try { const k = make() as any; say(label, `accepted${k?.type ? ` (a ${k.type} key)` : ", but a TLS context hands out no key and signs nothing but a handshake"}`); } catch (e) { say(label, `refused: ${why(e)}`); }
  }
  const u = await unpack(pfx("legacy"), PASS);
  const key = crypto.createPrivateKey(u.key);
  const sig = crypto.sign("sha256", data, key);
  const own = new crypto.X509Certificate(readFileSync(C + "/client.pem"));
  say("RSA with SHA-256 over 97 bytes, key from node-forge", `${sig.length * 8}-bit signature ${sig.toString("base64").slice(0, 24)}…; checked against the certificate here: ${crypto.verify("sha256", data, own.publicKey, sig)}`);
  writeFileSync("/tmp/data.bin", data); writeFileSync("/tmp/sig.bin", sig);
  const pub = Bun.spawnSync(["openssl", "x509", "-in", C + "/client.pem", "-pubkey", "-noout"]).stdout; writeFileSync("/tmp/pub.pem", pub);
  const v = Bun.spawnSync(["openssl", "dgst", "-sha256", "-verify", "/tmp/pub.pem", "-signature", "/tmp/sig.bin", "/tmp/data.bin"]);
  say("the same signature checked by the openssl program", v.stdout.toString().trim() || v.stderr.toString().trim().slice(0, 120));
  writeFileSync("/tmp/data.bin", Buffer.concat([data, Buffer.from(" ")]));
  const v2 = Bun.spawnSync(["openssl", "dgst", "-sha256", "-verify", "/tmp/pub.pem", "-signature", "/tmp/sig.bin", "/tmp/data.bin"]);
  say("  and with one byte added to what was signed (the control)", (v2.stdout.toString().trim() || v2.stderr.toString().trim()).split("\n")[0]!.slice(0, 120));
  let t = performance.now(); for (let i = 0; i < 500; i++) crypto.sign("sha256", data, key);
  say("500 signatures in a row", `${((performance.now() - t) / 500).toFixed(2)} ms each`);
  const big = crypto.randomBytes(5 * 1024 * 1024); t = performance.now(); crypto.sign("sha256", big, key);
  say("one signature over 5 MB", `${(performance.now() - t).toFixed(0)} ms`);
  // The key as an object even this process cannot read back.
  const der = key.export({ format: "der", type: "pkcs8" });
  const locked = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig2 = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", locked, data));
  let exported = "exported: the key can be read back";
  try { await crypto.subtle.exportKey("pkcs8", locked); } catch (e) { exported = `export refused (${why(e)})`; }
  say("the key held as a WebCrypto key marked not extractable", `signs the same bytes: ${sig2.equals(sig)}; ${exported}`);
}

// ---------------------------------------------------------------------------------------------------------------
// An outbound WebSocket opened by hand on a socket to the checked address: the guard's exported check, then TLS to
// that address with the name as the certificate's name, then the opening handshake written and read here.
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
type Resolve = (host: string) => Promise<string[]>;
export function hostAllowed(list: string[], host: string, port: number) {
  return list.some((entry) => { const [name = "", p] = entry.split(":"); const wantPort = p ? Number(p) : 443; if (port !== wantPort) return false; return name.startsWith("*.") ? host.endsWith(name.slice(1)) && !host.slice(0, -name.length + 1).includes(".") : host === name; });
}
async function openPinned(raw: string, o: { allow?: string[]; key?: string; headers?: Record<string, string>; resolve?: Resolve; timeoutMs?: number; tls?: object } = {}) {
  const url = new URL(raw);
  if (url.protocol !== "wss:" || url.username || url.password) throw new Error("only wss:// addresses without a user or password");
  const host = url.hostname.toLowerCase(); const port = Number(url.port || 443);
  if (o.allow && !hostAllowed(o.allow, host, port)) throw new Error(`${host}:${port} is not one of the account's hosts`);
  const found = await publicHostAddress(host, o.resolve);
  if (!found.ok) throw new Error(`the guard refused ${host}: ${found.reason}`);
  const key = o.key ?? crypto.randomBytes(16).toString("base64");
  const sock = tls.connect({ host: found.address, port, servername: host, ALPNProtocols: ["http/1.1"], ...(o.tls ?? {}) });
  const timer = setTimeout(() => sock.destroy(new Error("timeout")), o.timeoutMs ?? 8000);
  try {
    await new Promise<void>((ok, no) => { sock.once("secureConnect", ok); sock.once("error", no); });
    if (!sock.authorized) throw new Error("certificate not accepted: " + sock.authorizationError);
    const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`, `Host: ${host}${port === 443 ? "" : ":" + port}`, "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Key: ${key}`, "Sec-WebSocket-Version: 13", ...Object.entries(o.headers ?? {}).map(([k, v]) => `${k}: ${v}`)];
    sock.write(lines.join("\r\n") + "\r\n\r\n");
    let buf = Buffer.alloc(0);
    const at = await new Promise<number>((ok, no) => { const on = (d: Buffer) => { buf = Buffer.concat([buf, d]); const i = buf.indexOf("\r\n\r\n"); if (i >= 0) { sock.off("data", on); sock.pause(); ok(i); } else if (buf.length > 16384) no(new Error("the answer's head is too long")); }; sock.on("data", on); sock.once("error", no); sock.once("close", () => no(new Error("closed during the handshake"))); });
    const answer = buf.subarray(0, at).toString("latin1"); const status = Number(answer.split(" ")[1]);
    if (status >= 300 && status < 400) throw new Error(`the handshake answered ${status}: a redirect isn't followed (it pointed to ${/^location: *(.*)$/im.exec(answer)?.[1] ?? "?"})`);
    if (status !== 101) throw new Error(`the handshake answered ${status}`);
    const accept = /^sec-websocket-accept: *(.*)$/im.exec(answer)?.[1]?.trim();
    if (accept !== crypto.createHash("sha1").update(key + GUID).digest("base64")) throw new Error("the handshake's proof does not match");
    clearTimeout(timer);
    return { sock, answerHead: buf.subarray(0, at + 4), rest: buf.subarray(at + 4), address: found.address };
  } catch (e) { clearTimeout(timer); sock.destroy(); throw e; }
}
/** The same guarantees with Bun's own WebSocket: it goes to the checked address, the name rides in Host and in TLS. */
async function openNative(raw: string, o: { allow?: string[]; headers?: Record<string, string>; resolve?: Resolve; servername?: string; tls?: object } = {}) {
  const url = new URL(raw);
  if (url.protocol !== "wss:" || url.username || url.password) throw new Error("only wss:// addresses without a user or password");
  const host = url.hostname.toLowerCase(); const port = Number(url.port || 443);
  if (o.allow && !hostAllowed(o.allow, host, port)) throw new Error(`${host}:${port} is not one of the account's hosts`);
  const found = await publicHostAddress(host, o.resolve);
  if (!found.ok) throw new Error(`the guard refused ${host}: ${found.reason}`);
  const at = found.address.includes(":") ? `[${found.address}]` : found.address;
  const ws = new WebSocket(`wss://${at}:${port}${url.pathname}${url.search}`, { headers: { Host: `${host}${port === 443 ? "" : ":" + port}`, ...(o.headers ?? {}) }, tls: { servername: o.servername ?? host, ...(o.tls ?? {}) } } as never);
  ws.binaryType = "arraybuffer";
  await new Promise<void>((ok, no) => { ws.onopen = () => ok(); ws.onerror = (e: any) => no(new Error(String(e?.message ?? "failed").replace(/^WebSocket connection to '[^']*' failed: /, ""))); ws.onclose = (e) => no(new Error("closed during the handshake, code " + e.code)); });
  ws.onerror = null; ws.onclose = null;
  return ws;
}
const passable = (code: number) => (code === 1000 || (code >= 3000 && code < 5000) ? code : 1000);
/** One text sent and its echo awaited over a socket from `openPinned`. */
async function echoOver(up: Awaited<ReturnType<typeof openPinned>>, text: string) {
  const got = new Promise<string>((ok, no) => { const rd = reader({ message: (m) => ok(String(m)), ping: (p) => up.sock.write(frame(10, p)), close: (c) => no(new Error("closed " + c)) }); if (up.rest.length) rd(up.rest); up.sock.on("data", rd); up.sock.resume(); setTimeout(() => no(new Error("no echo in 4 s")), 4000); });
  up.sock.write(frame(1, Buffer.from(text)));
  const back = await got; up.sock.end(closeFrame(1000)); return back === text;
}
const stats = async () => (await (await fetch("https://chat.measure.example:5222/stats")).json()) as any;
const nativeEcho = (ws: WebSocket, text = "hello") => new Promise<string>((ok) => {
  const t = setTimeout(() => { try { ws.close(); } catch {} ok("no answer in 5 s"); }, 5000);
  ws.onopen = () => ws.send(text);
  ws.onmessage = (e) => { clearTimeout(t); ws.close(1000); ok(e.data === text ? "opened and echoed" : "opened, wrong echo"); };
  ws.onerror = (e: any) => { clearTimeout(t); ok("failed: " + String(e?.message ?? e?.error?.message ?? "error").slice(0, 140)); };
  ws.onclose = (e) => { clearTimeout(t); ok(`closed before an echo: code ${e.code} ${String(e.reason).slice(0, 100)}`); };
});

if (want("open")) {
  head("Opening an outbound WebSocket: five ways, and which keep the guard's guarantees");
  const CHAT = "wss://chat.measure.example:5222/echo";
  // 1. Bun's own WebSocket, by name
  say("1. Bun's WebSocket, by name", await nativeEcho(new WebSocket(CHAT)));
  say("   the same, a name only a resolver of ours knows (no way to give one)", await nativeEcho(new WebSocket("wss://pinned.measure.example:5222/echo")));
  let before = (await stats()).elsewhere;
  say("   the same, a handshake that answers 307 to another service", `${await nativeEcho(new WebSocket("wss://chat.measure.example:5222/redirect"))}; the other service was reached: ${(await stats()).elsewhere > before ? "YES" : "no"}`);
  say("   the same, a service whose certificate is for another name", await nativeEcho(new WebSocket("wss://chat.measure.example:5224/echo")));
  // 2. Bun's own WebSocket, to the checked address, with the name in a header and in the TLS options
  say("2. Bun's WebSocket, to the address, Host header and tls.servername", await nativeEcho(new WebSocket(`wss://${UP}:5222/echo`, { headers: { Host: "chat.measure.example:5222" }, tls: { servername: "chat.measure.example" } } as never)));
  say("   the same, with no name given for the certificate", await nativeEcho(new WebSocket(`wss://${UP}:5222/echo`, { headers: { Host: "chat.measure.example:5222" } } as never)));
  say("   the same, a service whose certificate is for another name", await nativeEcho(new WebSocket(`wss://${UP}:5224/echo`, { headers: { Host: "chat.measure.example:5224" }, tls: { servername: "chat.measure.example" } } as never)));
  let h = (await stats()).handshakes.at(-1);
  say("   what the service read as Host on the last good handshake", String(h?.host));
  // 3. the ws package (Bun answers `import "ws"` with its own)
  try {
    const WS = (await import("ws")).default as any;
    const viaWs = (url: string, opt: object) => new Promise<string>((ok) => { const w = new WS(url, opt); const t = setTimeout(() => { try { w.terminate(); } catch {} ok("no answer in 5 s"); }, 5000); w.on("open", () => w.send("hello")); w.on("message", (m: any) => { clearTimeout(t); w.close(); ok(String(m) === "hello" ? "opened and echoed" : "opened, wrong echo"); }); w.on("error", (e: any) => { clearTimeout(t); ok("failed: " + String(e?.message).slice(0, 140)); }); });
    say("3. the ws package, by name", await viaWs(CHAT, {}));
    say("   the same, a name only our lookup knows, with lookup and servername", await viaWs("wss://pinned.measure.example:5222/echo", { lookup: pinnedLookup(UP, 4), servername: "pinned.measure.example" }));
  } catch (e) { say("3. the ws package", "not there: " + why(e)); }
  // 4. node:https with Upgrade headers and the guard's pinned lookup
  const viaHttps = (raw: string, address: string) => new Promise<string>((ok) => {
    const u = new URL(raw); const key = crypto.randomBytes(16).toString("base64");
    const req = https.request({ hostname: u.hostname, port: u.port, path: u.pathname, servername: u.hostname, lookup: pinnedLookup(address, 4) as never, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" } });
    const t = setTimeout(() => { req.destroy(); ok("no upgrade event and no answer in 5 s"); }, 5000);
    req.on("upgrade", (res, socket) => { clearTimeout(t); const rd = reader({ message: (m) => { socket.end(closeFrame(1000)); ok(`upgrade event, status ${res.statusCode}; ` + (String(m) === "hello" ? "echoed over the socket it hands out" : "wrong echo")); }, ping() {}, close: (c) => ok("closed " + c) }); socket.on("data", rd); socket.write(frame(1, Buffer.from("hello"))); setTimeout(() => ok(`upgrade event, status ${res.statusCode}; no echo over its socket in 3 s`), 3000); });
    req.on("response", (res) => { clearTimeout(t); res.resume(); ok(`a plain answer, status ${res.statusCode}`); });
    req.on("error", (e) => { clearTimeout(t); ok("failed: " + why(e)); });
    req.end();
  });
  say("4. node:https with Upgrade headers and the pinned lookup", await viaHttps("wss://pinned.measure.example:5222/echo", UP));
  say("   the same, a handshake that answers 307", await viaHttps("wss://pinned.measure.example:5222/redirect", UP));
  // 5. TLS to the checked address and the handshake by hand
  const pin: Resolve = async () => [UP];
  const tryOpen = async (label: string, raw: string, o: Parameters<typeof openPinned>[1] = {}) => { const t = performance.now(); try { const up = await openPinned(raw, o); const ms = performance.now() - t; say(label, `opened to ${up.address} in ${ms.toFixed(0)} ms; echo: ${await echoOver(up, "hello")}`); } catch (e) { say(label, "refused: " + String((e as Error).message).slice(0, 170)); } };
  await tryOpen("5. TLS to the checked address, handshake by hand, by name", CHAT);
  await tryOpen("   a name only our resolver knows, pinned to the checked address", "wss://pinned.measure.example:5222/echo", { resolve: pin });
  before = (await stats()).elsewhere;
  await tryOpen("   a handshake that answers 307 to another service", "wss://chat.measure.example:5222/redirect");
  say("   and the other service was reached", (await stats()).elsewhere > before ? "YES" : "no");
  await tryOpen("   a service whose certificate is for another name", "wss://chat.measure.example:5224/echo");
  await tryOpen("   a name that resolves to a private address", "wss://pinned.measure.example:5222/echo", { resolve: async () => ["10.0.0.7"] });
  await tryOpen("   a name that resolves to a public and a metadata address", "wss://pinned.measure.example:5222/echo", { resolve: async () => [UP, "169.254.169.254"] });
  await tryOpen("   a local name", "wss://printer.local:5222/echo");
  await tryOpen("   ws:// instead of wss://", "ws://chat.measure.example:5222/echo");
  await tryOpen("   port 5222 when the account's hosts name it (chat.measure.example:5222)", CHAT, { allow: ["chat.measure.example:5222"] });
  await tryOpen("   port 5222 when the account's hosts name only the host (443)", CHAT, { allow: ["chat.measure.example"] });
  await tryOpen("   a credential swapped in at the handshake", CHAT, { headers: { Authorization: "Bearer the-real-token" } });
  h = (await stats()).handshakes.at(-1);
  say("   what the service read on that handshake", `Host ${h?.host}; Authorization ${h?.authorization}`);

  head("The name sent in TLS (SNI), against an endpoint that accepts chat.measure.example only");
  const sni = async (label: string, f: () => Promise<unknown>) => { try { await f(); say(label, "TLS accepted"); } catch (e) { const m = String((e as Error).message); say(label, /Expected 101|answered 200|status code: 200/.test(m) ? "TLS accepted (the endpoint is no WebSocket service, so the handshake after it answered 200)" : "TLS refused: " + m.slice(0, 150)); } };
  await sni("the guard's fetch, by name", async () => { const r = await withTls({})("https://chat.measure.example:5225/"); await r.text(); });
  await sni("the guard's fetch, another name pinned to the same address", async () => { const r = await withTls({}, async () => [{ address: UP, family: 4 }])("https://pinned.measure.example:5225/"); await r.text(); });
  await sni("Bun's WebSocket to the address, tls.servername the right name", () => openNative("wss://chat.measure.example:5225/"));
  await sni("Bun's WebSocket to the address, tls.servername another name", () => openNative("wss://chat.measure.example:5225/", { servername: "pinned.measure.example" }));
  await sni("TLS to the checked address, handshake by hand, the right name", () => openPinned("wss://chat.measure.example:5225/"));
  await sni("TLS to the checked address, handshake by hand, another name", () => openPinned("wss://pinned.measure.example:5225/", { resolve: pin }));

  head("A client certificate on a WebSocket's handshake, against the service that demands one");
  const M = "wss://mtls.measure.example/";
  const un = await unpack(pfx("modern"), PASS);
  await sni("handshake by hand, no certificate (the control)", () => openPinned(M));
  await sni("handshake by hand, the .pfx as it is", () => openPinned(M, { tls: { pfx: pfx("modern"), passphrase: PASS } }));
  await sni("Bun's WebSocket to the address, no certificate (the control)", () => openNative(M));
  await sni("Bun's WebSocket to the address, tls: { cert, key }", () => openNative(M, { tls: { cert: un.cert + un.chain.join(""), key: un.key } }));
  await sni("Bun's WebSocket to the address, tls: { pfx, passphrase }", () => openNative(M, { tls: { pfx: pfx("modern"), passphrase: PASS } }));
}

// ---------------------------------------------------------------------------------------------------------------
// Two relays between a socket from the app's side and the outbound socket above. "tunnel": the app's own handshake
// is read, checked and written again by the server, and after it bytes pass untouched. "messages": the server ends
// the app's WebSocket itself (Bun.serve) and speaks WebSocket outward with its own frames.
if (want("relay")) {
  const SWAP = (h: Record<string, string>) => (h.authorization === "Bearer STAND-IN" ? { Authorization: "Bearer the-real-token" } : {});
  type Open = { kind: string; close: (clean: boolean) => void; up: number; down: number; opened: number };
  const open = new Set<Open>();
  const tunnel = net.createServer((c) => {
    let headBuf = Buffer.alloc(0);
    const onData = async (d: Buffer) => {
      headBuf = Buffer.concat([headBuf, d]); const i = headBuf.indexOf("\r\n\r\n"); if (i < 0) return;
      c.off("data", onData); c.pause();
      const [line = "", ...hs] = headBuf.subarray(0, i).toString("latin1").split("\r\n");
      const h = Object.fromEntries(hs.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
      const to = new URL(line.split(" ")[1] ?? "/", "http://relay").searchParams.get("to") ?? "";
      try {
        const up = await openPinned(to, { key: h["sec-websocket-key"], headers: SWAP(h) });
        const rec: Open = { kind: "tunnel", up: 0, down: 0, opened: Date.now(), close: (clean) => { if (clean) { up.sock.write(closeFrame(1001, "closed by the server", true)); c.write(closeFrame(1001, "closed by the server", false)); setTimeout(() => { up.sock.destroy(); c.destroy(); }, 300); } else { up.sock.destroy(); c.destroy(); } } };
        open.add(rec);
        c.write(up.answerHead); if (up.rest.length) c.write(up.rest);
        const after = headBuf.subarray(i + 4); if (after.length) up.sock.write(after);
        c.on("data", (b) => (rec.up += b.length)); up.sock.on("data", (b) => (rec.down += b.length));
        c.pipe(up.sock); up.sock.pipe(c);
        const done = () => { open.delete(rec); c.destroy(); up.sock.destroy(); };
        c.on("close", done); up.sock.on("close", done); c.on("error", done); up.sock.on("error", done);
      } catch (e) { const msg = String((e as Error).message); c.end(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(msg)}\r\nconnection: close\r\n\r\n${msg}`); }
    };
    c.on("data", onData); c.on("error", () => {});
  });
  await new Promise<void>((ok) => tunnel.listen(7001, "127.0.0.1", ok));
  Bun.serve({
    port: 7002, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(req, server) {
      const to = new URL(req.url).searchParams.get("to") ?? "";
      try {
        const up = await openPinned(to, { headers: SWAP(Object.fromEntries(req.headers)) });
        if (server.upgrade(req, { data: { up } })) return;
        up.sock.destroy(); return new Response("not a websocket", { status: 400 });
      } catch (e) { return new Response(String((e as Error).message), { status: 502 }); }
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws: any) {
        const up = ws.data.up as Awaited<ReturnType<typeof openPinned>>;
        const rec: Open = { kind: "messages, by hand", up: 0, down: 0, opened: Date.now(), close: (clean) => { if (!clean) { up.sock.destroy(); ws.terminate(); return; } up.sock.end(closeFrame(1001, "closed by the server")); ws.close(4001, "closed by the server"); } };
        ws.data.rec = rec; open.add(rec);
        const rd = reader({ message: (m) => { rec.down += m.length; ws.send(m); }, ping: (p) => up.sock.write(frame(10, p)), close: (code, reason) => { try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000, reason); } catch {} up.sock.end(closeFrame(1000)); } });
        if (up.rest.length) rd(up.rest);
        up.sock.on("data", rd); up.sock.on("close", () => { open.delete(rec); try { ws.close(1011, "the far side went away"); } catch {} }); up.sock.on("error", () => {});
        up.sock.resume();
      },
      message(ws: any, m) { const b = typeof m === "string" ? Buffer.from(m) : m; ws.data.rec.up += b.length; ws.data.up.sock.write(frame(typeof m === "string" ? 1 : 2, b)); },
      close(ws: any, code, reason) { open.delete(ws.data.rec); ws.data.up.sock.end(closeFrame(code === 1005 || code === 1006 ? 1000 : code, reason)); },
    },
  });

  Bun.serve({
    port: 7003, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(req, server) {
      const to = new URL(req.url).searchParams.get("to") ?? "";
      try {
        const up = await openNative(to, { headers: SWAP(Object.fromEntries(req.headers)) });
        const early: unknown[] = []; up.onmessage = (e) => early.push(e.data);
        if (server.upgrade(req, { data: { up, early } })) return;
        up.close(1000); return new Response("not a websocket", { status: 400 });
      } catch (e) { return new Response(String((e as Error).message), { status: 502 }); }
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws: any) {
        const up = ws.data.up as WebSocket;
        const rec: Open = { kind: "messages, Bun's socket", up: 0, down: 0, opened: Date.now(), close: (clean) => { if (clean) { up.close(1000, "closed by the server"); ws.close(4001, "closed by the server"); } else { (up as any).terminate?.(); ws.terminate(); } } };
        ws.data.rec = rec; open.add(rec);
        const down = (d: any) => { rec.down += typeof d === "string" ? d.length : d.byteLength; ws.send(d); };
        for (const d of ws.data.early) down(d);
        up.onmessage = (e) => down(e.data);
        up.onclose = (e) => { open.delete(rec); try { ws.close(passable(e.code), e.reason); } catch {} };
      },
      message(ws: any, m) { ws.data.rec.up += typeof m === "string" ? m.length : m.byteLength; ws.data.up.send(m); },
      close(ws: any, code, reason) { open.delete(ws.data.rec); try { ws.data.up.close(passable(code), reason); } catch {} },
    },
  });
  const RELAYS = [["tunnel", 7001], ["messages, by hand", 7002], ["messages, Bun's socket", 7003]] as const;

  head("A relay refuses what the outbound socket refuses");
  for (const [kind, port] of RELAYS) {
    say(`${kind}: to a handshake that answers 307`, await nativeEcho(new WebSocket(`ws://127.0.0.1:${port}/?to=${encodeURIComponent("wss://chat.measure.example:5222/redirect")}`)));
    say(`${kind}: to a local name`, await nativeEcho(new WebSocket(`ws://127.0.0.1:${port}/?to=${encodeURIComponent("wss://printer.local/echo")}`)));
    say(`${kind}: to the echo service, with a stand-in for a credential`, await nativeEcho(new WebSocket(`ws://127.0.0.1:${port}/?to=${encodeURIComponent("wss://chat.measure.example:5222/echo")}`, { headers: { Authorization: "Bearer STAND-IN" } } as never)));
    say("   what the service read on that handshake", `Authorization ${(await stats()).handshakes.at(-1)?.authorization}`);
  }

  // The app's side: one socket through each relay and one straight to the service, the same traffic on all three.
  if (!process.env.SKIP_LONG) {
  const ACTIVE1 = Number(process.env.ACTIVE1 ?? 40), IDLE = Number(process.env.IDLE ?? 150), ACTIVE2 = Number(process.env.ACTIVE2 ?? 30);
  head(`Relaying for ${ACTIVE1 + IDLE + ACTIVE2 + 5} s: ${ACTIVE1} s of traffic, ${IDLE} s of silence, ${ACTIVE2} s of traffic, then closed from the server's side`);
  const target = encodeURIComponent("wss://chat.measure.example:5222/echo");
  const mk = (name: string, url: string) => {
    const ws = new WebSocket(url); ws.binaryType = "arraybuffer";
    const s = { name, ws, sent: 0, got: 0, bad: 0, bytes: 0, lat: [] as number[], pending: new Map<string, number>(), closed: null as null | { code: number; reason: string; clean: boolean; at: number }, openedAt: 0 };
    ws.onopen = () => (s.openedAt = Date.now());
    ws.onmessage = (e) => { const k = typeof e.data === "string" ? sha(e.data) : sha(new Uint8Array(e.data as ArrayBuffer)); const t = s.pending.get(k); if (t === undefined) s.bad++; else { s.pending.delete(k); s.got++; s.lat.push(performance.now() - t); } };
    ws.onclose = (e) => (s.closed = { code: e.code, reason: e.reason, clean: e.wasClean, at: Date.now() });
    return s;
  };
  const socks = [mk("straight to the service", "wss://chat.measure.example:5222/echo"), ...RELAYS.map(([kind, port]) => mk(`through the relay "${kind}"`, `ws://127.0.0.1:${port}/?to=${target}`))];
  await sleep(1000);
  const send = (payload: string | Uint8Array) => { for (const s of socks) { if (s.ws.readyState !== 1) continue; s.pending.set(sha(payload), performance.now()); s.sent++; s.bytes += payload.length; s.ws.send(payload); } };
  const burst = async (seconds: number, withBig: boolean) => {
    for (let i = 0; i < seconds; i++) {
      send(`${Date.now()}:${crypto.randomBytes(100).toString("hex")}`);
      if (i % 10 === 5) send(new Uint8Array(crypto.randomBytes(64 * 1024)));
      if (withBig && i === 20) send(new Uint8Array(crypto.randomBytes(8 * 1024 * 1024)));
      await sleep(1000);
    }
  };
  const rss0 = process.memoryUsage().rss;
  await burst(ACTIVE1, true);
  say("after the first stretch", socks.map((s) => `${s.name}: ${s.got}/${s.sent}`).join("; "));
  await sleep(IDLE * 1000);
  say(`after ${IDLE} s of silence`, socks.map((s) => `${s.name}: ${s.closed ? `CLOSED code ${s.closed.code} after ${Math.round((s.closed.at - s.openedAt) / 1000)} s` : "still open"}`).join("; "));
  await burst(ACTIVE2, false);
  await sleep(1500);
  for (const s of socks) { const l = [...s.lat].sort((a, b) => a - b); say(s.name, `${s.got} of ${s.sent} messages came back whole (${(s.bytes / 1e6).toFixed(1)} MB), ${s.bad} unexpected, ${s.pending.size} missing; echo time median ${l[l.length >> 1]?.toFixed(1)} ms, slowest ${l.at(-1)?.toFixed(0)} ms`); }
  say("the relay process's memory", `${(rss0 / 1e6).toFixed(0)} MB before, ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB after`);
  say("what the relays counted", [...open].map((r) => `${r.kind}: ${(r.up / 1e6).toFixed(1)} MB out, ${(r.down / 1e6).toFixed(1)} MB in, open ${Math.round((Date.now() - r.opened) / 1000)} s`).join("; "));
  const closesBefore = (await stats()).closes.length;
  const t0 = Date.now(); for (const r of [...open]) r.close(true);
  await sleep(1500);
  for (const s of socks.slice(1)) say(`closed from the server's side, ${s.name}: the app's side saw`, s.closed ? `code ${s.closed.code} "${s.closed.reason}", clean: ${s.closed.clean}, ${s.closed.at - t0} ms later` : "nothing: still open");
  say("  and the service saw", (await stats()).closes.slice(closesBefore).map((c: any) => `code ${c.code} "${c.reason}"`).join("; ") || "nothing");
  socks[0]!.ws.close(1000);

  head("A cut instead of a close, and a close by the service");
  for (const [kind, port] of RELAYS) {
    const s = mk(kind, `ws://127.0.0.1:${port}/?to=${target}`); await sleep(700);
    const n = (await stats()).closes.length; for (const r of [...open]) r.close(false); await sleep(1200);
    say(`${kind}, both sockets destroyed with no close frame: the app's side saw`, s.closed ? `code ${s.closed.code}, clean: ${s.closed.clean}` : "nothing: still open");
    say("  and the service saw", (await stats()).closes.slice(n).map((c: any) => `code ${c.code}`).join("; ") || "nothing");
    const s2 = mk(kind, `ws://127.0.0.1:${port}/?to=${target}`); await sleep(700); s2.ws.send("close-me"); await sleep(1200);
    say(`${kind}, the service closes with its own code 4100: the app's side saw`, s2.closed ? `code ${s2.closed.code} "${s2.closed.reason}", clean: ${s2.closed.clean}` : "nothing: still open");
    say("  sockets the relay still holds", String(open.size));
  }

  }
  // The sender is its own process here, so the memory read is the relay's alone.
  const rssNow = () => process.memoryUsage().rss / 1e6;
  const push = async (kind: string, url: string, counter: "bytes" | "slow", count: number, seconds: number) => {
    Bun.gc(true); await sleep(300);
    const before = (await stats())[counter]; const r0 = rssNow(); let peak = r0;
    const child = Bun.spawn(["bun", "/bench/sender.ts", url, String(count), String(seconds)], { stdout: "pipe", stderr: "ignore" });
    const t = performance.now(); let done = 0;
    while (performance.now() - t < seconds * 1000 + 500) { await sleep(100); peak = Math.max(peak, rssNow()); if (!done && (await stats())[counter] - before >= count * 1e6) done = performance.now() - t; }
    const lines = (await new Response(child.stdout).text()).trim().split("\n").map((l) => JSON.parse(l)); child.kill();
    const arrived = ((await stats())[counter] - before) / 1e6;
    say(kind, `${arrived.toFixed(0)} of ${count} MB arrived${done ? ` in ${(done / 1000).toFixed(1)} s` : ` after ${seconds} s`}; the relay's memory went from ${r0.toFixed(0)} to at most ${peak.toFixed(0)} MB; still waiting in the sender after ${seconds} s: ${((lines.at(-1)?.waiting ?? 0) / 1e6).toFixed(0)} MB`);
    for (const r of [...open]) r.close(false); await sleep(300);
  };
  head("A burst one way from another process: 100 messages of 1 MB to a service that reads at once");
  for (const [kind, port] of RELAYS) await push(kind, `ws://127.0.0.1:${port}/?to=${encodeURIComponent("wss://chat.measure.example:5222/sink")}`, "bytes", 100, 4);
  head("The same burst to a service that reads slowly: who holds what has not been read");
  for (const [kind, port] of RELAYS) await push(kind, `ws://127.0.0.1:${port}/?to=${encodeURIComponent("wss://chat.measure.example:5226/")}`, "slow", 100, 8);
  process.exit(0);
}
process.exit(0);
