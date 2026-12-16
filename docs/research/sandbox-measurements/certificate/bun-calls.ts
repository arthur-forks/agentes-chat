// Bun itself against the stand-in, with the key and certificate as PEM: through the outbound guard's pinned
// node:https request, through Bun's fetch, and on bare TLS sockets. Each way is tried on the port that asks for the
// certificate in the first handshake and on the path that asks by renegotiation after the request.
import { publicHttpsFetch } from "/app/packages/engine/src/net-guard.ts";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";
import tls from "node:tls";

const C = "/certs"; const ADDR = "44.55.77.10";
const LATER = "asks-later.measure.example"; const FIRST = "asks-first.measure.example";
const cert = readFileSync(`${C}/client.pem`, "utf8") + readFileSync(`${C}/int.pem`, "utf8"); const key = readFileSync(`${C}/client.key`, "utf8");
const say = (k: string, v: string) => console.log(k.padEnd(74) + " " + v);
const head = (t: string) => console.log("\n## " + t);
const why = (e: unknown) => { const x = e as any; return `${x?.name ?? "Error"}${x?.code ? " " + x.code : ""}: ${String(x?.message ?? x).split("\n")[0]!.slice(0, 220)}`; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const timed = <T>(p: Promise<T>, ms = 8000) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms / 1000} s`); })]) as Promise<T>;
async function call(label: string, f: () => Promise<Response>) {
  const t = performance.now();
  try { const r = await timed(f()); const page = (await timed(r.text())).trim().replace(/\s+/g, " "); say(label, `status ${r.status} in ${(performance.now() - t).toFixed(0)} ms${r.status === 200 ? "; the stand-in saw: " + page.slice(0, 150) : r.headers.get("location") ? "; Location: " + r.headers.get("location") : "; " + page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 110)}`); return r.status; }
  catch (e) { say(label, `FAILED in ${(performance.now() - t).toFixed(0)} ms: ${why(e)}`); return 0; }
}
const body = "x".repeat(20000);
const post = { method: "POST", headers: { "content-type": "application/soap+xml" }, body };

head("Where this ran");
say("Bun", `${Bun.version}; BoringSSL ${process.versions.boringssl ?? "?"}; the guard: net-guard.ts sha256 ${crypto.createHash("sha256").update(readFileSync("/app/packages/engine/src/net-guard.ts")).digest("hex").slice(0, 16)}`);
say("the made-up authority is trusted through", `NODE_EXTRA_CA_CERTS=${process.env.NODE_EXTRA_CA_CERTS ?? "(unset)"}`);

head("Through the guard's pinned node:https request (publicHttpsFetch with cert and key added)");
const guarded = (extra: object) => publicHttpsFetch({ request: ((o: object, cb: never) => https.request({ ...o, ...extra }, cb)) as never });
const g = guarded({ cert, key });
await call("first handshake (8443), GET", () => g(`https://${FIRST}:8443/open`));
await call("first handshake (8443), POST of 20,000 bytes", () => g(`https://${FIRST}:8443/open`, post));
await call("first handshake (8443), no certificate (the control)", () => guarded({})(`https://${FIRST}:8443/open`));
await call("443 /open, nothing asked (the control)", () => g(`https://${LATER}/open`));
await call("renegotiation (443 /asks), GET", () => g(`https://${LATER}/asks`));
await call("renegotiation (443 /asks), POST of 20,000 bytes", () => g(`https://${LATER}/asks`, post));
await call("renegotiation, the request limited to TLS 1.2 (maxVersion)", () => guarded({ cert, key, maxVersion: "TLSv1.2", minVersion: "TLSv1.2" })(`https://${LATER}/asks`));
await call("renegotiation, with secureOptions: 0", () => guarded({ cert, key, secureOptions: 0 })(`https://${LATER}/asks`));
await call("TLS 1.3 allowed (9443 /asks): asked by post-handshake authentication", () => g(`https://${LATER}:9443/asks`));
await call("the same port with the request held to TLS 1.2 (maxVersion): renegotiation", () => guarded({ cert, key, maxVersion: "TLSv1.2" })(`https://${LATER}:9443/asks`));

head("The guard's request against older servers' shapes, each asking by renegotiation");
for (const [port, shape] of [[7443, "only RSA key exchange with CBC (AES256-SHA, AES128-SHA)"], [7444, "no extended master secret"], [7445, "the certificate request lists SHA-1 signatures only"], [7446, "RSA key exchange with CBC and no extended master secret"]] as const) {
  await call(`${port}: ${shape}`, () => g(`https://${LATER}:${port}/asks`));
  await call(`${port}: the same through Bun's fetch`, () => fetch(`https://${LATER}:${port}/asks`, { tls: { cert, key } } as never));
}

head("What a refusal looks like when the server asks by renegotiation (through the guard)");
const other = { cert: readFileSync(`${C}/ec256.pem`, "utf8") + readFileSync(`${C}/int.pem`, "utf8"), key: readFileSync(`${C}/ec256.key`, "utf8") };
await call("no certificate to give", () => guarded({})(`https://${LATER}/asks`));
await call("a certificate from an authority the stand-in does not know", () => guarded({ cert: readFileSync(`${C}/stranger.pem`, "utf8"), key: readFileSync(`${C}/stranger.key`, "utf8") })(`https://${LATER}/asks`));
await call("a certificate that ran out yesterday", () => guarded({ cert: readFileSync(`${C}/expired.pem`, "utf8") + readFileSync(`${C}/int.pem`, "utf8"), key })(`https://${LATER}/asks`));
await call("the certificate without its issuing authority's (stand-in knows it)", () => guarded({ cert: readFileSync(`${C}/client.pem`, "utf8"), key })(`https://${LATER}/asks`));
await call("the elliptic-curve certificate", () => guarded(other)(`https://${LATER}/asks`));
// Each on a connection of its own (Connection: close), so the server has to renegotiate with the body in hand.
const fresh = (n: number) => ({ method: "POST", headers: { "content-type": "application/soap+xml", connection: "close" }, body: "x".repeat(n) });
await call("(a call that closes its connection, so the next ones start anew)", () => g(`https://${LATER}/asks`, { headers: { connection: "close" } }));
await call("a POST of 100,000 bytes on a new connection", () => g(`https://${LATER}/asks`, fresh(100000)));
await call("a POST of 200,000 bytes on a new connection (stand-in's buffer: 131,072)", () => g(`https://${LATER}/asks`, fresh(200000)));
await call("the same 200,000 bytes where it asks in the first handshake", () => g(`https://${FIRST}:8443/open`, fresh(200000)));
await call("200,000 bytes on a connection an earlier call already renegotiated", async () => { await (await g(`https://${LATER}/asks`)).text(); return g(`https://${LATER}/asks`, { ...post, body: "x".repeat(200000) }); });
await call("(closing again)", () => g(`https://${LATER}/asks`, { headers: { connection: "close" } }));
await call("/moved with the certificate: the redirect", () => g(`https://${LATER}/moved`));
await call("/moved with redirect: manual", () => g(`https://${LATER}/moved`, { redirect: "manual" }));

head("One account's certificate and the next call: does a kept-alive socket carry it over?");
// The stand-in keeps connections alive. A call with no certificate, or with another account's, right after one
// with the certificate must not be answered as the first account.
const who = async (f: () => Promise<Response>) => { try { const r = await timed(f()); const t = await r.text(); return r.status === 200 ? (/client=CN=([^,]+)/.exec(t)?.[1] ?? (/client=none/.test(t) ? "nobody" : "?")) : `status ${r.status}`; } catch (e) { return "refused (" + why(e).slice(0, 70) + ")"; } };
for (const [route, url] of [["renegotiation (443 /asks)", `https://${LATER}/asks`], ["first handshake (8443)", `https://${FIRST}:8443/open`], ["443 /open, where no certificate is asked", `https://${LATER}/open`]] as const) {
  for (const [via, withTls] of [["the guard", (t: object) => () => guarded(t)(url)], ["Bun's fetch", (t: object) => () => fetch(url, { tls: t } as never)]] as const) {
    const a = await who(withTls({ cert, key })); const b = await who(withTls({})); const c = await who(withTls(other)); const d = await who(withTls({ cert, key }));
    say(`${route}, ${via}`, `1 with A: ${a} | 2 with none: ${b} | 3 with B: ${c} | 4 with A: ${d}`);
  }
}
{
  const before = (await (await g(`https://${LATER}/open`)).text()).length;
  const n = 30; const all = await Promise.all(Array.from({ length: n }, (_, i) => who(i % 2 ? () => g(`https://${LATER}/asks`) : () => guarded(other)(`https://${LATER}/asks`))));
  const wrong = all.filter((w, i) => (i % 2 ? !/CONTABILIDADE/.test(w) : !/CURVA/.test(w)));
  say(`${n} calls at once, half as A and half as B, through the guard`, `${n - wrong.length} answered as the right account, ${wrong.length} not${wrong.length ? ": " + wrong.slice(0, 3).join(" / ") : ""}${before ? "" : ""}`);
}

head("Time per call (each a new connection unless the runtime keeps one), sequential");
const lap = async (label: string, f: () => Promise<Response>, n = 30) => { const ms: number[] = []; for (let i = 0; i < n; i++) { const t = performance.now(); const r = await f(); await r.text(); ms.push(performance.now() - t); } ms.sort((x, y) => x - y); say(label, `median ${ms[Math.floor(n / 2)]!.toFixed(1)} ms, fastest ${ms[0]!.toFixed(1)}, slowest ${ms[n - 1]!.toFixed(1)} (${n} calls)`); };
for (let round = 1; round <= 2; round++) {
  await lap(`round ${round}: the guard, first handshake (8443)`, () => g(`https://${FIRST}:8443/open`));
  await lap(`round ${round}: the guard, renegotiation (443 /asks)`, () => g(`https://${LATER}/asks`));
  await lap(`round ${round}: the guard, renegotiation, Connection: close`, () => g(`https://${LATER}/asks`, { headers: { connection: "close" } }));
  await lap(`round ${round}: the guard, 443 /open with no certificate asked`, () => g(`https://${LATER}/open`));
  await lap(`round ${round}: Bun's fetch, renegotiation (443 /asks)`, () => fetch(`https://${LATER}/asks`, { tls: { cert, key } } as never));
  await lap(`round ${round}: Bun's fetch, renegotiation, keepalive: false`, () => fetch(`https://${LATER}/asks`, { tls: { cert, key }, keepalive: false } as never));
}

head("Through Bun's fetch");
const bunFetch = (url: string, init: object = {}, t: object = { cert, key }) => fetch(url, { ...init, redirect: "manual", tls: t } as never);
await call("first handshake (8443), by name", () => bunFetch(`https://${FIRST}:8443/open`));
await call("first handshake (8443), to the address with Host and tls.serverName", () => bunFetch(`https://${ADDR}:8443/open`, { headers: { host: FIRST } }, { cert, key, serverName: FIRST }));
await call("renegotiation (443 /asks), by name, GET", () => bunFetch(`https://${LATER}/asks`));
await call("renegotiation (443 /asks), by name, POST of 20,000 bytes", () => bunFetch(`https://${LATER}/asks`, post));
await call("renegotiation (443 /asks), to the address with Host and tls.serverName", () => bunFetch(`https://${ADDR}/asks`, { headers: { host: LATER } }, { cert, key, serverName: LATER }));
await call("TLS 1.3 allowed (9443 /asks)", () => bunFetch(`https://${LATER}:9443/asks`));

head("On a bare node:tls socket to the checked address, the request written by hand");
async function bare(label: string, port: number, path: string, extra: object = {}) {
  const t = performance.now(); const seen: string[] = [];
  const res = await new Promise<string>((resolve) => {
    let got = "";
    const done = (s: string) => resolve(s);
    try {
      const s = tls.connect({ host: ADDR, port, servername: LATER, cert, key, ...extra } as never, () => {
        seen.push(`handshake done: ${s.getProtocol()}, authorized ${s.authorized}`);
        s.write(`GET ${path} HTTP/1.1\r\nHost: ${LATER}\r\nConnection: close\r\n\r\n`);
      });
      s.on("data", (d) => (got += d));
      s.on("error", (e) => seen.push("error: " + why(e)));
      s.on("close", (hadError) => done(`${seen.join("; ")}; closed${hadError ? " with an error" : ""}; ${got ? "answer: " + got.split("\r\n")[0] + " … " + (got.split("\r\n\r\n")[1] ?? "").trim().slice(0, 110) : "no bytes came back"}`));
      setTimeout(() => { seen.push("no close after 8 s"); s.destroy(); }, 8000).unref();
    } catch (e) { done("threw: " + why(e)); }
  });
  say(label, `${res} (${(performance.now() - t).toFixed(0)} ms)`);
}
await bare("first handshake (8443)", 8443, "/open");
await bare("renegotiation (443 /asks)", 443, "/asks");
await bare("renegotiation, with clientRenegotiationLimit: 10 and a 600 s window", 443, "/asks", { clientRenegotiationLimit: 10, clientRenegotiationWindow: 600 });
await bare("renegotiation, with maxVersion TLSv1.2", 443, "/asks", { maxVersion: "TLSv1.2" });

head("What node:tls says of renegotiation on a connected socket");
await new Promise<void>((resolve) => {
  const s = tls.connect({ host: ADDR, port: 443, servername: LATER, cert, key }, () => {
    try {
      const r = (s as any).renegotiate({ rejectUnauthorized: true }, (e: unknown) => { say("tlsSocket.renegotiate() callback", e ? why(e) : "no error"); s.destroy(); resolve(); });
      say("tlsSocket.renegotiate() returned", String(r));
      if (r === false) { s.destroy(); resolve(); }
    } catch (e) { say("tlsSocket.renegotiate() threw", why(e)); s.destroy(); resolve(); }
  });
  s.on("error", (e) => { say("the socket's error event", why(e)); resolve(); });
  setTimeout(resolve, 5000).unref();
});

head("On Bun's own socket (Bun.connect with tls)");
for (const [label, port, path] of [["first handshake (8443)", 8443, "/open"], ["renegotiation (443 /asks)", 443, "/asks"]] as const) {
  const t = performance.now();
  const res = await new Promise<string>((resolve) => {
    let got = ""; const seen: string[] = [];
    const end = () => resolve(`${seen.join("; ")}; ${got ? "answer: " + got.split("\r\n")[0] + " … " + (got.split("\r\n\r\n")[1] ?? "").trim().slice(0, 110) : "no bytes came back"}`);
    Bun.connect({
      hostname: ADDR, port, tls: { serverName: LATER, cert, key, ca: readFileSync(`${C}/ca.pem`, "utf8") } as never,
      socket: {
        handshake(s, ok, err) { seen.push(`handshake ${ok ? "done" : "failed"}${err ? ": " + why(err) : ""}`); s.write(`GET ${path} HTTP/1.1\r\nHost: ${LATER}\r\nConnection: close\r\n\r\n`); },
        data(_s, d) { got += Buffer.from(d).toString(); },
        error(_s, e) { seen.push("error: " + why(e)); },
        close() { seen.push("closed"); end(); },
        connectError(_s, e) { seen.push("connect error: " + why(e)); end(); },
      },
    }).catch((e) => { seen.push("threw: " + why(e)); end(); });
    setTimeout(() => { seen.push("no close after 8 s"); end(); }, 8000).unref();
  });
  say(label, `${res} (${(performance.now() - t).toFixed(0)} ms)`);
}
process.exit(0);
