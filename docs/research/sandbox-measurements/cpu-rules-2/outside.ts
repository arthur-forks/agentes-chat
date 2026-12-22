// What is outside the App sandbox, in a container of its own with its own CPUs: the server that calls the apps, and
// the database and the service behind a WebSocket that apps reach. Told what to do over /s/ctl.sock.
import { rmSync } from "node:fs";
import { call, sleep, now, epoch, pct } from "./sbx";
type Plan = { ms: number; warm: number; seed: number; quiet?: string[]; loops?: { dir: string; path: string }[]; honest?: { name: string; dir: string; path: string; perSec: number }[] };
const stats = (a: number[]) => ({ n: a.length, p50: pct(a, 50), p90: pct(a, 90), p99: pct(a, 99), max: a.length ? Math.max(...a) : NaN });

async function run(plan: Plan, t0: number) {
  let seed = plan.seed; const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const cpu0 = process.cpuUsage(), over = () => now() - t0 >= plan.warm + plan.ms, early = () => now() - t0 < plan.warm;
  // quiet apps: one small call to each in turn, then 5 ms of rest
  const quiet: number[] = [], quietEarly: number[] = []; let quietFailed = 0;
  const probing = (async () => { while (plan.quiet?.length && !over()) { for (const dir of plan.quiet) { const t = now(); const e = early(); const r = await call({ dir }, "/?mode=hello&id=q", 10_000); if (r.startsWith("200")) (e ? quietEarly : quiet).push(now() - t); else quietFailed++; } await sleep(5); } })();
  // loopers: one caller each, the same call again as soon as it is answered
  const loops = (plan.loops ?? []).map((l) => { const s = { done: 0, failed: 0 }; return { s, run: (async () => { while (!over()) { const r = await call(l, l.path, 60_000); if (r.startsWith("200")) s.done++; else s.failed++; } })() }; });
  // honest busy apps: calls arrive at random moments at a steady rate, whether or not the last one was answered
  const honest = (plan.honest ?? []).map((h) => { const lat: number[] = []; const s = { name: h.name, sent: 0, failed: 0, pending: [] as Promise<void>[] };
    // as many calls as the rate gives, at moments drawn at random over the time: random arrivals whose total is what was asked for
    const drawn = [[0, plan.warm], [plan.warm, plan.ms]].flatMap(([from, len]) => Array.from({ length: Math.round((h.perSec * len) / 1000) }, () => from + rand() * len)).sort((x, y) => x - y);
    return { s, lat, run: (async () => { for (const at of drawn) { const d = t0 + at - now(); if (d > 0) await sleep(d); const t = now(), count = at >= plan.warm; if (count) s.sent++; s.pending.push(call(h, h.path, 30_000).then((r) => { if (!count) return; if (r.startsWith("200")) lat.push(now() - t); else s.failed++; })); } })() }; });
  await probing; const c = process.cpuUsage(cpu0), wall = now() - t0;
  await Promise.all(loops.map((l) => l.run)); await Promise.all(honest.map((h) => h.run)); await Promise.all(honest.flatMap((h) => h.s.pending));
  return { cpu: (c.user + c.system) / 1000 / wall, quiet: { ...stats(quiet), failed: quietFailed }, quietEarly: stats(quietEarly), loops: loops.map((l) => l.s), honest: honest.map((h) => ({ name: h.s.name, sent: h.s.sent, all: h.s.pending.length, failed: h.s.failed, ...stats(h.lat) })) };
}

const runs = new Map<number, Promise<unknown>>(), stands = new Map<string, ReturnType<typeof Bun.serve>>(); let id = 0;
rmSync("/s/ctl.sock", { force: true });
Bun.serve({ unix: "/s/ctl.sock", idleTimeout: 0, fetch: async (req) => {
  const path = new URL(req.url).pathname, body = await req.json();
  if (path === "/run") { const t0 = now(); runs.set(++id, run(body, t0)); return Response.json({ id, t0: epoch() }); }
  if (path === "/result") { const r = await runs.get(body.id); runs.delete(body.id); return Response.json(r); }
  if (path === "/stand") {
    stands.get(body.dir)?.stop(true); rmSync(body.dir + "/out.sock", { force: true });
    stands.set(body.dir, Bun.serve({ unix: body.dir + "/out.sock", idleTimeout: 0,
      fetch: async (r, srv) => { const u = new URL(r.url); if (u.pathname === "/ws") return srv.upgrade(r, { data: Object.fromEntries(u.searchParams) } as never) ? (undefined as never) : new Response("no", { status: 400 }); await sleep(+u.searchParams.get("ms")!); return new Response("row"); },
      // `count` messages at once every `every` ms, `bursts` times, then "end"; closes: what this side saw of the end
      websocket: { idleTimeout: 0, async message(ws: any, m) { if (m !== "ready") return; const d = ws.data; for (let b = 0; b < +(d.bursts ?? 1); b++) { for (let i = 0; i < +(d.count ?? 0); i++) ws.send("m" + i); await sleep(+(d.every ?? 0)); } ws.send("end"); }, close(ws: any, code: number, why: string) { closes.push({ dir: body.dir, code, why, at: epoch() }); } } } as never));
    return Response.json({});
  }
  if (path === "/closes") return Response.json(closes.splice(0));
  return new Response("?", { status: 404 });
} } as never);
const closes: unknown[] = [];
console.log("outside: listening");
