// A fallback kept on record: the same call made by the image's `openssl s_client`, one child process per call, for
// the day Bun's own TLS cannot answer some server. The guard's rules are kept by the command line: it connects to
// the checked address (-connect), sends and checks the name (-servername, -verify_hostname, -verify_return_error),
// and follows nothing, since it only carries bytes. The key and certificates reach it over descriptors: Bun hands a
// child sockets, which `openssl` cannot open by path, so a three-line `sh` turns them into pipes (here-documents)
// and replaces itself with `openssl`. Nothing is written to disk, and nothing secret is in the command line.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const C = "/certs"; const ADDR = "44.55.77.10"; const LATER = "asks-later.measure.example";
const leaf = readFileSync(`${C}/client.pem`, "utf8"); const chain = readFileSync(`${C}/int.pem`, "utf8"); const key = readFileSync(`${C}/client.key`, "utf8");
const say = (k: string, v: string) => console.log(k.padEnd(74) + " " + v);
const SH = `leaf=$(cat <&3); chain=$(cat <&4); key=$(cat <&5)
exec 3<&- 4<&- 5<&-
exec openssl s_client -connect "$1" -servername "$2" -verify_hostname "$2" -verify_return_error -verify_quiet -CAfile "$3" -quiet $4 -cert /dev/fd/6 -cert_chain /dev/fd/7 -key /dev/fd/8 6<<__LEAF__ 7<<__CHAIN__ 8<<__KEY__
$leaf
__LEAF__
$chain
__CHAIN__
$key
__KEY__
`;
interface Answer { status: number; headers: Record<string, string>; body: Buffer; ms: number }
function viaOpenssl(o: { address: string; port: number; name: string; path: string; method?: string; body?: string; ca?: string; leaf?: string; chain?: string; key?: string; flags?: string }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const t = performance.now();
    const child = spawn("sh", ["-c", SH, "sh", `${o.address}:${o.port}`, o.name, o.ca ?? `${C}/ca.pem`, o.flags ?? ""], { stdio: ["pipe", "pipe", "pipe", "pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } });
    const out: Buffer[] = []; let err = "";
    child.stdout!.on("data", (d: Buffer) => out.push(d)); child.stderr!.on("data", (d: Buffer) => (err += d));
    for (const s of [child.stdin, child.stdio[3], child.stdio[4], child.stdio[5]]) (s as any).on("error", () => {});
    (child.stdio[3] as any).end(o.leaf ?? leaf); (child.stdio[4] as any).end(o.chain ?? chain); (child.stdio[5] as any).end(o.key ?? key);
    const body = o.body ?? "";
    child.stdin!.end(`${o.method ?? "GET"} ${o.path} HTTP/1.1\r\nHost: ${o.name}\r\nUser-Agent: agentes.chat\r\nConnection: close\r\n${body ? `Content-Type: application/soap+xml\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` : ""}\r\n${body}`);
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      const raw = Buffer.concat(out); const cut = raw.indexOf("\r\n\r\n");
      if (cut < 0) return reject(new Error(`openssl exit ${code}: ${err.split("\n").filter((l) => /error|verif|alert/i.test(l)).map((l) => l.replace(/^[0-9A-F]+:/, "")).join(" | ").slice(0, 230) || err.trim().split("\n").pop()?.slice(0, 200) || "no answer"}`));
      const lines = raw.subarray(0, cut).toString("latin1").split("\r\n"); const headers: Record<string, string> = {};
      for (const l of lines.slice(1)) { const i = l.indexOf(":"); headers[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim(); }
      let rest = raw.subarray(cut + 4);
      if (/chunked/i.test(headers["transfer-encoding"] ?? "")) { const parts: Buffer[] = []; for (;;) { const nl = rest.indexOf("\r\n"); const n = parseInt(rest.subarray(0, nl).toString(), 16); if (!n || nl < 0) break; parts.push(rest.subarray(nl + 2, nl + 2 + n)); rest = rest.subarray(nl + 4 + n); } rest = Buffer.concat(parts); }
      resolve({ status: Number(lines[0]!.split(" ")[1]), headers, body: rest, ms: performance.now() - t });
    });
  });
}
async function row(label: string, o: Parameters<typeof viaOpenssl>[0]) {
  try { const a = await viaOpenssl(o); say(label, `status ${a.status} in ${a.ms.toFixed(0)} ms${a.status === 200 ? "; the stand-in saw: " + a.body.toString().trim().slice(0, 140) : a.headers["location"] ? "; Location: " + a.headers["location"] + " (not followed)" : ""}`); }
  catch (e) { say(label, "FAILED: " + String((e as Error).message).slice(0, 250)); }
}
console.log(`\n## The image's openssl s_client as the caller, one child process per call (${Bun.spawnSync(["openssl", "version"]).stdout.toString().trim()})`);
const base = { address: ADDR, port: 443, name: LATER, path: "/asks" };
await row("renegotiation (443 /asks), GET", base);
await row("renegotiation (443 /asks), POST of 20,000 bytes", { ...base, method: "POST", body: "x".repeat(20000) });
await row("renegotiation (443 /asks), POST of 100,000 bytes", { ...base, method: "POST", body: "x".repeat(100000) });
await row("first handshake (8443)", { ...base, port: 8443, path: "/open" });
await row("TLS 1.3 allowed (9443 /asks), as it is", { ...base, port: 9443 });
await row("TLS 1.3 allowed (9443 /asks), with -enable_pha", { ...base, port: 9443, flags: "-enable_pha" });
await row("only SHA-1 signatures listed (7445), as it is", { ...base, port: 7445 });
await row("no extended master secret, RSA key exchange with CBC (7446)", { ...base, port: 7446 });
await row("the elliptic-curve certificate", { ...base, leaf: readFileSync(`${C}/ec256.pem`, "utf8"), key: readFileSync(`${C}/ec256.key`, "utf8") });
await row("no certificate that the stand-in knows (another authority's)", { ...base, leaf: readFileSync(`${C}/stranger.pem`, "utf8"), key: readFileSync(`${C}/stranger.key`, "utf8"), chain: "" });
await row("the checked address under a name its certificate does not carry", { ...base, name: "other.measure.example" });
await row("an authority this side does not trust", { ...base, ca: `${C}/strangerca.pem` });
await row("/moved: a redirect", { ...base, path: "/moved" });
const ms: number[] = [];
for (let i = 0; i < 30; i++) ms.push((await viaOpenssl(base)).ms);
ms.sort((a, b) => a - b);
say("30 calls in a row, renegotiation (443 /asks)", `median ${ms[15]!.toFixed(1)} ms, fastest ${ms[0]!.toFixed(1)}, slowest ${ms[29]!.toFixed(1)}`);
const t = performance.now(); await Promise.all(Array.from({ length: 10 }, () => viaOpenssl(base)));
say("10 calls at once", `${(performance.now() - t).toFixed(0)} ms for all`);
// What a look at the processes shows while a call is under way: the command line holds no key.
const slow = spawn("sh", ["-c", SH, "sh", `${ADDR}:443`, LATER, `${C}/ca.pem`, ""], { stdio: ["pipe", "pipe", "pipe", "pipe", "pipe", "pipe"] });
(slow.stdio[3] as any).end(leaf); (slow.stdio[4] as any).end(chain); (slow.stdio[5] as any).end(key);
await new Promise((r) => setTimeout(r, 400));
const cmd = readFileSync(`/proc/${slow.pid}/cmdline`).toString().replace(/\0/g, " "); const env = readFileSync(`/proc/${slow.pid}/environ`).toString();
say("the child's command line while connected", cmd.slice(0, 200).trim());
say("  holds key material / its environment does", `${/PRIVATE KEY|MII/.test(cmd)} / ${/PRIVATE KEY|MII/.test(env)}`);
slow.kill("SIGKILL");
