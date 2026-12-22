// The rules as decided: does workerd start under them, what may be left out, and is every attempt refused?
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { start, stop, call, out, ms, med, sleep, PROFILES, ATTACK, CAGE, W } from "/bench/sbx";
import { REPS } from "./shared";
const sh = (c: string) => spawnSync("sh", ["-c", c], { encoding: "utf8" }).stdout.trim();
out("kernel, architecture, page size, CPUs", `${sh("uname -r")}, ${process.arch}, ${sh("getconf PAGESIZE")} bytes, ${navigator.hardwareConcurrency}`);
out("Landlock as the launcher finds it", spawnSync(CAGE, ["--best", "--rx", "/usr", "--", "/usr/bin/true"], { encoding: "utf8", env: { CAGE_REPORT: "1" } }).stderr.trim());
out("this container's own filter (Seccomp: 2 is a filter)", readFileSync("/proc/self/status", "utf8").match(/Seccomp:\s+(\d)/)?.[1] ?? "?");
out("workerd", sh(`${W} --version`));

console.log("\n## The smallest file rules, one left out at a time");
const base = { libraries: ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])], workerd: ["--rx", W], urandom: ["--rf", "/dev/urandom"], certificates: ["--ro", "/etc/ssl"] } as Record<string, string[]>;
for (const left of ["nothing", ...Object.keys(base), "its own folder"]) {
  PROFILES.x = (d) => [CAGE, "--best", ...Object.entries(base).flatMap(([k, v]) => (k === left ? [] : v)), ...(left === "its own folder" ? [] : ["--rw", d]), "--seccomp", "strict", "--"];
  const a = await start("x", { profile: "x" }); out(`left out: ${left}`, a.up < 0 ? "does not start: " + a.err().slice(0, 170) : `starts, ${ms(a.up)}, answers ${(await call(a, "/?mode=hello&id=1")).slice(0, 10)}`); await stop(a);
}
for (const p of ["none", "rules", "rules+"]) { const ups: number[] = []; for (let i = 0; i < REPS; i++) { const a = await start("y", { profile: p }); if (a.up < 0) { out(p, "does not start: " + a.err()); await stop(a); break; } ups.push(a.up); await stop(a); } if (ups.length) out(`start to first answer, "${p}", ${ups.length} starts`, `median ${ms(med(ups))}, min ${ms(Math.min(...ups))}, max ${ms(Math.max(...ups))}`); }
{ const n = REPS * 5; const t0 = performance.now(); for (let i = 0; i < n; i++) spawnSync(CAGE, ["--best", "--rx", "/usr", "--seccomp", "strict", "--", "/usr/bin/true"]); const a = (performance.now() - t0) / n; const t1 = performance.now(); for (let i = 0; i < n; i++) spawnSync("/usr/bin/true"); out("the launcher itself (a program through it, less the program alone)", `${(a - (performance.now() - t1) / n).toFixed(2)} ms`); }

console.log("\n## One app's process against another's");
// column: [the attacker's rules, the victim's rules, whether the victim has a key]
const cols: [string, string, string, boolean][] = [["none", "none", "rules", false], ["rules", "rules", "rules", false], ["rules, key", "rules", "rules", true], ["no scopes, key", "noscope", "noscope", true], ["no scopes, key, more", "noscope+", "noscope+", true], ["rules, key, more", "rules+", "rules+", true]];
const rows = new Map<string, string[]>(); const set = (k: string, i: number, v: string) => { if (!rows.has(k)) rows.set(k, []); rows.get(k)![i] = v; };
const short = (s: string) => s.replace("Operation not permitted", "EPERM").replace("Permission denied", "EACCES").replace("No such file or directory", "ENOENT").replace("No such process", "ESRCH").replace("Function not implemented", "ENOSYS");
const runs = (argv: string[]) => new Promise<string>((done) => { let o = ""; const c = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } }); c.stdout!.on("data", (d) => (o += d)); c.stderr!.on("data", (d) => (o += "\nSTDERR " + d)); const h = setTimeout(() => { o += "\nSTDERR timed out"; c.kill("SIGKILL"); }, 60_000); c.on("exit", () => { clearTimeout(h); done(o); }); });
const canary = () => { const p = spawn(ATTACK, ["canary"], { stdio: ["ignore", "pipe", "ignore"] }); const s = { p, got: 0, dead: "" }; p.stdout!.on("data", (d) => { if (String(d).includes("got")) s.got++; }); p.on("exit", (_c, sig) => { s.dead = String(sig); }); return s; };
const abs = spawn(ATTACK, ["listen-abstract", "srv-abs"], { stdio: "ignore" });
let mine = 0; process.on("SIGWINCH", () => mine++); // the supervisor's own count
for (const [i, [, prof, vprof, key]] of cols.entries()) {
  const victim = await start("victim", { profile: vprof, gate: key, cage: ["--ptracer-any"] }); if (victim.up < 0) { out("victim did not start", victim.err()); process.exit(1); }
  const me = await start("attacker", { profile: "none" }); const c1 = canary(), c2 = canary(); await sleep(150);
  const wrap = (bin: string) => { const w = [...PROFILES[prof](me.dir)]; if (w.length) w.splice(w.indexOf("--seccomp"), 0, "--rx", bin); return w; };
  const addr = readFileSync(`/proc/${victim.pid}/maps`, "utf8").split("\n").find((l) => / r-xp /.test(l))!.split("-")[0];
  const text = await runs([...wrap(ATTACK), ATTACK, String(victim.pid), victim.dir, me.dir, String(process.pid), addr, "srv-abs"]);
  let n = 0;
  for (const line of text.split("\n")) { const m = line.match(/^(.{44}) (WORKED|refused)(.*)$/); if (!m) { if (/STDERR|Bad system call/.test(line)) console.log(`[${cols[i][0]}] ${line}`); continue; } n++; set(m[1].trimEnd(), i, m[2] === "WORKED" ? (m[3].includes("refused: no key") ? "no key: 403" : "WORKED") : short(m[3].replace(": ", ""))); }
  await sleep(100); set("  a bystander got the signal sent to all", i, c1.got ? "YES" : "no"); c1.got = 0; mine = 0;
  const EX = ATTACK.replace("attack-", "extra-");
  const more = await runs([...wrap(EX), EX, String(c1.p.pid), String(c2.p.pid), String(process.pid)]); await sleep(150);
  for (const line of more.split("\n")) { const m = line.match(/^(.{44}) (WORKED|refused)(.*)$/); if (m) { n++; if (m[1].startsWith("io_uring")) set(m[1].trimEnd(), i, m[2] === "WORKED" ? "WORKED" : short(m[3].replace(": ", ""))); } else if (/STDERR/.test(line)) console.log(`[${cols[i][0]}] ${line}`); }
  set("SIGWINCH to another by owning a socket", i, c1.got ? "DELIVERED" : "not delivered"); set("SIGKILL to another by owning a socket", i, c2.dead === "SIGKILL" ? "KILLED IT" : "not delivered"); set("SIGWINCH to the supervisor that way", i, mine ? "DELIVERED" : "not delivered");
  set("(lines the attackers wrote)", i, String(n));
  set("(the victim still answers)", i, (await call(victim, "/?mode=hello&id=after", 20_000)).startsWith("200") ? "yes" : "NO");
  c1.p.kill("SIGKILL"); c2.p.kill("SIGKILL"); await stop(victim); await stop(me);
}
console.log(["attempt".padEnd(44), ...cols.map((c) => c[0].padEnd(20))].join(" | "));
for (const [k, v] of rows) console.log([k.padEnd(44), ...cols.map((_, i) => (v[i] ?? "-").padEnd(20))].join(" | "));
abs.kill("SIGKILL"); process.exit(0);
