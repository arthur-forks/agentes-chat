// Throwaway: a client certificate for one Visit, in a store of one OS user, presented by the runner's headless
// Chrome to a server that asks for one. Not product code. Run as the user whose Chrome it is; the policy folder is
// root's on a real computer and was opened to this user for the trial by 04-cert.sh.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, MODE, ms, now, row, section, sh } from "./lib";

const CERTS = process.env.CERTS ?? "/tmp/certs";
const POLICY_DIR = process.env.POLICY_DIR ?? "/etc/opt/chrome/policies/managed";
const POLICY = path.join(POLICY_DIR, "trial-visit.json");
const NSS = path.join(os.homedir(), ".pki/nssdb");
const db = `sql:${NSS}`;
const ONE = "https://site.test:8443/";
const OTHER = "https://other.test:9443/";

const b = await boot();
row("mode", MODE, "the OS user", os.userInfo().username, "its home", os.homedir(), "the store Chrome reads", NSS);
row("the store before anything", existsSync(NSS) ? readdirSync(NSS) : "not there");

/** Open `url` and say what the page reports of the handshake. */
const who = async (url: string) => {
  const t = now();
  const opened = await b.act("open", [url], {}, 20);
  if (!opened.success) return `did not open after ${ms(now() - t)}: ${opened.error}`;
  const text = await b.act("get", ["text", "#cert"]);
  return text.success ? `the server saw: ${text.data?.text}` : `no answer: ${text.error}`;
};
const restart = () => b.stop();
const policyOn = (pattern = "https://site.test:8443") =>
  writeFileSync(POLICY, JSON.stringify({ AutoSelectCertificateForUrls: [JSON.stringify({ pattern, filter: { ISSUER: { CN: "Trial Authority" } } })] }));
const policyOff = () => rmSync(POLICY, { force: true });
policyOff();

section("1. The test server's own certificate (a made-up authority): trial scaffolding, a real site has a public one");
row("before the authority is trusted", await who(ONE));
mkdirSync(NSS, { recursive: true });
if (!existsSync(path.join(NSS, "cert9.db"))) row("certutil -N (an empty store, no password)", sh(["certutil", "-d", db, "-N", "--empty-password"]).code);
row("certutil -A, the authority trusted for servers", sh(["certutil", "-d", db, "-A", "-n", "trial-authority", "-t", "C,,", "-i", `${CERTS}/ca.crt`]).code);
row("the same Chrome, still running", await who(ONE));
await restart();
row("after a restart of the browser", await who(ONE));

section("2. The client certificate in the user's store, no policy");
let t0 = now();
const imported = sh(["pk12util", "-d", db, "-i", `${CERTS}/client.pfx`, "-W", "trial"]);
row("pk12util -i client.pfx", imported.code === 0 ? "imported" : imported.err, ms(now() - t0));
row("certutil -L", sh(["certutil", "-d", db, "-L"]).out.split("\n").slice(4).map((l) => l.trim()).filter(Boolean));
row("certutil -K (private keys)", sh(["certutil", "-d", db, "-K"]).out.split("\n").filter((l) => l.startsWith("<")).map((l) => l.replace(/\s+/g, " ")));
row("the store's files", readdirSync(NSS).map((f) => `${f} ${statSync(path.join(NSS, f)).mode.toString(8).slice(-3)}`), "the folder", statSync(NSS).mode.toString(8).slice(-3), "the home", statSync(os.homedir()).mode.toString(8).slice(-3));
row("the same Chrome, still running", await who(ONE));
await restart();
row("after a restart", await who(ONE));

section("3. With Chrome's policy AutoSelectCertificateForUrls for that one address");
policyOn();
row("the policy file", POLICY, readFileSync(POLICY, "utf8"));
row("the same Chrome, still running, at once", await who(ONE));
await Bun.sleep(12_000);
row("the same Chrome, 12 s later", await who(ONE));
await restart();
t0 = now();
row("after a restart", await who(ONE), ms(now() - t0));
row("again, same browser", await who(ONE));
row("held to the address: the other server that asks for one", await who(OTHER));
row("what that other server saw in its handshakes", sh(["curl", "-sk", "https://other.test:9443/seen"]).out.slice(-200) || "none");
await restart();
row("what the servers saw, last handshakes", await b.act("open", ["https://site.test:8443/seen"]).then(async () => (await b.act("get", ["text", "body"])).data?.text?.slice(-260)));

section("4. The same store through another Chrome of the same OS user (a person's own browser on a personal account)");
{
  const scratch = path.join(os.tmpdir(), `own-chrome-${process.pid}`);
  const dom = sh(["/opt/google/chrome/chrome", "--headless=new", `--user-data-dir=${scratch}`, "--no-first-run", "--dump-dom", ONE]);
  row("a second Chrome, its own profile, same user, the policy on", /<p id="cert"[^>]*>([^<]*)</.exec(dom.out)?.[1] ?? dom.err.split("\n").pop());
  rmSync(scratch, { recursive: true, force: true });
}

section("5. Removal");
policyOff();
t0 = now();
row("certutil -F (the key and the certificate)", sh(["certutil", "-d", db, "-F", "-n", "trial-client"]).code, ms(now() - t0));
row("the same Chrome, still running, the policy file and the key gone", await who(ONE));
await Bun.sleep(12_000);
row("12 s later", await who(ONE));
await restart();
row("after a restart", await who(ONE));
row("certutil -L", sh(["certutil", "-d", db, "-L"]).out.split("\n").slice(4).map((l) => l.trim()).filter(Boolean));
row("certutil -K", sh(["certutil", "-d", db, "-K"]).out.split("\n").filter((l) => l.startsWith("<")).length, sh(["certutil", "-d", db, "-K"]).err.slice(0, 80));

section("6. What is left behind");
const grep = (file: string, what: string) => sh(["sh", "-c", `grep -c -a ${JSON.stringify(what)} ${JSON.stringify(file)}`]).out;
for (const f of readdirSync(NSS)) row(f, `${statSync(path.join(NSS, f)).size} bytes`, `lines with the client's name still in the file: ${grep(path.join(NSS, f), "Trial Client")}`, `with the authority's: ${grep(path.join(NSS, f), "Trial Authority")}`);
const profile = path.join(b.workspace, readdirSync(b.workspace).find((n) => n.endsWith(b.org.agentId.slice(0, 8))) ?? "", ".agentes/browser");
row("the browser profile: files that mention the client's name", sh(["sh", "-c", `grep -rla "Trial Client" ${JSON.stringify(profile)} | wc -l`]).out, "the site's name", sh(["sh", "-c", `grep -rla "site.test" ${JSON.stringify(profile)} | sed 's|.*/browser/||' | head -8 | tr '\\n' ' '`]).out);
row("certutil -D, the authority removed too", sh(["certutil", "-d", db, "-D", "-n", "trial-authority"]).code);
await b.close();
console.log("\ndone");
process.exit(0);
