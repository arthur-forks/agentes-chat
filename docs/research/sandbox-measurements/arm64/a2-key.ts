// The per-app key under the full rules: does it work, and what does it cost?
import { start, stop, call, out, ms, med, pct, sleep, pss } from "/bench/sbx";
import { REPS, status } from "./shared";
const P = "rules", CALLS = REPS * 150;
const ws = await start("ws", { profile: P, gate: true, outbound: (req, srv) => (srv.upgrade(req) ? undefined : new Response("plain")), websocket: { open(w: any) { w.send("push 1"); }, message(w: any, m: any) { w.send("echo: " + m); }, close() {} } });
if (ws.up < 0) { out("did not start with a key", ws.err()); process.exit(1); }
out("a call with the key / without it", `${await call(ws, "/?mode=secret")} / ${await call({ dir: ws.dir }, "/?mode=secret")}`);
out("an outbound WebSocket through the key", (await call(ws, "/?mode=ws&hold=300")).slice(0, 120)); await stop(ws);
const ups: Record<string, number[]> = { plain: [], key: [] };
for (let i = 0; i < REPS; i++) for (const k of ["plain", "key"]) { const a = await start("s", { profile: P, gate: k === "key" }); ups[k].push(a.up); await stop(a); }
for (const k of ["plain", "key"]) out(`start to first answer, ${k}, ${REPS} starts`, `median ${ms(med(ups[k]))}, min ${ms(Math.min(...ups[k]))}, max ${ms(Math.max(...ups[k]))}`);
const a = await start("plain", { profile: P }), b = await start("key", { profile: P, gate: true });
const fill = []; for (let i = 0; i < 10; i++) fill.push(await start("n" + i, { profile: P, gate: i % 2 === 0 }));
await sleep(500);
out("idle, no key: RSS / its own (PSS)", `${status(a.pid, "VmRSS").toFixed(1)} MB / ${(pss(a.pid) / 1024).toFixed(1)} MB`);
out("idle, with the key: RSS / its own (PSS)", `${status(b.pid, "VmRSS").toFixed(1)} MB / ${(pss(b.pid) / 1024).toFixed(1)} MB   (beside 10 other apps)`);
for (const x of fill) await stop(x);
for (let round = 0; round < 2; round++) for (const [k, x] of [["no key", a], ["with the key", b]] as const) {
  for (let i = 0; i < CALLS / 10; i++) await call(x, "/?mode=hello&id=w");
  const t: number[] = []; for (let i = 0; i < CALLS; i++) { const t0 = performance.now(); await call(x, "/?mode=hello&id=x"); t.push(performance.now() - t0); }
  out(`one call, ${k}, round ${round + 1}: median / p99`, `${med(t).toFixed(3)} ms / ${pct(t, 99).toFixed(3)} ms`);
}
await stop(a); await stop(b); process.exit(0);
