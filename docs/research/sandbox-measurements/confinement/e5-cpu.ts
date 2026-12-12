// CPU read from outside, pausing and resuming a process, and where a heap bomb peaks under each data limit.
import { readFileSync } from "node:fs";
import { start, stop, call, out, ms, sleep, cpuMs } from "./sbx";
const P = process.env.PROFILE ?? "best";
const rssMb = (pid: number) => +readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1] * 4096 / 2 ** 20;
// 0. the heap bomb's peak, watched every 2 ms
for (const [m, v8] of [[576, []], [768, []], [1024, []], [768, ["--max-old-space-size=128"]], [0, ["--max-old-space-size=128"]]] as [number, string[]][]) {
  const a = await start("h", { profile: P, pre: m ? ["prlimit", `--data=${m * 2 ** 20}`] : [], v8 }); let peak = 0; const h = setInterval(() => { try { peak = Math.max(peak, rssMb(a.pid)); } catch {} }, 2);
  const t = performance.now(); const r = await call(a, "/?mode=heap&n=400", 60_000); clearInterval(h); await sleep(100);
  out(`heap bomb, data limit ${m || "none"}${v8.length ? ", heap flag 128" : ""}`, `peak RSS seen ${peak.toFixed(0)} MB after ${ms(performance.now() - t)}, ${a.dead() ? "process ended " + a.dead() + " " + a.err().slice(0, 90) : "alive: " + r.slice(0, 40)}`); await stop(a);
}
// 1. CPU time from /proc/<pid>/stat
{ const a = await start("c", { profile: P }); const c0 = cpuMs(a.pid); const t0 = performance.now(); await call(a, "/?mode=spin&ms=2000"); out("a 2,000 ms loop as read from outside", `${cpuMs(a.pid) - c0} ms of CPU in ${ms(performance.now() - t0)}`);
  const t1 = performance.now(); for (let i = 0; i < 20000; i++) cpuMs(a.pid); out("reading one process's CPU time", `${((performance.now() - t1) / 20).toFixed(1)} µs each`);
  const c1 = cpuMs(a.pid); await sleep(2000); out("the same process idle for 2 s", `${cpuMs(a.pid) - c1} ms of CPU`);
// 2. pause and resume
  a.p.kill("SIGSTOP"); await sleep(50); const st = readFileSync(`/proc/${a.pid}/stat`, "utf8"); out("state after SIGSTOP", st.slice(st.lastIndexOf(")") + 2, st.lastIndexOf(")") + 3) + " (T is stopped)");
  { const t = performance.now(); const r = call(a, "/?mode=hello&id=p", 10_000); setTimeout(() => a.p.kill("SIGCONT"), 1000); out("a call made while paused, resumed after 1 s", `${(await r).slice(0, 20)} after ${ms(performance.now() - t)}`); }
  { a.p.kill("SIGSTOP"); const t = performance.now(); const r = await call(a, "/?mode=hello&id=p", 500); out("a call made while paused, caller gives up at 500 ms", `${r.slice(0, 30)} after ${ms(performance.now() - t)}`); a.p.kill("SIGCONT"); out("  after resuming, the next call", (await call(a, "/?mode=hello&id=p2", 2000)).slice(0, 20)); }
  { const t = performance.now(); const r = call(a, "/?mode=spin&ms=1000", 10_000); await sleep(200); const c = cpuMs(a.pid); a.p.kill("SIGSTOP"); await sleep(1000); const used = cpuMs(a.pid) - c; a.p.kill("SIGCONT"); out("a 1,000 ms loop paused for 1 s in the middle", `${(await r).slice(0, 12)} after ${ms(performance.now() - t)}; CPU used while paused ${used} ms`); }
  await stop(a); }
// 3. an open outbound WebSocket across a pause
{ const closes: string[] = []; let sent = 0, failed = 0; const t0 = performance.now();
  const a = await start("w", { profile: P, outbound: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")), websocket: { open(w: any) { w.h = setInterval(() => { const r = w.send("push " + ++sent); if (r <= 0) failed++; }, 100); }, message() {}, close(w: any, code: number) { clearInterval(w.h); closes.push(`closed code ${code} at ${Math.round(performance.now() - t0)} ms`); } } });
  const t = performance.now(); const r = call(a, "/?mode=ws&hold=4000", 20_000); await sleep(1000); a.p.kill("SIGSTOP"); await sleep(2000); a.p.kill("SIGCONT");
  const body = await r; const got = (JSON.parse(body.slice(4)).got as string[]).map((g) => +g.split("ms")[0]);
  const gaps = got.slice(1).map((g, i) => g - got[i]); const burst = got.filter((g) => g >= 2990 && g <= 3060).length;
  out("WebSocket held 4 s, process paused from 1 s to 3 s", `server sent ${sent} (failed sends ${failed}), app got ${got.length}; longest gap ${Math.max(...gaps)} ms; ${burst} arrived together on resume; call took ${ms(performance.now() - t)}; server saw: ${closes.join(", ") || "no close during the pause"}`);
  await stop(a); }
process.exit(0);
