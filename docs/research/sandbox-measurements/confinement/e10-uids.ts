// One user per app: the separation left where there is no Landlock (inside gVisor), or as a second wall beside it.
// The driver must be root with CAP_SETUID, CAP_SETGID, CAP_CHOWN, CAP_DAC_OVERRIDE, CAP_KILL and, only so this test can read
// the victim's memory map for an address to aim at, CAP_SYS_PTRACE: it plays a root supervisor. The apps get no capability.
import { spawn } from "node:child_process";
import { readFileSync, chownSync, chmodSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { start, stop, call, PROFILES, ATTACK, ROOT, out, sleep } from "./sbx";
if (process.getuid!() !== 0) { out("one user per app", "not measured: the driver is not root here"); process.exit(0); }
const as = (uid: number) => ["setpriv", `--reuid=${uid}`, `--regid=${uid}`, "--clear-groups", "--bounding-set=-all", "--inh-caps=-all", "--no-new-privs"];
mkdirSync(ROOT, { recursive: true }); chmodSync(ROOT, 0o711);
const prof = process.env.UID_PROFILE ?? "seccomp";
// each app's folder belongs to its own user, mode 0700; the server's socket in it is opened to that user alone
async function app(name: string, uid: number, extra: string[] = []) {
  const dir = `${ROOT}/${name}`; mkdirSync(dir, { recursive: true });
  const a = await start(name, { profile: prof, pre: as(uid), cage: extra, wait: false });
  chmodSync(dir, 0o700); for (const f of ["config.capnp", "app.js", "out.sock"]) chownSync(`${dir}/${f}`, uid, uid); chownSync(dir, uid, uid);
  for (let i = 0; i < 2000; i++) { if (existsSync(dir + "/app.sock") && (await call(a, "/?mode=hello&id=1", 500)).startsWith("200")) return a; if (a.dead()) break; await sleep(5); }
  out(name + " did not start", a.dead() + " " + a.err()); process.exit(1);
}
const victim = await app("victim", 2001, ["--ptracer-any"]); const me = await app("attacker", 2002);
out("victim runs as", readFileSync(`/proc/${victim.pid}/status`, "utf8").match(/Uid:\s+(\d+)/)![1] + ", attacker as 2002, profile " + prof);
const addr = readFileSync(`/proc/${victim.pid}/maps`, "utf8").split("\n").find((l) => / r-xp /.test(l))!.split("-")[0];
const argv = [...as(2002), ...PROFILES[prof](me.dir), ATTACK, String(victim.pid), victim.dir, me.dir, String(process.pid), addr];
const text = await new Promise<string>((done) => { let o = ""; const c = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } }); c.stdout!.on("data", (d) => (o += d)); c.stderr!.on("data", (d) => (o += "STDERR " + d)); const h = setTimeout(() => c.kill("SIGKILL"), 15000); c.on("exit", () => { clearTimeout(h); done(o); }); });
console.log(text.replace(/Operation not permitted/g, "EPERM").replace(/Permission denied/g, "EACCES"));
out("victim still answers", (await call(victim, "/?mode=hello&id=after", 2000)).slice(0, 20));
await stop(victim); await stop(me); process.exit(0);
