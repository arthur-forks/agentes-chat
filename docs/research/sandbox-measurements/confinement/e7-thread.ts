// The thread rule: how fast a supervisor's ping finds a process whose code holds the thread, and how often a busy
// but honest app fails the same ping.
import { start, stop, call, out, ms, med, pct, sleep } from "./sbx";
const P = process.env.PROFILE ?? "best";
// 1. honest load: K callers, each calling a loop of B ms again and again; a ping every 100 ms
for (const B of [10, 50, 200, 1000]) for (const K of [1, 4, 16]) {
  const a = await start("t", { profile: P }); let on = true; const work = Array.from({ length: K }, async () => { while (on) await call(a, `/?mode=spin&ms=${B}`, 60_000); });
  await sleep(300); const lat: number[] = []; const t0 = performance.now(); const pend: Promise<void>[] = [];
  while (performance.now() - t0 < 5000) { const t = performance.now(); pend.push(call(a, "/?mode=hello&id=ping", 30_000).then(() => void lat.push(performance.now() - t))); await sleep(100); }
  await Promise.all(pend); on = false; await Promise.all(work);
  out(`pings while ${String(K).padStart(2)} callers run ${String(B).padStart(4)} ms loops`, `${lat.length} pings, ms: median ${med(lat).toFixed(0)} / p99 ${pct(lat, 99).toFixed(0)} / max ${Math.max(...lat).toFixed(0)} | slower than 250 ms: ${lat.filter((x) => x > 250).length}, 1 s: ${lat.filter((x) => x > 1000).length}, 5 s: ${lat.filter((x) => x > 5000).length}`);
  await stop(a);
}
// 2. a process that never lets go: ping every I ms, give up at T ms, call it stuck after F failures in a row
for (const [I, T, F] of [[1000, 250, 1], [1000, 1000, 1], [1000, 1000, 3], [5000, 5000, 1]]) {
  const found: number[] = [];
  for (let k = 0; k < 6; k++) { const a = await start("s", { profile: P }); let fails = 0, at = 0, loopAt = 0; let on = true;
    const sup = (async () => { while (on) { const r = await call(a, "/?mode=hello&id=ping", T); if (r.startsWith("200")) fails = 0; else if (++fails >= F && loopAt) { at = performance.now(); on = false; break; } await sleep(I); } })();
    await sleep(Math.random() * I); loopAt = performance.now(); void call(a, "/?mode=forever", 60_000); await sup; found.push(at - loopAt);
    const k0 = performance.now(); await stop(a); if (k === 0) out(`  (kill and reap took ${ms(performance.now() - k0)})`, ""); }
  out(`endless loop found: ping every ${I} ms, give up at ${T} ms, ${F} in a row`, `ms: min ${Math.min(...found).toFixed(0)} / median ${med(found).toFixed(0)} / max ${Math.max(...found).toFixed(0)}`);
}
process.exit(0);
