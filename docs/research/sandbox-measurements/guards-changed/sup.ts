// The supervisor with the changed set of rules on (after ../guards-together/sup.ts). Memory in MB, times in ms.
//   cap       a process past 384 MB of RSS is ended, read every 50 ms
//   replace   past 300 MB a fresh process of the app takes its new calls; the old one finishes the ones it has and is ended.
//             Its Listener is told to stop, is cut off after 10 s, and starts again on the new one: never two at a time.
//             At most once a minute an app, and only when there is room for a start; else the next reading asks again
//   ceiling   min(3/4 of the limit, the limit less 500) against the container's count less its file cache. Idle processes go
//             before a start and when a reading is past it: from the workspace that holds the most, its longest idle first.
//             A workspace that holds the most and has nothing idle gets no room. While builds run each counts as its 900 MB
//             against the limit. A start with no room waits up to 15 s, then it is refused
//   last      with less than 250 free and nothing idle the process that holds the most is ended. Nothing more is ended until
//             every process that was ended is gone, and its memory with it
//   builds    as before: 900 MB each against the limit, two at most, the rest in line until their patience ends
//   calls     rule 5, ../guards-together/gate.ts, one gate an app: both its processes stand behind it. 25 MiB
// Named changes: set=cap512 (512, 400, 600, 330). lastfix=1: while builds run the last line only acts when the apps hold more
// than the builds' reserve leaves them. lastwait=1: it also waits for the memory of a build's process that has just ended.
// floor=1: a build's stage may hold the 900 MB of its reserve even when less was free as it started (stages.ts). settle=1: a
// process that passes the replacement's mark within 10 s of its start is not replaced for an hour: that is what the app keeps, and
// a fresh process would keep it too (tried and dropped: such an app is then ended by the watch). buildswap=1: a build that has
// waited 2 s has the app in use that holds the most replaced, once a minute each: a fresh process holds less. Off: replace=0.
import { start, call, mem, count, LIMIT, now, sleep, type App } from "./lib";
import { Gate, RULE5 } from "./gate";
export const NEW = 15, ROOM = 900, SETS = { changed: { cap: 384, at: 300, back: 500, last: 250 }, cap512: { cap: 512, at: 400, back: 600, last: 330 } };
export type Rules = { set: string; cap: number; at: number; back: number; last: number; wait: number; lastfix: boolean; lastwait: boolean; floor: boolean; settle: boolean; buildswap: boolean };
export const rules = (a: Record<string, string>): Rules => { const set = (a.set ?? "changed") as keyof typeof SETS, r = { set, ...SETS[set], wait: +(a.wait ?? 15_000), lastfix: a.lastfix === "1", lastwait: a.lastwait === "1", floor: a.floor === "1", settle: a.settle === "1", buildswap: a.buildswap === "1" }; for (const k of ["cap", "at", "back", "last"] as const) if (a[k]) r[k] = +a[k]; if (a.replace === "0") r.at = 1e9; return r; };
export type Proc = { app: App; a: AppOf; last: number; flying: Map<number, { path: string; listener: boolean }>; mb: number; own: number; peak: number; ended: "" | "cap" | "stopped" | "last" | "replaced"; at: number; during: string[]; born: number; old: boolean; gone: boolean; passed: number; failed: number };
// one app: its gate, its process of now, and what the server knows of its Listener
export type AppOf = { name: string; ws: string; kind: string; gate: Gate; cur: Proc | null; waking: Promise<Proc | "rate_limited"> | null; replacedAt: number; swapped: number; replacing: boolean; listening: Proc | null; cut: AbortController | null; heard: { open: number; most: number; closedAt: number; away: number[] } };
export type End = { at: number; app: string; by: string; mb: number; own: number; aged: number; building: number; flying: number; during: string[]; free: number; old: boolean; goneMs: number };
export type Swap = { app: string; at: number; from: number; ready: number; drained: number; both: number; newMb: number; held: number; flying: number; told: number; cut: boolean; end: string; t0: number; t1: number };
export const refused = (r: string) => r.startsWith("429 ");
export class Sup {
  apps = new Map<string, AppOf>(); procs: Proc[] = []; ends: End[] = []; swaps: Swap[] = []; starts: { app: string; at: number; waited: number; ok: boolean; up: number }[] = []; late: number[] = []; tickMs: number[] = []; top = 0;
  noRoom: Record<string, number> = {}; stops = 0; settled = 0; stageEnded = -1e9; building = 0; buildPids = new Set<number>(); private queue: (() => void)[] = []; private asked = 0; blocked: { least: number; server: number; by: string } | null = null; private startingMb = 0; private on = true; private loop: Promise<void>; private n = 0; ceiling: number; t0 = now();
  constructor(public o: Rules) { this.ceiling = Math.min(LIMIT * 0.75, LIMIT - o.back); this.loop = this.run(); }
  of(name: string, ws: string, kind = "bare"): AppOf { let a = this.apps.get(name); if (!a) this.apps.set(name, (a = { name, ws, kind, gate: new Gate({ ...RULE5, bytes: 25 * 2 ** 20 }), cur: null, waking: null, replacedAt: -1e9, swapped: 0, replacing: false, listening: null, cut: null, heard: { open: 0, most: 0, closedAt: 0, away: [] } })); return a; }
  live = () => this.procs.filter((p) => !p.ended && !p.app.dead());
  idle = () => this.live().filter((p) => !p.flying.size && !p.old);
  buildsHold = () => [...this.buildPids].reduce((s, pid) => s + mem(pid)[1], 0);
  private over(more = 0) { const held = count.held(); this.top = Math.max(this.top, held); return this.building ? held - this.buildsHold() + this.building * ROOM + more - LIMIT : held + more - this.ceiling; }
  private async run() {
    let due = now();
    while (this.on) {
      await sleep(Math.max(0, due - now())); this.late.push(now() - due); const t = now();
      for (const p of this.live()) { [p.mb, p.own] = mem(p.app.pid); p.peak = Math.max(p.peak, p.mb); if (p.mb > this.o.at) p.passed ||= t; p.during = [...p.flying.values()].filter((c) => !c.listener).map((c) => c.path); if (p.mb > this.o.cap) this.end(p, "cap"); }
      const over = this.over(); if (over > 0) for (const p of this.victims(over).go) this.end(p, "stopped");
      const free = LIMIT - count.held(), leaving = this.procs.some((p) => p.ended && !p.gone) || (this.o.lastwait && (now() - this.stageEnded < 100 || [...this.buildPids].some((pid) => !mem(pid)[0])));
      if (free < this.o.last && !leaving && !this.idle().length && !(this.o.lastfix && this.building && over <= 0)) { const p = this.live().sort((a, b) => b.own - a.own)[0]; if (p) this.end(p, "last"); }
      for (const p of this.live()) if (p.mb > this.o.at && p.a.cur === p && !p.a.replacing && now() - p.a.replacedAt > 60_000) { if (this.o.settle && p.passed - p.born < 10_000) { p.a.replacedAt = now() + 3540_000; this.settled++; } else if (this.room(p.a.ws)) void this.replace(p); else this.noRoom[p.a.name] = (this.noRoom[p.a.name] ?? 0) + 1; }
      this.builds(); this.tickMs.push(now() - t); due = Math.max(due + 50, now());
    }
  }
  private end(p: Proc, why: "cap" | "stopped" | "last" | "replaced") { if (p.ended || p.app.dead()) return; p.ended = why; p.at = p.mb; if (why === "stopped") this.stops++; p.app.p.kill("SIGKILL"); void this.note(p, now(), LIMIT - count.held()); }
  // writes down a process's end, whoever ended it, once it is gone
  private async note(p: Proc, t: number, free: number) {
    const inFlight = [...p.flying.values()].filter((c) => !c.listener), aged = (now() - p.born) / 1000; await p.app.gone; const goneMs = now() - t; p.gone = true; await sleep(30);
    this.ends.push({ at: (t - this.t0) / 1000, app: p.a.name, by: this.why(p), mb: p.at || p.mb, own: p.own, aged, building: this.building, flying: inFlight.length + (p.ended ? 0 : p.failed), during: inFlight.map((c) => c.path.slice(0, 40)), free, old: p.old, goneMs });
    p.app.close(); const i = this.procs.indexOf(p); if (i >= 0) this.procs.splice(i, 1);
  }
  // which idle processes would have to go for `over` MB, and whether that is enough
  private victims(over: number, asker?: string): { go: Proc[]; enough: boolean } {
    const live = this.live(), idle = new Set(this.idle()), own = new Map<string, number>(), go: Proc[] = []; for (const p of live) own.set(p.a.ws, (own.get(p.a.ws) ?? 0) + p.own);
    while (over > 0) {
      let from: Proc[] = []; for (const [ws] of [...own].sort((a, b) => b[1] - a[1])) { from = [...idle].filter((p) => p.a.ws === ws); if (from.length || ws === asker) break; }
      if (!from.length) return { go, enough: false };
      const p = from.reduce((a, b) => (b.last < a.last ? b : a)); go.push(p); idle.delete(p); own.set(p.a.ws, own.get(p.a.ws)! - p.own); over -= Math.max(NEW - 2, p.own);
    }
    return { go, enough: true };
  }
  // makes room for one start, or says there is none and stops nothing
  private room(ws: string): boolean { const over = this.over(this.startingMb + NEW); if (over <= 0) return true; const v = this.victims(over, ws); if (!v.enough) return false; for (const p of v.go) this.end(p, "stopped"); return true; }
  private builds() {
    if (!this.queue.length || this.building >= 2) return; const need = ROOM * (this.building + 1), mine = count.held() - this.buildsHold(), idle = this.idle().reduce((s, p) => s + p.own, 0);
    this.asked ||= now(); // what keeps a build waiting: the least that was ever held by all that is not idle, and by whom
    if (mine - idle + need > LIMIT) {
      const busy = this.live().filter((p) => p.flying.size || p.old).sort((a, b) => b.own - a.own); if (!this.blocked || mine - idle < this.blocked.least) this.blocked = { least: mine - idle, server: mem(process.pid)[1], by: busy.map((p) => `${p.a.name} ${Math.round(p.own)}`).join(", ") };
      if (this.o.buildswap && now() - this.asked > 2000) { const p = busy.find((x) => x.a.cur === x && !x.a.replacing && now() - x.a.replacedAt > 60_000 && now() - x.born > 60_000); if (p && this.room(p.a.ws)) void this.replace(p); }
      return;
    }
    const over = mine + need - LIMIT; if (over > 0) { for (const p of this.victims(over).go) this.end(p, "stopped"); return; } // the next reading sees whether it is free
    this.asked = 0; this.building++; this.queue.shift()!();
  }
  waiting = () => this.queue.length;
  async build<T>(work: () => Promise<T>, patience: number): Promise<{ waited: number; r: T | null }> {
    const t = now(); let mine!: () => void; const turn = new Promise<boolean>((ok) => { mine = () => ok(true); this.queue.push(mine); }), got = await Promise.race([turn, sleep(patience).then(() => false)]);
    if (!got) { const i = this.queue.indexOf(mine); if (i >= 0) { this.queue.splice(i, 1); this.asked = 0; return { waited: now() - t, r: null }; } }
    const waited = now() - t; try { return { waited, r: await work() }; } finally { this.building--; }
  }
  private async launch(a: AppOf, born?: (pid: number) => void): Promise<Proc> {
    this.startingMb += NEW; const h = a.heard;
    try {
      const app = await start(`${a.name}-${++this.n}`, { app: a.kind, gate: a.gate, born, listener: (open) => { if (open) { h.open++; h.most = Math.max(h.most, h.open); if (h.open === 1 && h.closedAt) { h.away.push(now() - h.closedAt); h.closedAt = 0; } } else if (!--h.open) h.closedAt = now(); } });
      const [mb, own] = mem(app.pid), p: Proc = { app, a, last: now(), flying: new Map(), mb, own, peak: mb, ended: "", at: 0, during: [], born: now(), old: false, gone: false, passed: 0, failed: 0 }; this.procs.push(p);
      void app.gone.then(() => { if (!p.ended) void this.note(p, now(), LIMIT - count.held()); }); return p;
    } finally { this.startingMb -= NEW; }
  }
  private async first(a: AppOf): Promise<Proc | "rate_limited"> {
    const t = now(); while (!this.room(a.ws)) { if (now() - t > this.o.wait) { this.starts.push({ app: a.name, at: (t - this.t0) / 1000, waited: now() - t, ok: false, up: 0 }); return "rate_limited"; } await sleep(50); }
    const waited = now() - t, p = await this.launch(a); this.starts.push({ app: a.name, at: (t - this.t0) / 1000, waited, ok: true, up: p.app.up }); a.cur = p; return p;
  }
  // the app's process of now, started if it has none; several who ask at once share one start
  wake(a: AppOf): Promise<Proc | "rate_limited"> { const p = a.cur; if (p && !p.ended && !p.app.dead()) { p.last = now(); return Promise.resolve(p); } return (a.waking ??= this.first(a).finally(() => (a.waking = null))); }
  private async replace(p: Proc) {
    const a = p.a, t0 = now(); a.replacing = true; a.replacedAt = t0; const s: Swap = { app: a.name, at: (t0 - this.t0) / 1000, from: p.mb, ready: 0, drained: 0, both: 0, newMb: 0, held: 0, flying: 0, told: 0, cut: false, end: "", t0, t1: 0 };
    let fresh: Proc | null = null, pid = 0; const see = setInterval(() => { const x = (p.app.dead() ? 0 : mem(p.app.pid)[0]) + (pid && !fresh?.app.dead() ? mem(pid)[0] : 0); if (x > s.both) { s.both = x; s.held = count.held(); } }, 20);
    try {
      const going = this.launch(a, (x) => (pid = x)).then((q) => { a.cur = q; return q; }); if (!a.waking) { const w = going.finally(() => (a.waking = null)); w.catch(() => {}); a.waking = w; } // should the old one end before the new one is there, its callers wait for this one
      fresh = await going; s.ready = now() - t0; p.old = true; s.flying = p.flying.size;
      if (a.listening === p) { const t = now(); void call(p.app, "unlisten", { t: 10_000 }); while (a.listening === p && now() - t < 10_000) await sleep(5); if (a.listening === p) { s.cut = true; a.cut?.abort(); } s.told = now() - t; }
      while (p.flying.size && !p.ended && !p.app.dead()) await sleep(5);
      s.drained = now() - t0; s.newMb = fresh.app.dead() ? 0 : mem(fresh.app.pid)[0]; this.end(p, "replaced"); await p.app.gone; await sleep(40); s.end = this.why(p);
    } catch (e) { s.end = "the new one did not start: " + String(e).slice(0, 120); } finally { clearInterval(see); a.swapped = s.t1 = now(); this.swaps.push(s); a.replacing = false; }
  }
  // one call of an app, which is started for it when it has no process. `ms` is what the caller waited, a start with it
  async use(a: AppOf, path: string, o: { t?: number; body?: Uint8Array | Blob; listener?: boolean } = {}): Promise<{ r: string; ms: number; to: string; t0: number }> {
    const t0 = now(); for (;;) { const p = await this.wake(a); if (p === "rate_limited") return { r: p, ms: now() - t0, to: "", t0 }; if (p.ended || p.app.dead() || a.cur !== p) continue; const r = await this.call(p, path, o); return { r, ms: now() - t0, to: r.startsWith("200") || refused(r) ? "" : await this.blame(p, r), t0 }; }
  }
  private async call(p: Proc, path: string, o: { t?: number; body?: Uint8Array | Blob; listener?: boolean }): Promise<string> {
    const id = p.a.gate.enter(o.body instanceof Blob ? o.body.size : o.body?.byteLength ?? 0, o.listener); if (id === null) return "429 limit_reached before the call ran"; const k = ++this.n, cut = o.listener ? (p.a.cut = new AbortController()) : null; if (o.listener) p.a.listening = p;
    p.flying.set(k, { path, listener: !!o.listener }); p.last = now(); try { const r = await call(p.app, path, { t: o.t, body: o.body, id, cut: cut?.signal }); if (r.startsWith("FAILED") && !/Abort|Timeout/.test(r)) p.failed++; return /limit_reached/.test(r) ? "429 limit_reached at a statement" : r; } finally { p.a.gate.leave(id); p.flying.delete(k); p.last = now(); if (o.listener) p.a.listening = null; }
  }
  private async blame(p: Proc, r: string) { if (!/^FAILED/.test(r)) return "the app: " + r.slice(0, 80); await Promise.race([p.app.gone, sleep(500)]); await sleep(30); return this.why(p) === "alive" ? "alive: " + r.slice(0, 80) : this.why(p); }
  // keeps an app's one Listener: starts it, and again when it ended, never before the last one has
  async listen(a: AppOf, q: string, on: () => boolean): Promise<void> { while (on() && this.on) { const had = a.cur, { r } = await this.use(a, "listen?" + q, { t: 9e7, listener: true }); if (!on()) return; if (r === "rate_limited") await sleep(500); else if (!r.startsWith("200") && a.cur === had) await sleep(100); } }
  away = (a: AppOf) => a.heard.away.reduce((s, x) => s + x, 0) + (a.heard.closedAt ? now() - a.heard.closedAt : 0);
  why = (p: Proc) => (!p.app.dead() ? "alive" : p.ended === "cap" ? "watch" : p.ended ? p.ended : /heap out of memory|heap limit/i.test(p.app.err()) ? "V8" : p.app.dead() === "SIGKILL" ? "kernel" : "itself: " + p.app.dead());
  async close() { this.on = false; await this.loop; const all = [...this.procs]; for (const p of all) if (!p.app.dead()) p.app.p.kill("SIGKILL"); await Promise.all(all.map((p) => p.app.gone)); }
  // takes an app away at the end of a case
  async drop(a: AppOf) { while (a.replacing || a.waking) await sleep(20); for (const p of this.procs.filter((x) => x.a === a)) { if (!p.app.dead()) { p.ended ||= "stopped"; p.app.p.kill("SIGKILL"); } await p.app.gone; } this.apps.delete(a.name); await sleep(60); this.procs = this.procs.filter((p) => p.a !== a); }
}
