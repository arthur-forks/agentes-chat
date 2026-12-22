// Throwaway measuring code: the apps' pool, with the reset after each call and the retiring that were decided, and the
// one thing the decisions leave open made a setting: who is served next when all connections are taken.
//
//   line    one line for all, in the order calls came. A call whose app already runs its share stays where it is.
//   gate    an app's calls past its share wait at the app's own gate and join the common line when one of its own ends.
//           The simplest reading of "4 statements at once per app" with a pool behind it.
//   turn    a line per app. A free connection goes to the app that holds the fewest, then to the one served longest ago.
//
// `reserve`: the last so many free connections go only to an app that holds none. `waitMs`: a call that waited so long
// is refused.
import { type Db, errOf, open, resetCall } from "../remedies-2/lib";

export type Order = "line" | "gate" | "turn";
export type Rules = { size: number; perApp: number; retire: number; order: Order; reserve?: number; waitMs?: number };
type Slot = { c: Db; calls: number };
type Entry = { app: string; n: number; take: (s: Slot) => void; refuse: (e: Error) => void; timer?: ReturnType<typeof setTimeout> };
export class WaitedTooLong extends Error {}

export class Pool {
  private free: Slot[] = [];
  private queue: Entry[] = [];
  private gates = new Map<string, Entry[]>();
  private held = new Map<string, number>();
  private lined = new Map<string, number>();
  private served = new Map<string, number>();
  private n = 0;
  constructor(readonly rules: Rules, readonly url: string) {}
  async start() {
    this.free = await Promise.all(Array.from({ length: this.rules.size }, async () => ({ c: await open(this.url), calls: 0 })));
    return this;
  }
  holds = (app: string) => this.held.get(app) ?? 0;
  private may(app: string) {
    const holds = this.holds(app);
    return holds < this.rules.perApp && (holds === 0 || this.free.length > (this.rules.reserve ?? 0));
  }
  private serve() {
    while (this.free.length > 0) {
      let at = -1;
      if (this.rules.order === "turn") {
        const seen = new Set<string>();
        for (let i = 0; i < this.queue.length; i++) {
          const a = this.queue[i]!.app;
          if (seen.has(a)) continue; // only an app's oldest call stands for it
          seen.add(a);
          if (!this.may(a)) continue;
          const b = at < 0 ? null : this.queue[at]!.app;
          if (b === null || this.holds(a) < this.holds(b) || (this.holds(a) === this.holds(b) && (this.served.get(a) ?? 0) < (this.served.get(b) ?? 0))) at = i;
        }
      } else at = this.queue.findIndex((e) => this.may(e.app));
      if (at < 0) return;
      const [e] = this.queue.splice(at, 1);
      clearTimeout(e!.timer);
      this.held.set(e!.app, this.holds(e!.app) + 1);
      this.served.set(e!.app, ++this.n);
      e!.take(this.free.pop()!);
    }
  }
  private join(e: Entry) {
    if (this.rules.order === "gate" && (this.lined.get(e.app) ?? 0) >= this.rules.perApp) {
      const g = this.gates.get(e.app) ?? [];
      g.push(e);
      this.gates.set(e.app, g);
      return;
    }
    this.lined.set(e.app, (this.lined.get(e.app) ?? 0) + 1);
    this.queue.push(e);
    this.serve();
  }
  /** One of the app's calls left the common line or ended: the next at its gate joins. */
  private leave(app: string) {
    this.lined.set(app, (this.lined.get(app) ?? 1) - 1);
    const next = this.gates.get(app)?.shift();
    if (next) this.join(next);
  }
  /** One call on a connection. `onStart` hears how long it waited for one. */
  async use<T>(app: string, work: (c: Db) => Promise<T>, onStart?: (waitedMs: number) => void): Promise<T> {
    const t = performance.now();
    let slot = await new Promise<Slot>((take, refuse) => {
      const e: Entry = { app, n: 0, take, refuse };
      if (this.rules.waitMs)
        e.timer = setTimeout(() => {
          const i = this.queue.indexOf(e);
          if (i >= 0) {
            this.queue.splice(i, 1);
            this.leave(app);
          } else {
            const g = this.gates.get(app)!;
            g.splice(g.indexOf(e), 1);
          }
          refuse(new WaitedTooLong("waited too long for a connection"));
        }, this.rules.waitMs);
      this.join(e);
    });
    onStart?.(performance.now() - t);
    let ended = false;
    try {
      return await work(slot.c);
    } catch (e) {
      // PostgreSQL ended the session (a transaction's time limit does): there is nothing to reset, and the driver would
      // try for ten seconds. It is replaced at once.
      ended = /transaction timeout|CONNECTION_/.test(errOf(e));
      throw e;
    } finally {
      try {
        if (ended) throw new Error("the session is gone");
        await resetCall(slot.c);
        slot.calls++;
        if (this.rules.retire && slot.calls >= this.rules.retire) {
          const old = slot.c;
          slot = { c: await open(this.url), calls: 0 };
          void old.close();
        }
      } catch {
        void slot.c.close().catch(() => {});
        slot = { c: await open(this.url), calls: 0 };
      }
      this.held.set(app, this.holds(app) - 1);
      this.free.push(slot);
      this.leave(app);
      this.serve();
    }
  }
  async close() {
    await Promise.all(this.free.map((s) => s.c.close().catch(() => {})));
  }
}
