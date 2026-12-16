// The certificate's side of the measurement, in the product's image: a .pfx opened by the image's `openssl` over pipes,
// the certificate's facts read from what came out, signing with that key in this process, one signed XML in the form
// Brazilian fiscal documents use, and the key packed into a new .pfx. ONLY=open,facts,sign,xml,pack picks parts.
// Every certificate is made up by make-certs.sh. `open`, `facts` and `pack` need no writable path at all; `sign` and
// `xml` write what the checking tools read to /tmp and /work.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const C = "/certs";
const PASS = "made-up-password";
const ACCENT = "certificação-2026";
const REPEAT = Number(process.env.REPEAT ?? 20);
const want = (p: string) => !process.env.ONLY || process.env.ONLY.split(",").includes(p);
const say = (k: string, v: string) => console.log(k.padEnd(62) + " " + v);
const head = (t: string) => console.log("\n## " + t);
const why = (e: unknown) => { const x = e as any; return `${x?.name ?? "Error"}${x?.code ? " " + x.code : ""}: ${String(x?.message ?? x).split("\n")[0]!.slice(0, 200)}`; };
const stats = (ms: number[]) => { const s = [...ms].sort((a, b) => a - b); return `median ${s[Math.floor(s.length / 2)]!.toFixed(1)} ms, fastest ${s[0]!.toFixed(1)}, slowest ${s[s.length - 1]!.toFixed(1)} (${s.length} runs)`; };

// One child process fed over pipes: `stdin` on its standard input, `fd3` on a fourth descriptor. Nothing is a file.
// node:child_process is used because Bun.spawn's own `stdio` takes three entries only.
interface Ran { code: number | null; out: Buffer; err: string; ms: number; failed?: string }
function run(cmd: string[], input: { stdin?: Uint8Array | string; fd3?: Uint8Array | string; env?: Record<string, string> } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    const t = performance.now();
    const out: Buffer[] = []; const err: Buffer[] = [];
    let child;
    try { child = spawn(cmd[0]!, cmd.slice(1), { stdio: ["pipe", "pipe", "pipe", "pipe"], env: input.env ?? { PATH: process.env.PATH ?? "" } }); }
    catch (e) { resolve({ code: null, out: Buffer.alloc(0), err: "", ms: performance.now() - t, failed: why(e) }); return; }
    child.on("error", (e) => resolve({ code: null, out: Buffer.alloc(0), err: "", ms: performance.now() - t, failed: why(e) }));
    child.stdout!.on("data", (d: Buffer) => out.push(d)); child.stderr!.on("data", (d: Buffer) => err.push(d));
    child.on("close", (code) => resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString(), ms: performance.now() - t }));
    for (const [stream, data] of [[child.stdio[3], input.fd3], [child.stdin, input.stdin]] as const) {
      (stream as any)?.on("error", () => {}); // a child that stops reading early (a wrong password) closes its end
      (stream as any)?.end(data ?? "");
    }
  });
}

// The opening: the file on standard input, the password on descriptor 3, the key and certificates on standard output.
const openArgs = ["openssl", "pkcs12", "-noenc", "-legacy", "-passin", "fd:3"];
const openPfx = (file: Uint8Array, password: string, args = openArgs, env?: Record<string, string>) => run(args, { stdin: file, fd3: password + "\n", env });
const blocks = (pem: string, kind: string) => pem.match(new RegExp(`-----BEGIN ${kind}-----[\\s\\S]*?-----END ${kind}-----`, "g")) ?? [];

/** What the server would keep, or the reason it refuses, in words. */
interface Opened { key: crypto.KeyObject; keyPem: string; leaf: crypto.X509Certificate; leafPem: string; chain: string[] }
function sort(r: Ran, now = new Date()): { ok: Opened } | { refused: string } {
  if (r.failed) return { refused: /ENOENT/.test(r.failed) ? "this server has no openssl program" : `openssl could not be started (${r.failed})` };
  if (r.code !== 0) {
    if (/invalid password/i.test(r.err)) return { refused: "the password is wrong" };
    if (/unable to load provider|could not load.*legacy|legacy.*(unavailable|not available)/i.test(r.err)) return { refused: "this server's openssl has no legacy provider" };
    if (/unsupported|Error outputting keys and certificates/i.test(r.err)) return { refused: "the file is packed in a way this server cannot read" };
    return { refused: "this is not a certificate file (.pfx) the server can read" };
  }
  const text = r.out.toString();
  const keys = blocks(text, "(?:RSA |EC |ENCRYPTED )?PRIVATE KEY"); const certs = blocks(text, "CERTIFICATE");
  if (keys.length === 0) return { refused: "the file holds no private key" };
  if (keys.length > 1) return { refused: "the file holds more than one private key" };
  if (certs.length === 0) return { refused: "the file holds no certificate" };
  const key = crypto.createPrivateKey(keys[0]!);
  const leafPem = certs.find((c) => new crypto.X509Certificate(c).checkPrivateKey(key));
  if (!leafPem) return { refused: "no certificate in the file belongs to its key" };
  const leaf = new crypto.X509Certificate(leafPem);
  if (new Date(leaf.validTo) <= now) return { refused: `the certificate ran out on ${new Date(leaf.validTo).toISOString()}` };
  if (new Date(leaf.validFrom) > now) return { refused: `the certificate is not valid before ${new Date(leaf.validFrom).toISOString()}` };
  return { ok: { key, keyPem: keys[0]!, leaf, leafPem, chain: certs.filter((c) => c !== leafPem) } };
}
const firstError = (err: string) => err.split("\n").filter((l) => l.trim() && !/^Warning/.test(l)).slice(0, 2).map((l) => l.replace(/^[0-9A-F]{8,}:/, "").trim().slice(0, 150)).join(" | ") || "(nothing on standard error)";
const writable = () => { try { const r = Bun.spawnSync(["sh", "-c", "find / -xdev -type d -writable 2>/dev/null; find /dev /tmp /run /var/tmp -type d -writable 2>/dev/null | sort -u"]); return [...new Set(r.stdout.toString().split("\n").filter(Boolean))]; } catch { return []; } };
const filesIn = (dirs: string[]) => dirs.flatMap((d) => { try { return readdirSync(d).map((f) => `${d}/${f}`); } catch { return []; } });

head("Where this ran");
const v = Bun.spawnSync(["openssl", "version", "-a"]).stdout.toString().split("\n");
say("Bun", `${Bun.version} (${process.arch}); its own TLS library: ${process.versions.boringssl ? "BoringSSL " + process.versions.boringssl : "openssl field " + process.versions.openssl}`);
say("the image's openssl program", `${v[0]}; ${Bun.spawnSync(["sh", "-c", "command -v openssl"]).stdout.toString().trim()}`);
say("its providers, asked for with -provider legacy -provider default", Bun.spawnSync(["openssl", "list", "-providers", "-provider", "legacy", "-provider", "default"]).stdout.toString().split("\n").filter((l) => /^\s{2}\S|version/.test(l)).map((l) => l.trim()).join(" ").replace(/version: /g, ""));
say("the legacy provider's file", Bun.spawnSync(["sh", "-c", "ls -l $(openssl version -m | cut -d'\"' -f2)/legacy.so | awk '{print $9, $5 \" bytes\"}'; dpkg -S legacy.so 2>/dev/null | cut -d: -f1 | tr '\\n' ' '"]).stdout.toString().trim().replace(/\n/g, "; from the package "));
say("packages", Bun.spawnSync(["sh", "-c", "dpkg-query -W -f '${Package} ${Version}; ' openssl openssl-provider-legacy libssl3t64 2>/dev/null"]).stdout.toString().trim());
const dirs = writable();
say("directories this process can write to", dirs.length ? dirs.join(" ") : "none");
say("this process runs as", Bun.spawnSync(["id"]).stdout.toString().trim());

const packings: [string, string, string][] = [
  ["modern", PASS, "modern packing (AES-256, SHA-256), RSA 2048"],
  ["legacy", PASS, "legacy packing (RC2-40 and 3DES, SHA-1), RSA 2048"],
  ["tripledes", PASS, "3DES packing (SHA-1), RSA 2048"],
  ["accent", ACCENT, "a password with accents, modern packing"],
  ["accentlegacy", ACCENT, "a password with accents, legacy packing"],
  ["ec256", PASS, "elliptic-curve key P-256, modern packing"],
  ["ec256legacy", PASS, "elliptic-curve key P-256, legacy packing"],
  ["ec384", PASS, "elliptic-curve key P-384, modern packing"],
  ["pbmac1", PASS, "the newer integrity check (PBMAC1), RSA 2048"],
  ["emptypass", "", "an empty password, modern packing"],
  ["nochain", PASS, "no issuing authority inside, modern packing"],
];
const pfx = (n: string) => readFileSync(`${C}/${n}.pfx`);

if (want("open")) {
  head(`Opening over pipes: ${openArgs.join(" ")}  (file on standard input, password on descriptor 3)`);
  for (const [name, pass, label] of packings) {
    const times: number[] = []; let last: Ran | null = null;
    for (let i = 0; i < REPEAT; i++) { last = await openPfx(pfx(name), pass); times.push(last.ms); }
    const s = sort(last!);
    say(`${name}.pfx: ${label}`, "ok" in s
      ? `opened; ${s.ok.key.asymmetricKeyType} key${s.ok.key.asymmetricKeyDetails?.modulusLength ? " " + s.ok.key.asymmetricKeyDetails.modulusLength : ""}${s.ok.key.asymmetricKeyDetails?.namedCurve ? " " + s.ok.key.asymmetricKeyDetails.namedCurve : ""}, its certificate and ${s.ok.chain.length} more; ${stats(times)}`
      : `REFUSED: ${s.refused} [exit ${last!.code}: ${firstError(last!.err)}]`);
  }
  const base: number[] = []; for (let i = 0; i < REPEAT; i++) base.push((await run(["openssl", "version"])).ms);
  say("for scale: the same child process running `openssl version`", stats(base));
  const par = performance.now(); await Promise.all(Array.from({ length: 10 }, () => openPfx(pfx("modern"), PASS)));
  say("10 files opened at once", `${(performance.now() - par).toFixed(0)} ms for all`);

  head("The other ways of handing the two in (the modern file, once each)");
  const env = { PATH: process.env.PATH ?? "", PFX_PASSWORD: PASS };
  for (const [label, r] of [
    ["password on standard input (-passin stdin), the file on descriptor 3 as /dev/fd/3", await run(["openssl", "pkcs12", "-noenc", "-legacy", "-passin", "stdin", "-in", "/dev/fd/3"], { stdin: PASS + "\n", fd3: pfx("modern") })],
    ["password first on standard input (-passin stdin), then the file after it", await run(["openssl", "pkcs12", "-noenc", "-legacy", "-passin", "stdin"], { stdin: Buffer.concat([Buffer.from(PASS + "\n"), pfx("modern")]) })],
    ["password in the child's environment (-passin env:), the file on standard input", await run(["openssl", "pkcs12", "-noenc", "-legacy", "-passin", "env:PFX_PASSWORD"], { stdin: pfx("modern"), env })],
  ] as const) {
    const s = sort(r); say(label, "ok" in s ? "opened" : `no: ${s.refused} [exit ${r.code}: ${firstError(r.err)}]`);
  }
  say("what Bun gives a child as standard input and as descriptor 3", (await run(["sh", "-c", "readlink /proc/self/fd/0 /proc/self/fd/3 | sed 's/:.*//' | tr '\\n' ' '"])).out.toString().trim() + " (a socket cannot be opened again by its /dev/fd path; a pipe can)");

  head("What each failure says");
  const fail = async (label: string, file: Uint8Array, pass: string, args = openArgs, envx?: Record<string, string>) => {
    const r = await openPfx(file, pass, args, envx); const s = sort(r);
    say(label, "ok" in s ? "OPENED (not refused)" : `refused: "${s.refused}"`);
    console.log(`      openssl: ${r.failed ? r.failed : `exit ${r.code}, ${r.out.length} bytes out; ${firstError(r.err)}`}`);
  };
  await fail("the wrong password (modern packing)", pfx("modern"), "not-it");
  await fail("the wrong password (legacy packing)", pfx("legacy"), "not-it");
  await fail("the wrong password (elliptic-curve key)", pfx("ec256"), "not-it");
  await fail("no password where one is needed", pfx("modern"), "");
  await fail("a password where the file has an empty one", pfx("emptypass"), "something");
  await fail("the accented password typed without its accents", pfx("accent"), "certificacao-2026");
  await fail("the accented password in Latin-1 bytes, not UTF-8", pfx("accent"), Buffer.from(ACCENT, "latin1") as never);
  await fail("no key inside (certificates only)", pfx("nokey"), PASS);
  if (existsSync(`${C}/keyonly.pfx`) && pfx("keyonly").length) await fail("a key and no certificate", pfx("keyonly"), PASS);
  await fail("the file cut short", pfx("truncated"), PASS);
  await fail("random bytes named .pfx", pfx("garbage"), PASS);
  await fail("a PEM file named .pfx", pfx("pemrenamed"), PASS);
  await fail("an empty file", pfx("empty"), PASS);
  await fail("legacy packing, opened without -legacy", pfx("legacy"), PASS, ["openssl", "pkcs12", "-noenc", "-passin", "fd:3"]);
  await fail("legacy packing where the legacy provider is missing", pfx("legacy"), PASS, openArgs, { PATH: process.env.PATH ?? "", OPENSSL_MODULES: "/nonexistent" });
  await fail("modern packing where the legacy provider is missing", pfx("modern"), PASS, openArgs, { PATH: process.env.PATH ?? "", OPENSSL_MODULES: "/nonexistent" });
  await fail("modern packing there, opened without -legacy", pfx("modern"), PASS, ["openssl", "pkcs12", "-noenc", "-passin", "fd:3"], { PATH: process.env.PATH ?? "", OPENSSL_MODULES: "/nonexistent" });
  await fail("a server with no openssl program", pfx("modern"), PASS, ["openssl-that-is-not-there", "pkcs12", "-noenc", "-legacy", "-passin", "fd:3"]);
  await fail("a certificate already run out", pfx("expired"), PASS);
  await fail("a certificate that starts tomorrow", pfx("notyet"), PASS);
  const big = "x".repeat(2000);
  await fail("a password of 2,000 characters", pfx("modern"), big);
  say("files in the writable directories after all of this", JSON.stringify(filesIn(dirs)));
}

if (want("facts")) {
  head("The certificate's facts, read in this process from what came out");
  for (const name of ["modern", "ec256", "expired"]) {
    const r = await openPfx(pfx(name), PASS); const text = r.out.toString();
    const key = crypto.createPrivateKey(blocks(text, "PRIVATE KEY")[0]!);
    const t = performance.now();
    const leafPem = blocks(text, "CERTIFICATE").find((c) => new crypto.X509Certificate(c).checkPrivateKey(key))!;
    const x = new crypto.X509Certificate(leafPem);
    const facts = { names: x.subject.replace(/\n/g, ", "), issuedBy: x.issuer.replace(/\n/g, ", "), from: new Date(x.validFrom).toISOString(), until: new Date(x.validTo).toISOString(), sha256: x.fingerprint256, sha1: x.fingerprint, serial: x.serialNumber, otherNames: x.subjectAltName ?? "(none)", key: `${x.publicKey.asymmetricKeyType} ${x.publicKey.asymmetricKeyDetails?.modulusLength ?? x.publicKey.asymmetricKeyDetails?.namedCurve}`, authority: x.ca };
    const ms = performance.now() - t;
    console.log(`\n${name}.pfx, read by Bun's X509Certificate in ${ms.toFixed(2)} ms:`);
    for (const [k, val] of Object.entries(facts)) say("  " + k, String(val));
    say("  validFrom / validTo as Bun gives them", `${x.validFrom} / ${x.validTo}`);
    const o = await run(["openssl", "x509", "-noout", "-subject", "-issuer", "-startdate", "-enddate", "-serial", "-fingerprint", "-sha256", "-nameopt", "RFC2253"], { stdin: leafPem });
    const of = Object.fromEntries(o.out.toString().trim().split("\n").map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    console.log("  the same certificate read by the openssl program (over a pipe):");
    for (const [k, val] of Object.entries(of)) say("    " + k, String(val));
    const same = of["sha256 Fingerprint"] === x.fingerprint256 && of["serial"] === x.serialNumber && new Date(of["notAfter"]!).getTime() === new Date(x.validTo).getTime() && new Date(of["notBefore"]!).getTime() === new Date(x.validFrom).getTime();
    say("  fingerprint, serial and both dates agree", String(same));
    const san = await run(["openssl", "x509", "-noout", "-ext", "subjectAltName"], { stdin: leafPem });
    say("  the other names, by the openssl program", san.out.toString().split("\n").slice(1).join(" ").trim());
    const end = await run(["openssl", "x509", "-noout", "-checkend", "0"], { stdin: leafPem });
    say("  run out? Bun's date against now / openssl -checkend 0", `${new Date(x.validTo) <= new Date()} / exit ${end.code} (${end.out.toString().trim()})`);
    const chainOk = await run(["openssl", "verify", "-CAfile", `${C}/ca.pem`, "-untrusted", `${C}/int.pem`, "-purpose", "sslclient"], { stdin: leafPem });
    say("  the chain to the made-up root, by the openssl program", (chainOk.out.toString().trim() || firstError(chainOk.err)).slice(0, 140));
  }
}

const rsa = async () => (sort(await openPfx(pfx("legacy"), PASS)) as { ok: Opened }).ok;
const curve = async (n = "ec256") => (sort(await openPfx(pfx(n), PASS)) as { ok: Opened }).ok;
const P = crypto.constants;

if (want("sign")) {
  head("Signing with the key that came over the pipe, in this process; each signature checked by the openssl program");
  const data = Buffer.from('<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><Reference URI="#lote1"></Reference></SignedInfo>');
  writeFileSync("/tmp/data.bin", data); writeFileSync("/tmp/other.bin", Buffer.concat([data, Buffer.from(" ")]));
  const r = await rsa(); const e256 = await curve("ec256"); const e384 = await curve("ec384");
  for (const [n, o] of [["rsa", r], ["ec256", e256], ["ec384", e384]] as const) writeFileSync(`/tmp/${n}.pub.pem`, o.leaf.publicKey.export({ type: "spki", format: "pem" }));
  const check = (pub: string, digest: string, sig: Buffer, extra: string[] = [], file = "/tmp/data.bin") => {
    writeFileSync("/tmp/sig.bin", sig);
    const c = Bun.spawnSync(["openssl", "dgst", "-" + digest, ...extra, "-verify", `/tmp/${pub}.pub.pem`, "-signature", "/tmp/sig.bin", file]);
    return (c.stdout.toString().trim() || c.stderr.toString().trim()).split("\n")[0]!.slice(0, 60);
  };
  const time = (f: () => unknown, n = 300) => { const t = performance.now(); for (let i = 0; i < n; i++) f(); return ((performance.now() - t) / n).toFixed(2) + " ms each"; };
  const row = (label: string, pub: string, digest: string, make: () => Buffer, extra: string[] = [], toDer?: (s: Buffer) => Buffer) => {
    try {
      const sig = make(); const forCheck = toDer ? toDer(sig) : sig;
      say(label, `${sig.length} bytes; openssl: ${check(pub, digest, forCheck, extra)}; one byte added: ${check(pub, digest, forCheck, extra, "/tmp/other.bin")}; ${time(make)}`);
    } catch (e) { say(label, "NO: " + why(e)); }
  };
  console.log("RSA 2048, the key out of legacy.pfx:");
  for (const d of ["sha1", "sha256", "sha384", "sha512"]) row(`  PKCS#1 v1.5 with ${d.toUpperCase()}`, "rsa", d, () => crypto.sign(d, data, r.key));
  const pss = ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:digest"];
  for (const d of ["sha256", "sha384", "sha512"]) row(`  RSA-PSS with ${d.toUpperCase()}, salt as long as the digest`, "rsa", d, () => crypto.sign(d, data, { key: r.key, padding: P.RSA_PKCS1_PSS_PADDING, saltLength: P.RSA_PSS_SALTLEN_DIGEST }), pss);
  row("  RSA-PSS with SHA-1 (not in the chosen list)", "rsa", "sha1", () => crypto.sign("sha1", data, { key: r.key, padding: P.RSA_PKCS1_PSS_PADDING, saltLength: P.RSA_PSS_SALTLEN_DIGEST }), pss);
  // ECDSA: DER is what openssl and X.509 use; "raw" (r then s, fixed width) is what XML signatures and JOSE use.
  const rawToDer = (s: Buffer) => { const h = s.length / 2; const int = (b: Buffer) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.subarray(i); if (v[0]! & 0x80) v = Buffer.concat([Buffer.from([0]), v]); return Buffer.concat([Buffer.from([2, v.length]), v]); }; const body = Buffer.concat([int(s.subarray(0, h)), int(s.subarray(h))]); return Buffer.concat([Buffer.from(body.length < 128 ? [0x30, body.length] : [0x30, 0x81, body.length]), body]); };
  console.log("Elliptic-curve keys, out of ec256.pfx and ec384.pfx:");
  for (const [n, o, ds] of [["ec256", e256, ["sha256", "sha384", "sha512", "sha1"]], ["ec384", e384, ["sha384", "sha256"]]] as const) {
    for (const d of ds) row(`  ECDSA ${o.key.asymmetricKeyDetails?.namedCurve} with ${d.toUpperCase()}, DER signature`, n, d, () => crypto.sign(d, data, o.key));
    row(`  ECDSA ${o.key.asymmetricKeyDetails?.namedCurve} with ${ds[0]!.toUpperCase()}, raw signature (r then s)`, n, ds[0]!, () => crypto.sign(ds[0]!, data, { key: o.key, dsaEncoding: "ieee-p1363" }), [], rawToDer);
  }
  console.log("A scheme asked of the wrong kind of key:");
  for (const [label, f] of [
    ["  RSA-PSS asked of the elliptic-curve key", () => crypto.sign("sha256", data, { key: e256.key, padding: P.RSA_PKCS1_PSS_PADDING, saltLength: P.RSA_PSS_SALTLEN_DIGEST })],
    ["  a raw ECDSA signature asked of the RSA key", () => crypto.sign("sha256", data, { key: r.key, dsaEncoding: "ieee-p1363" })],
    ["  a digest that does not exist (sha3-999)", () => crypto.sign("sha3-999", data, r.key)],
    ["  MD5 with the RSA key", () => crypto.sign("md5", data, r.key)],
  ] as const) { try { const s = f(); const d = label.includes("MD5") ? "md5" : "sha256"; say(label, `SIGNED all the same: ${s.length} bytes; checked by openssl as a plain ${label.includes("elliptic") ? "ECDSA" : "PKCS#1 v1.5"} signature with ${d}: ${check(label.includes("elliptic") ? "ec256" : "rsa", d, s)}`); } catch (e) { say(label, "refused: " + why(e)); } }
  say("  key kinds, for the caller to check first", `${r.key.asymmetricKeyType} / ${e256.key.asymmetricKeyType} ${e256.key.asymmetricKeyDetails?.namedCurve} / ${e384.key.asymmetricKeyType} ${e384.key.asymmetricKeyDetails?.namedCurve}`);

  console.log("The same keys held as WebCrypto keys marked not extractable:");
  const sub = crypto.webcrypto.subtle;
  const web = async (label: string, o: Opened, pub: string, imp: any, alg: any, digest: string, extra: string[] = [], toDer?: (s: Buffer) => Buffer) => {
    try {
      const k = await sub.importKey("pkcs8", o.key.export({ format: "der", type: "pkcs8" }), imp, false, ["sign"]);
      const sig = Buffer.from(await sub.sign(alg, k, data));
      let refusal = "exported!"; try { await sub.exportKey("pkcs8", k); } catch (e) { refusal = String((e as Error).message).slice(0, 40); }
      const t = performance.now(); for (let i = 0; i < 100; i++) await sub.sign(alg, k, data);
      say(label, `${sig.length} bytes; openssl: ${check(pub, digest, toDer ? toDer(sig) : sig, extra)}; ${((performance.now() - t) / 100).toFixed(2)} ms each; export: "${refusal}"`);
    } catch (e) { say(label, "NO: " + why(e)); }
  };
  for (const d of ["SHA-1", "SHA-256", "SHA-384", "SHA-512"]) await web(`  RSASSA-PKCS1-v1_5 with ${d}`, r, "rsa", { name: "RSASSA-PKCS1-v1_5", hash: d }, "RSASSA-PKCS1-v1_5", d.replace("-", "").toLowerCase());
  for (const [d, len] of [["SHA-256", 32], ["SHA-384", 48], ["SHA-512", 64]] as const) await web(`  RSA-PSS with ${d}`, r, "rsa", { name: "RSA-PSS", hash: d }, { name: "RSA-PSS", saltLength: len }, d.replace("-", "").toLowerCase(), pss);
  await web("  ECDSA P-256 with SHA-256 (WebCrypto signs raw only)", e256, "ec256", { name: "ECDSA", namedCurve: "P-256" }, { name: "ECDSA", hash: "SHA-256" }, "sha256", [], rawToDer);
  await web("  ECDSA P-384 with SHA-384", e384, "ec384", { name: "ECDSA", namedCurve: "P-384" }, { name: "ECDSA", hash: "SHA-384" }, "sha384", [], rawToDer);

  const bigData = crypto.randomBytes(5 * 1024 * 1024); const t = performance.now(); crypto.sign("sha1", bigData, r.key);
  say("one RSA-SHA1 signature over 5 MB", `${(performance.now() - t).toFixed(0)} ms`);
  say("hashes Bun's node:crypto lists", crypto.getHashes().filter((h) => /^(sha1|sha256|sha384|sha512|RSA-SHA1)$/i.test(h)).join(", "));
}

// One document in the form NF-e uses: an enveloped signature over the element named by Id, canonical XML 1.0,
// SHA-1 digest, RSA-SHA1 signature, the certificate embedded. The XML is written already in canonical form (no white
// space between tags, no self-closing tags, attributes in order), so canonicalizing is string work: the element signed
// and SignedInfo each get the namespace they inherit, and nothing else changes. Made-up content.
const NFE = "http://www.portalfiscal.inf.br/nfe"; const DSIG = "http://www.w3.org/2000/09/xmldsig#"; const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
function signNfe(o: Opened, sign: (bytes: Buffer) => Buffer, digestName = "sha1", sigAlg = `${DSIG}rsa-sha1`, digestAlg = `${DSIG}sha1`) {
  const id = "NFe35261200000000000000550010000000011000000019";
  const inner = `<ide><cUF>35</cUF><natOp>Venda de mercadoria &amp; serviço — operação fictícia</natOp><mod>55</mod><serie>1</serie><nNF>1</nNF></ide><emit><CNPJ>00000000000000</CNPJ><xNome>Example Contabilidade Ltda</xNome></emit><total><vNF>10.00</vNF></total>`;
  const digest = crypto.createHash(digestName).update(`<infNFe xmlns="${NFE}" Id="${id}" versao="4.00">${inner}</infNFe>`, "utf8").digest("base64");
  const info = (ns: string) => `<SignedInfo${ns}><CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="${sigAlg}"></SignatureMethod><Reference URI="#${id}"><Transforms><Transform Algorithm="${DSIG}enveloped-signature"></Transform><Transform Algorithm="${C14N}"></Transform></Transforms><DigestMethod Algorithm="${digestAlg}"></DigestMethod><DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;
  const value = sign(Buffer.from(info(` xmlns="${DSIG}"`), "utf8")).toString("base64");
  const cert = o.leafPem.replace(/-----[A-Z ]+-----|\s/g, "");
  return `<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="${NFE}"><infNFe Id="${id}" versao="4.00">${inner}</infNFe><Signature xmlns="${DSIG}">${info("")}<SignatureValue>${value}</SignatureValue><KeyInfo><X509Data><X509Certificate>${cert}</X509Certificate></X509Data></KeyInfo></Signature></NFe>`;
}

if (want("xml")) {
  head("One signed XML in the NF-e form, written to /work for a second tool to check");
  const r = await rsa();
  const t = performance.now(); const xml = signNfe(r, (b) => crypto.sign("sha1", b, r.key)); const ms = performance.now() - t;
  writeFileSync("/work/nfe-signed.xml", xml);
  writeFileSync("/work/nfe-tampered.xml", xml.replace("<vNF>10.00</vNF>", "<vNF>90.00</vNF>"));
  writeFileSync("/work/nfe-sha256.xml", signNfe(r, (b) => crypto.sign("sha256", b, r.key), "sha256", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2001/04/xmlenc#sha256"));
  say("nfe-signed.xml (RSA-SHA1, SHA-1 digest, certificate embedded)", `${Buffer.byteLength(xml)} bytes, built and signed in ${ms.toFixed(2)} ms`);
  say("nfe-tampered.xml", "the same with the total changed after signing (the control)");
  say("nfe-sha256.xml", "the same form with RSA-SHA256 and a SHA-256 digest");
  console.log(xml.slice(0, 420) + " … " + xml.slice(xml.indexOf("<Signature"), xml.indexOf("<Signature") + 330) + " …");
}

if (want("pack")) {
  head("The kept key and certificates packed into a new .pfx, over pipes, with a one-time password");
  const o = await rsa(); const e = await curve();
  const out = existsSync("/work") && process.env.KEEP_PACKED ? "/work" : null;
  const ways: [string, string[]][] = [
    ["modern", []],
    ["legacy", ["-legacy"]],
    ["tripledes", ["-keypbe", "PBE-SHA1-3DES", "-certpbe", "PBE-SHA1-3DES", "-macalg", "sha1"]],
    ["aes-sha1mac", ["-macalg", "sha1"]],
    ["pbmac1", ["-pbmac1_pbkdf2"]],
  ];
  const passwords: Record<string, string> = {};
  for (const [who, held] of [["rsa", o], ["ec", e]] as const) {
    for (const [way, flags] of ways) {
      const once = crypto.randomBytes(18).toString("base64url");
      const args = ["openssl", "pkcs12", "-export", "-name", "certificate", "-passout", "fd:3", ...flags];
      const times: number[] = []; let made: Ran | null = null;
      for (let i = 0; i < REPEAT; i++) { made = await run(args, { stdin: held.keyPem + "\n" + held.leafPem + "\n" + held.chain.join("\n") + "\n", fd3: once + "\n" }); times.push(made.ms); }
      if (made!.code !== 0) { say(`${who}, ${way}`, `NOT packed: exit ${made!.code}: ${firstError(made!.err)}`); continue; }
      const back = sort(await openPfx(made!.out, once));
      const info = await run(["openssl", "pkcs12", "-info", "-noout", "-legacy", "-passin", "fd:3"], { stdin: made!.out, fd3: once + "\n" });
      const shape = info.err.split("\n").filter((l) => /MAC:|Encrypted data|Keybag/.test(l)).map((l) => l.replace(/, Iteration \d+/g, "").replace(/PKCS7 |Shrouded /g, "").trim()).join("; ");
      const wrong = sort(await openPfx(made!.out, "not-it"));
      say(`${who}, ${way}${flags.length ? " (" + flags.join(" ") + ")" : " (openssl's default)"}`, `${made!.out.length} bytes; ${stats(times)}`);
      console.log(`      ${shape}`);
      console.log(`      opened again with the one-time password: ${"ok" in back ? `yes, same key ${back.ok.keyPem === held.keyPem}, same certificate ${back.ok.leaf.fingerprint256 === held.leaf.fingerprint256}, ${back.ok.chain.length} more` : "NO: " + back.refused}; with another password: ${"ok" in wrong ? "OPENED" : wrong.refused}`);
      if (out) { writeFileSync(`${out}/packed-${who}-${way}.pfx`, made!.out); passwords[`packed-${who}-${way}.pfx`] = once; }
    }
  }
  if (out) { writeFileSync(`${out}/packed-passwords.json`, JSON.stringify(passwords)); say("written for the browser's store to try", Object.keys(passwords).length + " files in /work (the only files this part writes, and only for that)"); }
  else say("files in the writable directories after this", JSON.stringify(filesIn(dirs)));
}
