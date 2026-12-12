// Follow-ups: a given-up call that only makes requests, a WebSocket whose process is killed or whose server end closes,
// and the "nothing came back" rule against honest load.
import { start, stop, call, out, ms, sleep } from "./sbx";
const P = process.env.PROFILE ?? "best"; const t0 = performance.now(); const now = () => Math.round(performance.now() - t0);
// 1. requests only
{ const beats: number[] = []; const a = await start("f", { profile: P, outbound: (req) => { if (req.url.includes("/beat")) beats.push(now()); return new Response("ok"); } });
  const T = now(); const r = await call(a, "/?mode=fetchbeat&tag=F&hold=10000", 2500); await sleep(9500);
  out("a call making one request a second, given up at 2.5 s", `${r.slice(0, 18)}; requests seen at ${beats.map((b) => b - T).join(", ")} ms, none later in ${now() - T} ms`); await stop(a); }
// 2. the same with the request handed to waitUntil
// 3. a WebSocket: kill the process, and close it from the server's end
{ let ws: any, closed = "", beats = 0; const a = await start("k", { profile: P, outbound: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")), websocket: { open(w: any) { ws = w; }, message() { beats++; }, close(_w: any, code: number) { closed = `code ${code} at ${now()} ms`; } } });
  void call(a, "/?mode=wsbeat&tag=K&hold=30000", 1000); await sleep(2500); const k = now(); a.p.kill("SIGKILL"); await sleep(500);
  out("WebSocket open, its process killed", closed ? `server saw close ${closed} (kill at ${k} ms, ${beats} beats before)` : "server saw no close within 500 ms"); await stop(a); }
{ let ws: any, closed = "", beats = 0, after = 0, shut = 0; const a = await start("s", { profile: P, outbound: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no")), websocket: { open(w: any) { ws = w; }, message() { beats++; if (shut) after++; }, close(_w: any, code: number) { closed = `code ${code} at ${now()} ms`; } } });
  void call(a, "/?mode=wsbeat&tag=S&hold=8000", 1000); await sleep(2500); shut = now(); ws.close(1001, "call given up"); await sleep(7000);
  out("WebSocket open, the server closes its end when it gives the call up", `closed ${closed} (asked at ${shut} ms); beats after that: ${after}; the process still answers: ${(await call(a, "/?mode=hello&id=z", 2000)).slice(0, 12)}`); await stop(a); }
// 4. "nothing came back for T while something is pending" against honest load
for (const [K, B] of [[16, 200], [4, 1000], [16, 1000]]) {
  const a = await start("g", { profile: P }); let on = true, last = performance.now(), gap = 0; const work = Array.from({ length: K }, async () => { while (on) { await call(a, `/?mode=spin&ms=${B}`, 120_000); const n = performance.now(); gap = Math.max(gap, n - last); last = n; } });
  await sleep(300); last = performance.now(); gap = 0; await sleep(8000); on = false; await Promise.all(work);
  out(`longest silence from a process serving ${K} callers of ${B} ms loops`, ms(gap)); await stop(a);
}
process.exit(0);
