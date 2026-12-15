// Throwaway: other ways to make headless Chrome present the certificate. A setting in the profile's own
// Preferences file (no root needed), and where each Chrome the runner may use reads its managed policy.
// Not product code. Run as a plain user; 05-routes.sh opens the policy folders to it for the trial.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, MODE, ms, now, row, section, sh } from "./lib";

const CERTS = process.env.CERTS ?? "/tmp/certs";
const NSS = path.join(os.homedir(), ".pki/nssdb");
const db = `sql:${NSS}`;
const ONE = "https://site.test:8443/";
const dirs = (process.env.POLICY_DIRS ?? "/etc/opt/chrome/policies/managed").split(",");

const b = await boot();
mkdirSync(NSS, { recursive: true });
if (!existsSync(path.join(NSS, "cert9.db"))) sh(["certutil", "-d", db, "-N", "--empty-password"]);
sh(["certutil", "-d", db, "-A", "-n", "trial-authority", "-t", "C,,", "-i", `${CERTS}/ca.crt`]);
sh(["pk12util", "-d", db, "-i", `${CERTS}/client.pfx`, "-W", "trial"]);
const who = async () => {
  const t = now();
  const opened = await b.act("open", [ONE], {}, 20);
  if (!opened.success) return `did not open after ${ms(now() - t)}: ${String(opened.error).slice(0, 90)}`;
  return `the server saw: ${(await b.act("get", ["text", "#cert"])).data?.text}`;
};
await b.act("open", ["about:blank"]);
row("mode", MODE, "the browser", await b.manager.info?.());
await b.stop();
const profile = path.join(b.workspace, readdirSync(b.workspace).find((n) => n.endsWith(b.org.agentId.slice(0, 8))) ?? "", ".agentes/browser");
const prefsFile = path.join(profile, "Default/Preferences");

section("1. A setting in the profile's own Preferences file (written by the runner's user, no root)");
{
  const prefs = JSON.parse(readFileSync(prefsFile, "utf8"));
  prefs.profile ??= {};
  prefs.profile.content_settings ??= {};
  prefs.profile.content_settings.exceptions ??= {};
  prefs.profile.content_settings.exceptions.auto_select_certificate = {
    "https://site.test:8443,*": { last_modified: "13400000000000000", setting: { filters: [{ ISSUER: { CN: "Trial Authority" } }] } },
  };
  writeFileSync(prefsFile, JSON.stringify(prefs));
  row("with the exception written while the browser is stopped", await who());
  await b.stop();
  const after = JSON.parse(readFileSync(prefsFile, "utf8"));
  row("what Chrome kept of it in the file", JSON.stringify(after.profile?.content_settings?.exceptions?.auto_select_certificate ?? "nothing"));
  if (after.profile?.content_settings?.exceptions) delete after.profile.content_settings.exceptions.auto_select_certificate;
  writeFileSync(prefsFile, JSON.stringify(after));
}

section("2. The managed policy, folder by folder");
for (const dir of dirs) {
  if (!existsSync(dir)) {
    row(dir, "not there");
    continue;
  }
  const file = path.join(dir, "trial-visit.json");
  writeFileSync(file, JSON.stringify({ AutoSelectCertificateForUrls: [JSON.stringify({ pattern: "https://site.test:8443", filter: {} })] }));
  await b.stop();
  row(dir, await who());
  await b.stop();
  rmSync(file, { force: true });
}
sh(["certutil", "-d", db, "-F", "-n", "trial-client"]);
sh(["certutil", "-d", db, "-D", "-n", "trial-authority"]);
await b.close();
console.log("\ndone");
process.exit(0);
