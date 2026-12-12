// What one app's process can do to another's, supposing its code escaped the isolate and makes system calls.
import { spawn } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { start, stop, PROFILES, ATTACK, ROOT, sleep, out, call } from "./sbx";
const profiles = (process.env.PROFILES ?? "none,first,first+unix,first+scope,first+ownproc,first+strict,best").split(",");
const abs = spawn(ATTACK, ["listen-abstract", "srv-abs"], { stdio: "ignore" });
let canaryGot = 0; const canary = spawn(ATTACK, ["canary"], { stdio: ["ignore", "pipe", "ignore"] }); canary.stdout!.on("data", (d) => { if (String(d).includes("got")) canaryGot++; }); await sleep(150);
const rows = new Map<string, string[]>(); const order: string[] = [];
for (const [i, prof] of profiles.entries()) {
  // the victim is always closed as fully as we know how, and lets anyone past Yama, so that Yama is not what refuses
  const victim = await start("victim", { profile: process.env.VICTIM ?? "best", cage: ["--ptracer-any"] });
  if (victim.up < 0) { out("victim did not start", victim.err()); process.exit(1); }
  const me = await start("attacker", { profile: "none" }); // only for its folder and its server socket
  const addr = readFileSync(`/proc/${victim.pid}/maps`, "utf8").split("\n").find((l) => / r-xp /.test(l))!.split("-")[0];
  const argv = [...PROFILES[prof](me.dir), ATTACK, String(victim.pid), victim.dir, me.dir, String(process.pid), addr, "srv-abs"];
  const text = await new Promise<string>((done) => { let o = ""; const c = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } }); c.stdout!.on("data", (d) => (o += d)); c.stderr!.on("data", (d) => (o += "\nSTDERR " + d)); const h = setTimeout(() => { o += "\nSTDERR attacker timed out"; c.kill("SIGKILL"); }, 15000); c.on("exit", () => { clearTimeout(h); done(o); }); });
  for (const line of text.split("\n")) { const m = line.match(/^(.{44}) (WORKED|refused)(.*)$/); if (!m) { if (line.startsWith("STDERR") || (line && !line.startsWith("--"))) console.log(`[${prof}] ${line}`); continue; }
    const k = m[1].trimEnd(); if (!rows.has(k)) { rows.set(k, []); order.push(k); } rows.get(k)![i] = m[2] === "WORKED" ? "WORKED" + (process.env.DETAIL ? m[3] : "") : m[3].replace(": ", "").replace("Operation not permitted", "EPERM").replace("Permission denied", "EACCES").replace("No such file or directory", "ENOENT").replace("No such process", "ESRCH"); }
  await sleep(100); { const k = "  the canary got that signal"; if (!rows.has(k)) { rows.set(k, []); order.splice(order.findIndex((x) => x.startsWith("kill(-1")) + 1, 0, k); } rows.get(k)![i] = canaryGot ? "YES" : "no"; canaryGot = 0; }
  out(`[${prof}] victim still answers`, (await call(victim, "/?mode=hello&id=after", 2000)).slice(0, 40));
  await stop(victim); await stop(me);
}
console.log("\n" + ["attempt".padEnd(44), ...profiles.map((p) => p.padEnd(14))].join(" | "));
for (const k of order) console.log([k.padEnd(44), ...profiles.map((_, i) => (rows.get(k)![i] ?? "-").padEnd(14))].join(" | "));
abs.kill("SIGKILL"); canary.kill("SIGKILL"); process.exit(0);
