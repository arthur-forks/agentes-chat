// The loads the cases share, and how what callers saw is counted.
import { now, sleep, pct, LIMIT } from "./lib";
import { Sup, refused, type AppOf } from "./sup";
// the honest load of the first run (../guards/g6-long.ts), ten kinds of call, eleven with a library's own
export const OPS: Record<string, string[]> = { hello: ["hello?id=1"], read: ["read?kb=77&ms=5"], big: ["read?kb=1024&ms=5"], kit: ["kit"], socket: ["socket?n=20"], upload: ["upload?kb=300"], steps: ["steps?n=200000&times=3"], fill: ["fill?shape=typed&step=10&mb=20", "drop"], wait: ["wait?ms=100"] };
export const more = (kind: string): Record<string, string[]> => (kind.startsWith("wa") ? { client: ["clients?n=1&ms=400", "leave"] } : kind.startsWith("g") ? { drive: ["drive?id=1"] } : {});
export class Tally {
  calls = 0; lost = 0; lostTo: Record<string, number> = {}; limited = 0; noStart = 0; ok: number[] = []; swap: number[] = []; said: string[] = []; slow: { at: number; ms: number; path: string }[] = []; lastMs = 0;
  // `swap`: calls that ran while the app was being replaced; `ok`: all the others that were answered
  async use(s: Sup, a: AppOf, path: string, o: { t?: number; body?: Uint8Array | Blob } = {}): Promise<boolean> {
    const x = await s.use(a, path, { t: 30_000, ...o }), ok = x.r.startsWith("200"); this.calls++; this.lastMs = x.ms;
    if (x.r === "rate_limited") this.noStart++; else if (refused(x.r)) this.limited++; else if (!ok) { this.lost++; this.lostTo[x.to] = (this.lostTo[x.to] ?? 0) + 1; if (/alive|the app/.test(x.to) && this.said.length < 5) this.said.push(path + ": " + x.r.slice(0, 200)); }
    else (a.replacing || a.swapped > x.t0 ? this.swap : this.ok).push(x.ms);
    if (ok && x.ms > 1000) this.slow.push({ at: Math.round((x.t0 - s.t0) / 1000), ms: Math.round(x.ms), path: path.slice(0, 40) }); return ok;
  }
  all = () => [...this.ok, ...this.swap];
}
export const honest = async (s: Sup, a: AppOf, t: Tally, on: () => boolean) => { const ops = Object.entries({ ...OPS, ...more(a.kind) }); await Promise.all(Array.from({ length: 4 }, async (_, w) => { for (let i = w * 3; on(); i++) { for (const path of ops[i % ops.length][1]) if (!(await t.use(s, a, path))) { await sleep(t.lastMs < 5 ? 100 : 0); break; } await sleep(20); } })); };
// what the callers of an app (or of a family of small ones) saw, and what the server counted for the same
export const seen = (t: Tally) => ({ calls: t.calls, lost: t.lost, lostTo: t.lostTo, limited: t.limited, noStart: t.noStart, over1: t.slow.length, over3: t.slow.filter((c) => c.ms > 3000).length, p50: pct(t.ok, 50), p99: pct(t.ok, 99), most: pct(t.ok, 100), swapCalls: t.swap.length, swapP99: pct(t.swap, 99), swapMost: pct(t.swap, 100), said: t.said });
export function told(s: Sup, as: AppOf[], t: Tally) {
  const names = new Set(as.map((a) => a.name)), ends = s.ends.filter((e) => names.has(e.app)), mine = ends.filter((e) => !["stopped", "replaced"].includes(e.by)), sw = s.swaps.filter((w) => names.has(w.app)), st = s.starts.filter((x) => names.has(x.app)), w = st.filter((x) => x.waited > 60 && x.ok).map((x) => x.waited), sum = (x: number[]) => x.reduce((p, q) => p + q, 0);
  return { ...seen(t), lostServer: sum(mine.map((e) => e.flying)), ended: mine.length, by: count(ends.map((e) => e.by)), endMb: most(mine.map((e) => e.mb)), swaps: sw.length, swapEnds: count(sw.map((x) => x.end)), ready: most(sw.map((x) => x.ready)), drained: most(sw.map((x) => x.drained)), both: most(sw.map((x) => x.both)), noRoom: sum(as.map((a) => s.noRoom[a.name] ?? 0)), starts: st.length, waited: w.length, waitedMost: most(w), startRefused: st.filter((x) => !x.ok).length, awayTimes: sum(as.map((a) => a.heard.away.length)), awayMost: most(as.flatMap((a) => a.heard.away)), awaySum: sum(as.map(s.away)), copies: Math.max(0, ...as.map((a) => a.heard.most)), cuts: sw.filter((x) => x.cut).length };
}
export const most = (a: number[]) => (a.length ? Math.max(...a) : null);
export const count = (a: string[]) => { const c: Record<string, number> = {}; for (const x of a) c[x] = (c[x] ?? 0) + 1; return c; };
export const whole = (s: Sup) => ({ limit: LIMIT, top: s.top, room: LIMIT - s.top, stops: s.stops, settled: s.settled, lateMax: Math.max(...s.late), late99: pct(s.late, 99), tickMax: Math.max(...s.tickMs), goneMost: most(s.ends.map((e) => e.goneMs)) });
