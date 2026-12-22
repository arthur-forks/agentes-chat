// The supervisor's memory rules as one set (after ../guards/sup.ts, which had them apart):
//   cap      a process past 384 MB of RSS is ended, read every 50 ms
//   ceiling  min(3/4 of the container's limit, the limit less 500 MB) against the container's own count less its file cache
//   stops    idle processes go before a start and whenever a reading finds the count past the ceiling: from the workspace
//            that holds the most, its longest idle first. When the workspace asking for a start is that one and has nothing
//            idle, it gets `rate_limited` and the others lose nothing
//   builds   one starts only when 900 MB can be freed for it under the container's LIMIT: what is held, less what idle
//            processes hold and what running builds hold, and with 900 for each build. At most two; the rest wait in line
//   calls    rule 5, gate.ts
// Changes, each off unless a case names it, none part of the accepted set:
//   last=<MB>    a last line: with nothing idle left and less than this much free under the limit, the process that holds the
//                most is ended, before the kernel chooses. What a process already ended still holds is not counted
//   early=1      V8 starts from a heap of 8 MB with a young part of 2 MB, so that it begins whole collections early (t0-climb.ts)
//   reserve=1    while a build runs it counts as its 900 MB, not as what it holds, for starts and stops, against the limit
//   wait=<ms>    a start that would be refused while a build runs waits this long for the build to end
//   weigh=1      a start is taken to need what the app's last process held (15 MB is the accepted set's guess for every app)
import { start, call, mem, count, LIMIT, now, sleep, type App } from "./lib";
import { Gate, RULE5, type GateRules } from "./gate";
export type Rules = { cap?: number; heap?: number; back?: number; gate?: GateRules | null; last?: number; reserve?: boolean; wait?: number; weigh?: boolean; room?: number; early?: boolean };
export type Proc = { app: App; name: string; kind: string; ws: string; gate: Gate | null; last: number; flying: number; paths: Map<number, string>; mb: number; own: number; peak: number; ended: "" | "cap" | "stopped" | "last"; at: number; during: string[]; born: number };
export const NEW = 15, ROOM = 900, LISTENER = "wait?ms=86400000";
export const EARLY = ["--initial-heap-size=8", "--max-semi-space-size=2"];
export const refused = (r: string) => r.startsWith("429 ");
export class Sup {
  procs: Proc[] = []; stopped: Proc[] = []; capped: Proc[] = []; lasted: Proc[] = []; late: number[] = []; tickMs: number[] = []; top = 0; topRss = 0;
  building = 0; buildPids = new Set<number>(); private queue: (() => void)[] = []; private starting = 0; private startingMb = 0; private weight = new Map<string, number>(); private waking = new Map<string, Promise<Proc | "rate_limited">>();
  private on = true; private loop: Promise<void>; private n = 0; ceiling: number;
  constructor(public o: Rules = {}) { this.ceiling = Math.min(LIMIT * 0.75, LIMIT - (o.back ?? 500)); this.loop = this.run(); }
  live = () => this.procs.filter((p) => !p.ended && !p.app.dead());
  idle = () => this.live().filter((p) => !p.flying);
  // what processes that were ended a moment ago still hold: the kernel takes some ms to give it back
  private leaving = () => this.procs.reduce((x, p) => x + (p.ended && !p.app.dead() ? mem(p.app.pid)[1] : 0), 0);
  buildsHold = () => [...this.buildPids].reduce((s, pid) => s + mem(pid)[1], 0);
  // what is held against `line`: as accepted, or with each build at its reserve
  private over(more = 0) { const held = count.held(); this.top = Math.max(this.top, held); return this.o.reserve && this.building ? held - this.buildsHold() + this.building * (this.o.room ?? ROOM) + more - LIMIT : held + more - this.ceiling; }
  private async run() {
    let due = now();
    while (this.on) {
      await sleep(Math.max(0, due - now())); this.late.push(now() - due); const t = now();
      for (const p of this.live()) { [p.mb, p.own] = mem(p.app.pid); p.peak = Math.max(p.peak, p.mb); p.during = [...p.paths.values()]; if (p.mb > (this.o.cap ?? 384)) { this.capped.push(p); this.end(p, "cap"); } }
      let over = this.over(); while (over > 0) { const f = this.stopOne(); if (!f) break; over -= f; }
      if (this.o.last && over > 0 && LIMIT - count.held() + this.leaving() < this.o.last) { const p = this.live().sort((a, b) => b.own - a.own)[0]; if (p) { this.lasted.push(p); this.end(p, "last"); } }
      this.builds(); this.tickMs.push(now() - t); due = Math.max(due + 50, now());
    }
  }
  private end(p: Proc, why: "cap" | "stopped" | "last") { p.ended = why; p.at = p.mb; this.weight.set(p.kind, Math.min(200, p.own)); p.app.p.kill("SIGKILL"); }
  // stops one idle process and says what it held of its own; 0 when none may be stopped
  private stopOne(asker?: string): number {
    const live = this.live(), idle = this.idle(); if (!idle.length) return 0; let from = idle;
    const own = new Map<string, number>(); for (const p of live) own.set(p.ws, (own.get(p.ws) ?? 0) + p.own);
    for (const [ws] of [...own].sort((a, b) => b[1] - a[1])) { from = idle.filter((p) => p.ws === ws); if (from.length) break; if (ws === asker) return 0; }
    const p = from.reduce((a, b) => (b.last < a.last ? b : a)); this.stopped.push(p); this.end(p, "stopped"); return Math.max(NEW - 2, p.own);
  }
  // the builds' line, first come first served
  private builds() {
    if (!this.queue.length || this.building >= 2) return; const room = this.o.room ?? ROOM, need = room * (this.building + 1), mine = count.held() - this.buildsHold(), idle = this.idle().reduce((s, p) => s + p.own, 0);
    if (mine - idle + need > LIMIT) return;
    let over = mine + need - LIMIT; if (over > 0) { while (over > 0) { const f = this.stopOne(); if (!f) break; over -= f; } return; } // the next reading sees whether it is free
    this.building++; this.queue.shift()!();
  }
  // waits in line for a turn, runs, and gives the turn back; gives up after `patience`
  async build<T>(work: () => Promise<T>, patience = 1e9): Promise<{ waited: number; r: T | null }> {
    const t = now(); let mine!: () => void; const turn = new Promise<boolean>((ok) => { mine = () => ok(true); this.queue.push(mine); }), got = await Promise.race([turn, sleep(patience).then(() => false)]);
    if (!got) { const i = this.queue.indexOf(mine); if (i >= 0) { this.queue.splice(i, 1); return { waited: now() - t, r: null }; } }
    const waited = now() - t; try { return { waited, r: await work() }; } finally { this.building--; }
  }
  waiting = () => this.queue.length;
  async start(name: string, ws: string, kind = "bare"): Promise<Proc | "rate_limited"> {
    const until = now() + (this.o.wait ?? 0), need = this.o.weigh ? this.weight.get(kind) ?? NEW : NEW;
    for (;;) {
      let over = this.over(this.startingMb + need), ok = true; while (over > 0) { const f = this.stopOne(ws); if (!f) { ok = false; break; } over -= f; }
      if (ok) break; if (!this.building || now() > until) return "rate_limited"; await sleep(50);
    }
    this.starting++; this.startingMb += need;
    try { const gate = this.o.gate === null ? null : new Gate(this.o.gate ?? RULE5), app = await start(`${name}-${++this.n}`, { app: kind, heap: this.o.heap, gate: gate ?? undefined, flags: this.o.early ? EARLY : undefined }), [mb, own] = mem(app.pid); const p: Proc = { app, name, kind, ws, gate, last: now(), flying: 0, paths: new Map(), mb, own, peak: mb, ended: "", at: 0, during: [], born: now() }; this.procs.push(p); return p; } finally { this.starting--; this.startingMb -= need; }
  }
  // the app's process, started if it has none; several who ask at once share one start
  wake(name: string, ws: string, kind: string): Promise<Proc | "rate_limited"> {
    const p = this.live().find((x) => x.name === name); if (p) { p.last = now(); return Promise.resolve(p); }
    let w = this.waking.get(name); if (!w) this.waking.set(name, (w = this.start(name, ws, kind).finally(() => this.waking.delete(name)))); return w;
  }
  async call(p: Proc, path: string, o: { t?: number; body?: Uint8Array; listener?: boolean } = {}): Promise<string> {
    const id = p.gate ? p.gate.enter(o.body?.byteLength ?? 0, o.listener) : "none"; if (id === null) return "429 limit_reached before the call ran";
    const k = ++this.n; p.flying++; p.last = now(); p.paths.set(k, path); try { const r = await call(p.app, path, { t: o.t, body: o.body, id }); return /limit_reached/.test(r) ? "429 limit_reached at a statement" : r; } finally { p.gate?.leave(id); p.flying--; p.paths.delete(k); p.last = now(); }
  }
  // who ended a process, in one word
  why = (p: Proc) => (!p.app.dead() ? "alive" : p.ended === "cap" ? "watch" : p.ended ? p.ended : /heap out of memory|heap limit/i.test(p.app.err()) ? "V8" : p.app.dead() === "SIGKILL" ? "kernel" : "itself: " + p.app.dead());
  async close() { this.on = false; await this.loop; for (const p of this.procs) if (!p.app.dead()) p.app.p.kill("SIGKILL"); await Promise.all(this.procs.map((p) => p.app.gone)); for (const p of this.procs) p.app.close(); }
  async drop(p: Proc) { if (!p.app.dead()) p.app.p.kill("SIGKILL"); await p.app.gone; p.app.close(); this.procs.splice(this.procs.indexOf(p), 1); }
}
