// The supervisor's two CPU rules, written as small as they go. Throwaway: it stands in for the App sandbox's
// supervisor so that the rules can be timed, and nothing here is product code.
import { call, now, sleep, reader, closeReader, cpuMs, sched, rssMb, type App, type Reader } from "./sbx";

export const PACE = 50;     // ms between two readings of every process
export const PERIOD = 100;  // ms: the busy-neighbours rule plans one of these at a time (two readings)
export const EVEN = 5;      // periods over which an uncapped process's use is averaged

// One reading of one process.
export type Sample = { t: number; cpu: number; ran: number; waited: number; stopped: number };
export type Proc = {
  app: App; r: Reader; workspace: string;
  inFlight: number; finished: number;
  stretch: number;          // since when a call has been in flight with none finished; 0 when none is in flight
  samples: Sample[];
  stopped: boolean; stoppedAt: number; stoppedMs: number;   // the supervisor's own stops
  use: number[]; demand: number; allowance: number;         // ms of CPU per period; allowance Infinity = never stopped
  stops: number; cappedPeriods: number;
  ended?: { at: number; why: string };
  trace?: (Sample & { stretch: number })[];
};

// ---- Holding the thread -------------------------------------------------------------------------------------
// "Across the hold limit, the process used close to a full thread of CPU and finished no call while one was in
// flight." `close` is the share of a thread; `of` says a share of what:
//   wall      the hold limit's wall time, the rule as first written
//   allowed   the wall time minus the time the supervisor itself kept the process stopped
//   runnable  the same, and time spent waiting for a CPU counts as time on one
export type Of = "wall" | "allowed" | "runnable";
export function holds(samples: Sample[], stretch: number, hold: number, close: number, of: Of): boolean {
  const b = samples[samples.length - 1];
  if (!b || !stretch || b.t - stretch < hold) return false;      // a call finished, or none was in flight, within the limit
  let i = samples.length - 1; while (i > 0 && samples[i].t > b.t - hold) i--;
  const a = samples[i]; if (b.t - a.t < hold) return false;      // not read for long enough yet
  const wall = b.t - a.t, free = wall - (b.stopped - a.stopped);
  if (of === "wall") return b.cpu - a.cpu >= close * wall;
  if (of === "allowed") return free > 0 && b.cpu - a.cpu >= close * free;
  return free > 0 && b.ran - a.ran + (b.waited - a.waited) >= close * free;
}

// ---- Busy neighbours ----------------------------------------------------------------------------------------
// "Heaviest first, until the rest fit": the level L at which sum(min(demand, L)) is the budget. Whoever asks for
// less than L keeps all of it; whoever asks for more gets L. Infinity when everything fits.
export function level(demands: number[], budget: number): number {
  const s = [...demands].sort((x, y) => x - y); let left = budget;
  for (let i = 0; i < s.length; i++) { const share = left / (s.length - i); if (s[i] <= share) left -= s[i]; else return share; }
  return Infinity;
}

export type Options = {
  hold?: { limit: number; close: number; of: Of; kill: boolean };
  neighbours?: { nearlyAll: number; cpus: number; byWorkspace?: boolean; together?: boolean; even?: number; margin?: number; waiting?: boolean };
  trace?: boolean;
};

export class Supervisor {
  procs: Proc[] = [];
  lateness: number[] = []; passMs: number[] = []; signalLate: number[] = [];
  periods = 0; periodsOver = 0; firstCap = 0;
  private on = false; private loop?: Promise<void>; private gate?: Promise<void>; private events: { at: number; p: Proc; stop: boolean }[] = [];
  private wake?: () => void;
  constructor(public o: Options = {}) {}

  add(app: App, workspace = "w"): Proc {
    const p: Proc = { app, r: reader(app.pid), workspace, inFlight: 0, finished: 0, stretch: 0, samples: [], stopped: false, stoppedAt: 0, stoppedMs: 0, use: [], demand: 0, allowance: Infinity, stops: 0, cappedPeriods: 0, trace: this.o.trace ? [] : undefined };
    this.procs.push(p); return p;
  }
  remove(p: Proc) { this.procs = this.procs.filter((x) => x !== p); this.resume(p); closeReader(p.r); }

  // A call the supervisor knows of: it counts what is in flight and what finished.
  begin(p: Proc, at = now()) { if (p.inFlight++ === 0) p.stretch = at; }
  end(p: Proc) { p.inFlight--; p.finished++; p.stretch = p.inFlight > 0 ? now() : 0; }
  async call(p: Proc, path: string, t = 120_000) { this.begin(p); try { return await call(p.app, path, t); } finally { this.end(p); } }

  private halt(p: Proc) { if (!p.stopped && !p.ended) { try { p.app.p.kill("SIGSTOP"); } catch {} p.stopped = true; p.stoppedAt = now(); p.stops++; } }
  private resume(p: Proc) { if (p.stopped) { try { p.app.p.kill("SIGCONT"); } catch {} p.stopped = false; p.stoppedMs += now() - p.stoppedAt; } }
  private stoppedSoFar(p: Proc, t: number) { return p.stoppedMs + (p.stopped ? t - p.stoppedAt : 0); }

  // One reading of every process, then the two rules.
  pass(tick: number) {
    const t = now();
    for (const p of this.procs) {
      if (p.ended) continue;
      let s: Sample;
      try { const [ran, waited] = sched(p.r); s = { t, cpu: cpuMs(p.r), ran, waited, stopped: this.stoppedSoFar(p, t) }; rssMb(p.r); } catch { continue; }   // the process is gone
      p.samples.push(s); if (p.samples.length > 400) p.samples.shift();
      p.trace?.push({ ...s, stretch: p.stretch });
      const h = this.o.hold;
      if (h && holds(p.samples, p.stretch, h.limit, h.close, h.of)) {
        p.ended = { at: t, why: `held the thread for ${h.limit} ms` };
        if (h.kill) { try { p.app.p.kill("SIGCONT"); p.app.p.kill("SIGKILL"); } catch {} }
      }
    }
    if (this.o.neighbours && tick % (PERIOD / PACE) === 0) this.plan(t);
    this.passMs.push(now() - t);
  }

  // The plan of one period: what each process asks for, the level, and when each capped process runs.
  private plan(t: number) {
    const n = this.o.neighbours!, budget = n.nearlyAll * n.cpus * PERIOD, back = PERIOD / PACE, margin = n.margin ?? 1;   // margin: how far over the level before a stop
    const live = this.procs.filter((p) => !p.ended && p.samples.length > back);
    for (const p of live) {
      const b = p.samples[p.samples.length - 1], a = p.samples[p.samples.length - 1 - back];
      const wall = b.t - a.t, used = b.ran - a.ran, free = wall - (b.stopped - a.stopped), capped = p.allowance !== Infinity;
      // what it asked for in this period: the CPU it used, or (waiting: true) that and the time it waited for a CPU
      p.use.push(Math.min(PERIOD, ((used + (n.waiting ? b.waited - a.waited : 0)) * PERIOD) / wall)); if (p.use.length > (n.even ?? EVEN)) p.use.shift();
      // A capped process that was on a CPU, or waiting for one, for nine tenths of the time it was let run is taken
      // to want a whole thread; one that left some of that time unused wants what it used. A process that is not
      // capped wants the mean of what it used over the last periods, so that one busy tenth of a second does not
      // get an app stopped.
      p.demand = capped ? (used + (b.waited - a.waited) >= 0.9 * free ? PERIOD : p.use[p.use.length - 1]) : p.use.reduce((x, y) => x + y, 0) / p.use.length;
    }
    this.periods++;
    for (const p of live) p.allowance = Infinity;
    if (n.byWorkspace) {
      // first the workspaces share the budget by the same rule, then the apps of each share their workspace's part
      const names = [...new Set(live.map((p) => p.workspace))];
      const asks = names.map((w) => live.filter((p) => p.workspace === w).reduce((x, p) => x + p.demand, 0));
      const top = level(asks, budget);
      names.forEach((w, i) => { if (asks[i] <= top * margin) return;   // a workspace inside its share: none of its apps is stopped
        const mine = live.filter((p) => p.workspace === w); const l = level(mine.map((p) => p.demand), top); for (const p of mine) if (p.demand > l * margin) p.allowance = l; });
    } else {
      const l = level(live.map((p) => p.demand), budget);
      for (const p of live) if (p.demand > l * margin) p.allowance = l;
    }
    const capped = live.filter((p) => p.allowance !== Infinity);
    if (capped.length) { this.periodsOver++; this.firstCap ||= t; }
    // Each capped process runs for its allowance once a period. The windows follow one another round the period,
    // so that no more run at once than the budget has CPUs for (or all start together, to compare).
    this.events = []; let offset = 0;
    for (const p of live) {
      if (p.allowance === Infinity) { this.resume(p); continue; }
      p.cappedPeriods++;
      const from = n.together ? 0 : offset % PERIOD, to = from + p.allowance; offset += p.allowance;
      const runsNow = to > PERIOD ? true : from === 0;                       // a window that wraps round the period's end is open now
      if (runsNow) this.resume(p); else this.halt(p);
      if (to > PERIOD) { this.events.push({ at: t + (to - PERIOD), p, stop: true }, { at: t + from, p, stop: false }); }
      else { if (from > 0) this.events.push({ at: t + from, p, stop: false }); if (to < PERIOD) this.events.push({ at: t + to, p, stop: true }); }
    }
    this.events.sort((x, y) => x.at - y.at);
    this.wake?.();
  }

  // The stops and resumes inside a period.
  private async signals() {
    while (this.on) {
      const e = this.events[0];
      if (!e) { await new Promise<void>((r) => { this.wake = r; setTimeout(r, PACE); }); continue; }
      const wait = e.at - now();
      if (wait > 0.3) { await new Promise<void>((r) => { this.wake = r; setTimeout(r, wait); }); continue; }   // a new plan wakes it early
      this.events.shift(); this.signalLate.push(-wait);
      if (e.stop) this.halt(e.p); else this.resume(e.p);
    }
  }

  start() {
    this.on = true; const base = now(); let tick = 0;
    this.loop = (async () => { while (this.on) { const due = base + tick * PACE; const d = due - now(); if (d > 0) await sleep(d); if (!this.on) break; this.lateness.push(now() - due); this.pass(tick); tick++; if (now() - (base + tick * PACE) > 5 * PACE) tick = Math.ceil((now() - base) / PACE); } })();
    this.gate = this.signals();
  }
  async stop() { this.on = false; this.wake?.(); await this.loop; await this.gate; for (const p of this.procs) this.resume(p); }
}
