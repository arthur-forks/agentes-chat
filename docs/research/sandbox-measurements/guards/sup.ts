// A stand-in for the supervisor's memory rules (ADR 0402 section 9), as decided and as changed. It lives as long as a script.
//   cap     each process's RSS read every `pace` ms, past 384 MB it is killed
//   ceiling min(3/4 of the container's limit, the limit less `back`), against one of three counts:
//           own (the container's own count), held (the same less file cache), pss (the sum of the processes' PSS)
//   act     start: idle processes are stopped only before another one starts (as decided)
//           grow:  also whenever a reading finds the count past the ceiling (the change)
//   order   most: from the workspace that holds the most memory, the one used longest ago (as decided)
//           lru:  the one used longest ago of all;  asker: as `most`, but a workspace that holds the most and has
//           nothing idle is refused instead of emptying the others
import { start, call, rss, pss, count, LIMIT, now, sleep, sum, type App, type Opts } from "./lib";
export type Rules = { cap?: number; pace?: number; back: number; by: "own" | "held" | "pss"; act: "start" | "grow"; order?: "most" | "lru" | "asker" };
export type Proc = { app: App; ws: string; last: number; flying: number; mb: number; peak: number; ended: "" | "cap" | "stopped"; at: number };
export const NEW = 15; // MB of the container's count a new process is taken to need
export class Guard {
  procs: Proc[] = []; late: number[] = []; tickMs: number[] = []; stopped: Proc[] = []; capped: Proc[] = []; starting = 0; private on = true; private loop: Promise<void>;
  ceiling: number;
  constructor(public o: Rules) { this.ceiling = Math.min(LIMIT * 0.75, LIMIT - o.back); this.loop = this.run(); }
  live = () => this.procs.filter((p) => !p.ended && !p.app.dead());
  size(): number { return this.o.by === "pss" ? sum(this.live().map((p) => pss(p.app.pid) || 0)) : count[this.o.by](); }
  private async run() {
    const pace = this.o.pace ?? 50; let due = now();
    while (this.on) {
      await sleep(Math.max(0, due - now())); this.late.push(now() - due); const t = now();
      for (const p of this.live()) { p.mb = rss(p.app.pid); p.peak = Math.max(p.peak, p.mb); if (p.mb > (this.o.cap ?? 384)) { p.ended = "cap"; p.at = p.mb; p.app.p.kill("SIGKILL"); this.capped.push(p); } }
      if (this.o.act === "grow") { let over = this.size() - this.ceiling; while (over > 0) { const f = this.stopOne(); if (!f) break; over -= f; } }
      this.tickMs.push(now() - t); due = Math.max(due + pace, now());
    }
  }
  // stops one idle process and says what it held of its own; 0 when none is idle
  stopOne(asker?: string): number {
    const live = this.live(), idle = live.filter((p) => !p.flying); if (!idle.length) return 0;
    let from = idle;
    if (this.o.order !== "lru") {
      const own = new Map<string, number>(); for (const p of live) own.set(p.ws, (own.get(p.ws) ?? 0) + Math.max(1, p.mb - 55)); // RSS less the shared part
      for (const [ws] of [...own].sort((a, b) => b[1] - a[1])) { from = idle.filter((p) => p.ws === ws); if (from.length) break; if (this.o.order === "asker" && ws === asker) return 0; }
    }
    const p = from.reduce((a, b) => (b.last < a.last ? b : a)); const own = this.o.by === "pss" ? pss(p.app.pid) || NEW : Math.max(NEW - 2, p.mb - 55);
    p.ended = "stopped"; p.app.p.kill("SIGKILL"); this.stopped.push(p); return own;
  }
  async start(name: string, ws: string, o: Opts = {}): Promise<Proc | "rate_limited"> {
    let over = this.size() + (this.starting + 1) * NEW - this.ceiling;
    while (over > 0) { const f = this.stopOne(ws); if (!f) return "rate_limited"; over -= f; }
    this.starting++; try { const app = await start(name, o); const p: Proc = { app, ws, last: now(), flying: 0, mb: rss(app.pid), peak: 0, ended: "", at: 0 }; this.procs.push(p); return p; } finally { this.starting--; }
  }
  async call(p: Proc, path: string, o: Parameters<typeof call>[2] = {}) { p.flying++; p.last = now(); try { return await call(p.app, path, o); } finally { p.flying--; p.last = now(); } }
  async end() { this.on = false; await this.loop; for (const p of this.procs) { if (!p.app.dead()) p.app.p.kill("SIGKILL"); } await Promise.all(this.procs.map((p) => p.app.gone)); for (const p of this.procs) p.app.close(); }
}
