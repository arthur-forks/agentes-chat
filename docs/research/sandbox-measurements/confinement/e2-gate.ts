// A key held by two platform workers inside each process: does it close a neighbour's sockets where Landlock cannot
// (a kernel older than Landlock ABI 9), and what does it cost?
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { start, stop, call, PROFILES, ATTACK, out, ms, med, pct, sleep } from "./sbx";
const GP = process.env.GATE_PROFILE ?? "first";
const victim = await start("victim", { profile: GP, gate: true, cage: ["--ptracer-any"] });
if (victim.up < 0) { out("gated app did not start", victim.err()); process.exit(1); }
out("gated app: start to first answer", ms(victim.up));
out("gated app: a call with the key", await call(victim, "/?mode=secret"));
out("gated app: a call without the key", await call({ dir: victim.dir }, "/?mode=secret"));
const me = await start("attacker", { profile: "none" });
const addr = readFileSync(`/proc/${victim.pid}/maps`, "utf8").split("\n").find((l) => / r-xp /.test(l))!.split("-")[0];
const argv = [...PROFILES[GP](me.dir), ATTACK, String(victim.pid), victim.dir, me.dir, String(process.pid), addr];
const text = await new Promise<string>((done) => { let o = ""; const c = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] }); c.stdout!.on("data", (d) => (o += d)); c.on("exit", () => done(o)); });
for (const l of text.split("\n")) if (/tools on its socket|as the victim|victim's code|environ|cmdline/.test(l)) console.log("attacker under the first confinement: " + l);
await stop(me);
// outbound still works through the gate, a WebSocket too
const ws = await start("wsapp", { profile: GP, gate: true, outbound: (req, srv) => (srv.upgrade(req) ? undefined : new Response("plain " + new URL(req.url).pathname)), websocket: { open(w: any) { w.send("push 1"); }, message(w: any, m: any) { w.send("echo: " + m); }, close() {} } });
out("gated app: an outbound WebSocket", (await call(ws, "/?mode=ws&hold=300")).slice(0, 120));
await stop(ws);
// what the gate costs on a call
const plain = await start("plain", { profile: GP });
for (const [name, a] of [["no gate", plain], ["with the gate", victim]] as const) {
  for (let i = 0; i < 300; i++) await call(a, "/?mode=hello&id=w");
  const t: number[] = []; for (let i = 0; i < 3000; i++) { const t0 = performance.now(); await call(a, "/?mode=hello&id=x"); t.push(performance.now() - t0); }
  out(`one call, ${name}: median / p99`, `${med(t).toFixed(3)} ms / ${pct(t, 99).toFixed(3)} ms`);
}
await sleep(300);
out("idle RSS, no gate / with the gate", `${(+readFileSync(`/proc/${plain.pid}/statm`, "utf8").split(" ")[1] * 4 / 1024).toFixed(1)} MB / ${(+readFileSync(`/proc/${victim.pid}/statm`, "utf8").split(" ")[1] * 4 / 1024).toFixed(1)} MB`);
await stop(plain); await stop(victim); process.exit(0);
