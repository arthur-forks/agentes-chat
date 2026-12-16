// fallback-node.mjs: a candidate that is not in the product's image. Node.js (its TLS is OpenSSL) making the call
// the way the guard does: a pinned lookup and the name in TLS. The key and certificate arrive as JSON on standard
// input, so nothing touches disk. `once` makes one call and exits (a process per call); otherwise it times a run.
import https from "node:https";
import { readFileSync } from "node:fs";
const { cert, key, ca } = JSON.parse(readFileSync(0, "utf8"));
const A = "44.55.77.10", N = "asks-later.measure.example";
const call = (port, path, extra = {}) => new Promise((resolve) => {
  const req = https.request({ hostname: N, servername: N, port, path, method: "GET", cert, key, ca, agent: false, lookup: (_h, o, cb) => (o?.all ? cb(null, [{ address: A, family: 4 }]) : cb(null, A, 4)), ...extra }, (res) => {
    let body = ""; res.on("data", (d) => (body += d)); res.on("end", () => resolve(`status ${res.statusCode}${res.statusCode === 200 ? "; the stand-in saw: " + body.trim().slice(0, 120) : res.headers.location ? "; Location: " + res.headers.location + " (not followed)" : ""}`));
  });
  req.on("error", (e) => resolve("FAILED: " + (e.code ?? "") + " " + e.message.slice(0, 160))); req.end();
});
if (process.argv[2] === "once") { console.log(await call(443, "/asks")); process.exit(0); }
const say = (k, v) => console.log(k.padEnd(62) + " " + v);
console.log(`## Node.js ${process.version}, OpenSSL ${process.versions.openssl}`);
say("renegotiation (443 /asks), GET", await call(443, "/asks"));
say("first handshake (8443)", await call(8443, "/open"));
say("TLS 1.3 allowed (9443 /asks)", await call(9443, "/asks"));
say("TLS 1.3 allowed (9443 /asks), held to TLS 1.2 (maxVersion)", await call(9443, "/asks", { maxVersion: "TLSv1.2" }));
say("only SHA-1 signatures listed (7445)", await call(7445, "/asks"));
say("no extended master secret, RSA key exchange with CBC (7446)", await call(7446, "/asks"));
say("/moved: a redirect", await call(443, "/moved"));
const ms = []; for (let i = 0; i < 30; i++) { const t = performance.now(); await call(443, "/asks"); ms.push(performance.now() - t); } ms.sort((a, b) => a - b);
say("30 calls in a row inside one long-lived process, renegotiation", `median ${ms[15].toFixed(1)} ms, fastest ${ms[0].toFixed(1)}, slowest ${ms[29].toFixed(1)} (a new connection each)`);
