// The supervisor's two CPU rules as amended (ADR 0402 section 10), and the changed rules tried beside them.
// Throwaway: it stands in for the App sandbox's supervisor so that the rules can be timed. After ../cpu-rules/sup.ts.
import { call, now, sleep, openSched, closeSched, sched, sum, type App } from "./sbx";

export const PACE = 50;     // ms between two readings of every process
export const PERIOD = 100;  // ms: the sharing rule plans one of these at a time (two readings)
export const LIMIT = 5000, CLOSE = 0.9;

export type Reading = { t: number; ran: number; waited: number; stopped: number };
export type Proc = {
  app: App; fd: number; workspace: string;
  done: number;              // when a call last finished; the moment the process was added until one has
  r: Reading[]; iWall: number; iFree: number;
  heldWall: number; heldFree: number;   // when the rule was first true, in each of its two readings
  answered: number; heldPing: number;   // when a small call of the supervisor's own was last answered, and the changed rule that counts it
  worst: number;             // the largest share it showed over a whole window in which no call finished
  stopped: boolean; stoppedAt: number; stoppedMs: number;
  used: number[]; full: boolean[]; debt: number; allowance: number;
  stops: number; capped: number;
  ended: number;
};

// ---- A limit on unbroken computing --------------------------------------------------------------------------
// "Its main thread was on a CPU or waiting for one for 0.9 of the last 5 s and it finished no call in that time. The
// time is wall time less the supervisor's own stops." The sentence can be read two ways, and both are kept:
//   wall   the last 5 s are 5 s by the clock, and the share is of what the stops left of them (../cpu-rules)
//   free   the last 5 s are 5 s in which the supervisor let the process run, however long that took by the clock
const free = (x: Reading) => x.t - x.stopped;
function unbroken(p: Proc) {
  const b = p.r[p.r.length - 1];
  while (p.iWall + 1 < p.r.length && p.r[p.iWall + 1].t <= b.t - LIMIT) p.iWall++;
  while (p.iFree + 1 < p.r.length && free(p.r[p.iFree + 1]) <= free(b) - LIMIT) p.iFree++;
  const share = (a: Reading) => { const f = free(b) - free(a); return f > 0 ? (b.ran - a.ran + b.waited - a.waited) / f : 0; };
  const a = p.r[p.iWall], c = p.r[p.iFree];
  if (b.t - a.t >= LIMIT && p.done <= a.t) { const s = share(a); p.worst = Math.max(p.worst, s); if (s >= CLOSE) p.heldWall ||= b.t; }
  if (free(b) - free(c) >= LIMIT && p.done <= c.t && share(c) >= CLOSE) { p.heldFree ||= b.t; if (p.answered <= c.t) p.heldPing ||= b.t; }
}

// ---- Busy neighbours ----------------------------------------------------------------------------------------
// The fair share: the level L at which sum(min(ask, L)) is the budget. Infinity when everything fits.
export function level(asks: number[], budget: number, weights?: number[]): number {
  const s = asks.map((a, i) => ({ a, w: weights?.[i] ?? 1 })).sort((x, y) => x.a / x.w - y.a / y.w); let left = budget, w = sum(s.map((x) => x.w));
  for (const x of s) { if (x.a / x.w <= left / w) { left -= x.a; w -= x.w; } else return left / w; }
  return Infinity;
}
// Who is stopped once there is a level:
//   decided   who asks for more than L, read as the mean of the CPU used over the last 5 periods
//   margin    who asks for more than 1.5 L; when that is nobody and the CPUs are over the line, who asks for more than L
//   waiting   to start, who was on a CPU or waiting for one nine tenths of the last 3 periods; after that, who used more than 1.5 L
//   second    the same start; after that, who has used one second's worth of its share more than its share
export type How = "decided" | "margin" | "waiting" | "second";
export type Sharing = { line: number; cpus: number; how: How; byWorkspace?: boolean; weights?: Record<string, number>; least?: number };   // least: a changed rule, no window shorter than this many ms
const MARGIN = 1.5, SECOND = 10;
const mean = (a: number[]) => sum(a) / a.length;

export class Supervisor {
  procs: Proc[] = [];
  late: number[] = []; signalLate: number[] = []; levels: number[] = [];
  periods = 0; firstCap = 0; signals = 0;
  private on = false; private loop?: Promise<void>; private gate?: Promise<void>; private events: { at: number; p: Proc; stop: boolean }[] = []; private wake?: () => void;
  private wsDebt = new Map<string, number>(); private wsCapped = new Set<string>();
  // kill: which reading of the first rule ends a process, or none
  constructor(public o: { kill?: "wall" | "free"; sharing?: Sharing; onKill?: (p: Proc) => void } = {}) {}

  add(app: App, workspace = "w"): Proc {
    const p: Proc = { app, fd: openSched(app.pid), workspace, done: now(), r: [], iWall: 0, iFree: 0, heldWall: 0, heldFree: 0, answered: now(), heldPing: 0, worst: 0, stopped: false, stoppedAt: 0, stoppedMs: 0, used: [], full: [], debt: 0, allowance: Infinity, stops: 0, capped: 0, ended: 0 };
    this.procs.push(p); return p;
  }
  remove(p: Proc) { this.procs = this.procs.filter((x) => x !== p); this.resume(p); closeSched(p.fd); }
  // a call the supervisor lets in: all the first rule needs to know is when one finished
  async call(p: Proc, path: string, t = 120_000) { const r = await call(p.app, path, t); if (!r.startsWith("CLIENT")) p.done = now(); return r; }

  private halt(p: Proc) { if (!p.stopped && !p.ended) { try { p.app.p.kill("SIGSTOP"); } catch {} p.stopped = true; p.stoppedAt = now(); p.stops++; this.signals++; } }
  private resume(p: Proc) { if (p.stopped) { try { p.app.p.kill("SIGCONT"); } catch {} p.stopped = false; p.stoppedMs += now() - p.stoppedAt; } }

  pass(tick: number) {
    for (const p of this.procs) {
      if (p.ended) continue;
      const t = now(); let x: [number, number]; try { x = sched(p.fd); } catch { continue; }
      p.r.push({ t, ran: x[0], waited: x[1], stopped: p.stoppedMs + (p.stopped ? t - p.stoppedAt : 0) });
      unbroken(p);
      const k = this.o.kill; if (k && (k === "wall" ? p.heldWall : p.heldFree)) { p.ended = now(); try { p.app.p.kill("SIGKILL"); } catch {} this.o.onKill?.(p); }
    }
    if (this.o.sharing && tick % (PERIOD / PACE) === 0) this.plan(now());
  }

  private plan(t: number) {
    const n = this.o.sharing!, budget = n.line * n.cpus * PERIOD, back = PERIOD / PACE, how = n.how;
    const live = this.procs.filter((p) => !p.ended && p.r.length > back), acting = live.some((p) => p.allowance !== Infinity);
    const quick = how === "waiting" || how === "second";
    const ask = new Map<Proc, number>(), looks = new Map<Proc, boolean>();
    for (const p of live) {
      const b = p.r[p.r.length - 1], a = p.r[p.r.length - 1 - back], wall = b.t - a.t, used = b.ran - a.ran, let_ = wall - (b.stopped - a.stopped);
      p.used.push(Math.min(PERIOD, (used * PERIOD) / wall)); if (p.used.length > 5) p.used.shift();
      p.full.push(used + b.waited - a.waited >= 0.9 * let_); if (p.full.length > 3) p.full.shift();
      const full = p.full[p.full.length - 1];
      looks.set(p, quick && p.allowance === Infinity && !acting && p.full.length === 3 && p.full.every(Boolean));
      ask.set(p, p.allowance !== Infinity ? (full ? PERIOD : p.used[p.used.length - 1]) : looks.get(p) ? PERIOD : mean(p.used));
    }
    // the quick start needs the line to be crossed by what is used, not by what is waited for
    if (quick && !acting && sum(live.map((p) => mean(p.used.slice(-2)))) < budget) for (const p of live) if (looks.get(p)) { looks.set(p, false); ask.set(p, mean(p.used)); }
    this.periods++;
    const was = new Map(live.map((p) => [p, p.allowance !== Infinity])); for (const p of live) p.allowance = Infinity;

    const among = (ps: Proc[], b: number) => {
      const L = level(ps.map((p) => ask.get(p)!), b);
      if (L === Infinity) { for (const p of ps) p.debt = 0; return L; }
      const over = (p: Proc) => { const a = ask.get(p)!;
        // a stopped app is let go once it has left some of its window unused, for "second" in two periods running
        if (how === "second" && was.get(p) && a <= L && p.full.slice(-2).some(Boolean)) { p.debt = 0; return true; }
        if (how === "decided" || was.get(p) || looks.get(p)) { p.debt = 0; return a > L; }
        if (how !== "second") return a > MARGIN * L;
        p.debt = Math.max(0, p.debt + p.used[p.used.length - 1] - L); return p.debt > SECOND * L; };
      let who = ps.filter(over); if (how === "margin" && !who.length) who = ps.filter((p) => ask.get(p)! > L);
      for (const p of who) { p.debt = 0; p.allowance = L; }
      return L;
    };
    if (n.byWorkspace) {
      const names = [...new Set(live.map((p) => p.workspace))], asks = names.map((w) => sum(live.filter((p) => p.workspace === w).map((p) => ask.get(p)!)));
      const top = level(asks, budget, names.map((w) => n.weights?.[w] ?? 1));
      names.forEach((w, i) => { const share = top * (n.weights?.[w] ?? 1), mine = live.filter((p) => p.workspace === w); let over = asks[i] > share;
        // a workspace's own second of grace, by the same rule as an app's
        if (how === "second" && share !== Infinity && !this.wsCapped.has(w) && !mine.some((p) => looks.get(p))) { const d = Math.max(0, (this.wsDebt.get(w) ?? 0) + asks[i] - share); this.wsDebt.set(w, d); over = d > SECOND * share; }
        if (!over) { this.wsCapped.delete(w); if (share === Infinity) this.wsDebt.delete(w); return; }
        this.wsCapped.add(w); this.wsDebt.delete(w); among(mine, share); });
      this.levels.push(top);
    } else this.levels.push(among(live, budget));
    if (!this.firstCap && live.some((p) => p.allowance !== Infinity)) this.firstCap = t;

    // Each stopped app runs for its allowance once a period, the windows one after another round the period.
    this.events = []; let offset = 0, k = 0;
    for (const p of live) {
      if (p.allowance === Infinity) { this.resume(p); continue; }
      p.capped++;
      // with a shortest window, an app whose share is less gets its share of several periods in one of them
      const turns = n.least ? Math.max(1, Math.ceil(n.least / p.allowance)) : 1, mine = (this.periods + k++) % turns === 0;
      if (!mine) { this.halt(p); continue; }
      const len = Math.min(PERIOD, p.allowance * turns), from = offset % PERIOD, to = from + len; offset += len;
      if (to > PERIOD || from === 0) this.resume(p); else this.halt(p);
      if (to > PERIOD) this.events.push({ at: t + (to - PERIOD), p, stop: true }, { at: t + from, p, stop: false });
      else { if (from > 0) this.events.push({ at: t + from, p, stop: false }); if (to < PERIOD) this.events.push({ at: t + to, p, stop: true }); }
    }
    this.events.sort((x, y) => x.at - y.at); this.wake?.();
  }

  private async gating() {
    while (this.on) {
      const e = this.events[0];
      if (!e) { await new Promise<void>((r) => { this.wake = r; setTimeout(r, PACE); }); continue; }
      const wait = e.at - now();
      if (wait > 0.3) { await new Promise<void>((r) => { this.wake = r; setTimeout(r, wait); }); continue; }
      this.events.shift(); this.signalLate.push(-wait); if (e.stop) this.halt(e.p); else this.resume(e.p);
    }
  }
  start() {
    this.on = true; const base = now(); let tick = 0;
    this.loop = (async () => { while (this.on) { const due = base + tick * PACE; const d = due - now(); if (d > 0) await sleep(d); if (!this.on) break; this.late.push(now() - due); this.pass(tick); tick++; if (now() - (base + tick * PACE) > 5 * PACE) tick = Math.ceil((now() - base) / PACE); } })();
    this.gate = this.gating();
  }
  async stop() { this.on = false; this.wake?.(); await this.loop; await this.gate; for (const p of this.procs) { this.resume(p); closeSched(p.fd); } }
}
