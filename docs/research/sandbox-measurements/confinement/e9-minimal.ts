// The smallest set of Landlock rules workerd starts under, and the cost of the launcher.
import { spawnSync } from "node:child_process";
import { start, stop, call, out, ms, med, CAGE, W, PROFILES } from "./sbx";
import { existsSync } from "node:fs";
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
PROFILES.nolibs = (d) => [CAGE, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--self-proc", "--rw", d, "--"];
{ const a = await start("x", { profile: "nolibs" }); out("without the system's libraries", a.up < 0 ? "does not start: " + a.err().slice(0, 150) : "starts"); await stop(a); }
const sets: [string, (d: string) => string[]][] = [
  ["itself, the system's libraries, its folder, urandom, certificates, its own /proc", (d) => [CAGE, "--best", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--self-proc", "--rw", d, "--seccomp", "strict", "--"]],
  ["the same without /proc at all", (d) => [CAGE, "--best", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d, "--seccomp", "strict", "--"]],
  ["the same without certificates", (d) => [CAGE, "--best", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--self-proc", "--rw", d, "--seccomp", "strict", "--"]],
  ["the same without /dev/urandom", (d) => [CAGE, "--best", ...LIBS, "--rx", W, "--ro", "/etc/ssl", "--self-proc", "--rw", d, "--seccomp", "strict", "--"]],
];
for (const [name, f] of sets) { PROFILES.x = f; const a = await start("x", { profile: "x" }); out(name, a.up < 0 ? "does not start: " + a.err().slice(0, 150) : "starts, " + ms(a.up) + ", answers " + (await call(a, "/?mode=hello&id=1")).slice(0, 10)); await stop(a); }
out("workerd is linked", spawnSync("sh", ["-c", `ldd ${W} 2>&1 | head -3 | tr '\\n' ';'`], { encoding: "utf8" }).stdout.slice(0, 200));
for (const prof of ["none", "first", "full", "tight"]) { const ups: number[] = []; for (let i = 0; i < 15; i++) { const a = await start("y", { profile: prof }); if (a.up < 0) { out(prof, "does not start: " + a.err()); break; } ups.push(a.up); await stop(a); } if (ups.length) out(`start to first answer, "${prof}", 15 starts`, `median ${ms(med(ups))}, min ${ms(Math.min(...ups))}, max ${ms(Math.max(...ups))}`); }
{ const t0 = performance.now(); for (let i = 0; i < 200; i++) spawnSync(CAGE, ["--best", "--rx", "/usr", "--seccomp", "strict", "--", "/usr/bin/true"]); const a = (performance.now() - t0) / 200; const t1 = performance.now(); for (let i = 0; i < 200; i++) spawnSync("/usr/bin/true"); const b = (performance.now() - t1) / 200; out("the launcher itself (run /usr/bin/true through it, minus running it bare)", `${(a - b).toFixed(2)} ms`); }
{ const r = spawnSync("setpriv", ["--landlock-access", "fs", "--landlock-rule", "path-beneath:execute,read-file,read-dir:/usr", "/usr/bin/true"]); out("setpriv of the image (util-linux 2.41.5) knows Landlock scopes?", spawnSync("sh", ["-c", "setpriv --help | grep -c -i 'landlock-scope\\|landlock.*signal'"], { encoding: "utf8" }).stdout.trim() === "0" ? "no: only --landlock-access fs and --landlock-rule" : "yes"); }
process.exit(0);
