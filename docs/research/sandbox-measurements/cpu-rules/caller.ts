// The callers, as a process of their own beside the supervisor: they stand in for the server, which calls apps and
// knows nothing of the supervisor's clock. Reads a plan as JSON (first argument), prints what it saw as JSON.
import { call, sleep, now, pct } from "./sbx";
type Plan = { ms: number; warm?: number; seed?: number; quiet?: string[]; loops?: { dir: string; path: string }[]; honest?: { name: string; dir: string; path: string; perSec: number }[] };
const plan: Plan = JSON.parse(process.argv[2]);
let seed = plan.seed ?? 1; const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const warm = plan.warm ?? 0, t0 = now(), over = () => now() - t0 >= warm + plan.ms, early = () => now() - t0 < warm;
console.log("go");   // the loads start now; what is seen in the first `warm` ms is kept apart
const stats = (a: number[]) => ({ n: a.length, p50: pct(a, 50), p90: pct(a, 90), p99: pct(a, 99), max: a.length ? Math.max(...a) : NaN });

// quiet apps: one small call to each in turn, then 5 ms of rest
const quiet: number[] = [], quietEarly: number[] = []; let quietFailed = 0;
const probing = (async () => { while (plan.quiet?.length && !over()) { for (const dir of plan.quiet) { const t = now(); const r = await call({ dir }, "/?mode=hello&id=q", 10_000); if (r.startsWith("200")) (early() ? quietEarly : quiet).push(now() - t); else quietFailed++; } await sleep(5); } })();

// loopers: one caller each, the same call again as soon as it is answered
const loops = (plan.loops ?? []).map((l) => { const s = { done: 0, failed: 0 }; return { s, run: (async () => { while (!over()) { const r = await call(l, l.path, 60_000); if (r.startsWith("200")) s.done++; else s.failed++; } })() }; });

// honest busy apps: calls arrive at random moments at a steady rate, whether or not the last one was answered
const honest = (plan.honest ?? []).map((h) => { const lat: number[] = []; const s = { name: h.name, sent: 0, failed: 0, lat, pending: [] as Promise<void>[] };
  return { s, run: (async () => { let at = now(); while (!over()) { at += (-Math.log(1 - rand()) * 1000) / h.perSec; const d = at - now(); if (d > 0) await sleep(d); if (over()) break; const t = now(), count = !early(); if (count) s.sent++; s.pending.push(call(h, h.path, 30_000).then((r) => { if (!count) return; if (r.startsWith("200")) lat.push(now() - t); else s.failed++; })); } })() }; });

await probing; await Promise.all(loops.map((l) => l.run)); await Promise.all(honest.map((h) => h.run));
const wall = now() - t0;
await Promise.all(honest.flatMap((h) => h.s.pending));
console.log(JSON.stringify({ wall, quiet: { ...stats(quiet), failed: quietFailed }, quietEarly: stats(quietEarly), loops: loops.map((l) => l.s), honest: honest.map((h) => ({ name: h.s.name, sent: h.s.sent, failed: h.s.failed, ...stats(h.s.lat) })) }));
process.exit(0);
