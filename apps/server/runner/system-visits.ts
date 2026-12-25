import { APP_WORKER_IDLE_MS, appVisitsAtOnce } from "@agenteschat/adapters/app-guards";
import type { MachineReplies, MachineRequest } from "@agenteschat/adapters/machine-protocol";
import type { VisitAnswer, VisitEnd, VisitOpened } from "@agenteschat/adapters/visits";
import { RunnerError } from "./errors";
import type { Supervisor } from "./supervisor";
import { EndedVisits, type VisitsHere, visitIds } from "./visits";

/**
 * System mode's Visits (ADR 0411 §7, ADR 0057): each app has an OS user of its own, and its browsers run in a worker
 * that is that user. Root opens none and reads nothing of a page: it says which app a Visit is of, keeps the
 * computer's count, where agents' browsers go first, and removes the user once the app is gone.
 */

type VisitOp = Extract<MachineRequest["op"], `visit.${string}`>;
type Asked = Record<string, unknown>;

interface Held {
  id: string;
  app: string;
  isUp: boolean;
  asked: number;
  lastUsed: number;
}

export interface SystemVisitsOptions {
  workers: Pick<Supervisor, "run" | "tell" | "agentsBrowsers" | "restApp" | "endApp">;
  users: {
    /** It has a user here, so something of it may be. */
    has(app: string): boolean;
    remove(app: string): Promise<void>;
  };
  /** The browsers this computer takes at once. */
  atOnce: number;
  log: (line: string) => void;
  now?: () => number;
  sweepMs?: number;
}

export class SystemVisits implements VisitsHere {
  private readonly live = new Map<string, Held>();
  private readonly ended: EndedVisits;
  /** When each app that has a worker was last asked something. */
  private readonly lastAsked = new Map<string, number>();
  private readonly leaving = new Map<string, Promise<void>>();
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  private isClosed = false;

  constructor(private readonly opts: SystemVisitsOptions) {
    this.now = opts.now ?? Date.now;
    this.ended = new EndedVisits(this.now);
    this.timer = setInterval(() => this.sweep(), opts.sweepMs ?? 60_000);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private ask(app: string, op: VisitOp, rest: Asked) {
    this.lastAsked.set(app, this.now());
    const agent = { id: app, handle: "app" };
    const scope = { signal: new AbortController().signal, output: () => {} };
    return this.opts.workers.run({ ...rest, op, agent } as MachineRequest, scope);
  }

  async open(asked: Asked): Promise<VisitOpened> {
    const { visit: id, app } = visitIds(asked);
    if (this.isClosed) throw new RunnerError("browser_unavailable", "The runner is stopping");
    if (this.live.has(id) || this.ended.has(id)) throw new RunnerError("bad_request", "That Visit was opened before");
    const { workers, atOnce } = this.opts;
    const its = [...this.live.values()].filter((one) => one.app === app).length;
    if (its >= appVisitsAtOnce(atOnce) || workers.agentsBrowsers() + this.live.size >= atOnce) return { busy: true };
    const held: Held = { id, app, isUp: false, asked: 0, lastUsed: this.now() };
    this.live.set(id, held);
    try {
      await this.leaving.get(app)?.catch(() => {});
      const { visit, sites, key } = asked;
      const answer = (await this.ask(app, "visit.open", { visit, app, sites, key })) as VisitOpened;
      held.isUp = "opened" in answer;
      if (held.isUp) held.lastUsed = this.now();
      return answer;
    } finally {
      if (!held.isUp) {
        this.live.delete(id);
        this.ended.forget(id);
      }
    }
  }

  async do({ visit: id, command }: { visit: unknown; command: unknown }): Promise<VisitAnswer> {
    if (typeof id !== "string") throw new RunnerError("bad_request", "That isn't a command of a Visit");
    const held = this.live.get(id);
    if (!held?.isUp) return this.ended.expired(id);
    held.asked++;
    try {
      return (await this.ask(held.app, "visit.do", { visit: id, command })) as VisitAnswer;
    } catch (error) {
      // Its worker ended under it, and its browser with it.
      if (!this.live.has(id)) return this.ended.expired(id);
      throw error;
    } finally {
      held.asked--;
      held.lastUsed = this.now();
    }
  }

  async keyFor(id: unknown): Promise<MachineReplies["visit.key"]> {
    const held = typeof id === "string" ? this.live.get(id) : undefined;
    if (!held?.isUp) throw new RunnerError("not_found", "That Visit isn't open here");
    return (await this.ask(held.app, "visit.key", { visit: id })) as MachineReplies["visit.key"];
  }

  async close(id: unknown): Promise<{ closed: boolean }> {
    const held = typeof id === "string" ? this.live.get(id) : undefined;
    if (!held) return { closed: false };
    const closed = (await this.ask(held.app, "visit.close", { visit: id })) as { closed: boolean };
    this.over(held.id, "closed");
    return closed;
  }

  async listProfiles(app: unknown): Promise<MachineReplies["visit.profiles"]> {
    if (typeof app !== "string" || !this.opts.users.has(app)) return { profiles: [] };
    return (await this.ask(app, "visit.profiles", { app })) as MachineReplies["visit.profiles"];
  }

  async deleteProfile({ app, key, id }: Asked): Promise<{ deleted: boolean }> {
    if (typeof app !== "string" || !this.opts.users.has(app)) return { deleted: false };
    return (await this.ask(app, "visit.profile.delete", { app, key, id })) as { deleted: boolean };
  }

  /** The app is gone from here: its worker, its OS user and every file of it. */
  async forget(app: unknown): Promise<{ forgotten: true }> {
    if (typeof app !== "string" || !this.opts.users.has(app)) return { forgotten: true };
    const going =
      this.leaving.get(app) ??
      this.remove(app).finally(() => {
        this.leaving.delete(app);
      });
    this.leaving.set(app, going);
    await going;
    return { forgotten: true };
  }
  private async remove(app: string) {
    this.workerGone(app);
    await this.opts.workers.endApp(app);
    await this.opts.users.remove(app);
    this.lastAsked.delete(app);
  }

  // ── What the workers and the agents say ────────────────────────────────────

  /** A worker says a Visit ended by itself: one of its own app, whatever it says. */
  said(app: string, id: string, reason: VisitEnd | "closed") {
    if (this.live.get(id)?.app === app) this.over(id, reason);
  }
  private over(id: string, reason: VisitEnd | "closed") {
    if (this.live.delete(id)) this.ended.add(id, reason);
  }

  /** An app's worker stopped: its browsers went with it. */
  workerGone(app: string) {
    for (const held of [...this.live.values()]) if (held.app === app) this.over(held.id, "browser_gone");
  }

  /** The agents' browsers changed: with too many open, Visits close, the ones that wait longest first. */
  makeWay() {
    while (this.live.size > 0 && this.opts.workers.agentsBrowsers() + this.live.size > this.opts.atOnce) {
      const open = [...this.live.values()];
      const waiting = open.filter((one) => one.isUp && one.asked === 0).sort((a, b) => a.lastUsed - b.lastUsed);
      this.end(waiting[0] ?? (open.at(-1) as Held), "made_way");
      this.opts.log("a Visit's browser closed: an agent's needed its place");
    }
  }

  private end(held: Held, reason: VisitEnd) {
    this.over(held.id, reason);
    this.opts.workers.tell(held.app, { type: "visit.end", visit: held.id, reason });
  }

  /** A worker nobody asked anything of for a while ends, and comes back with the app's next Visit. */
  private sweep() {
    const busy = new Set([...this.live.values()].map(({ app }) => app));
    for (const [app, at] of this.lastAsked) {
      if (busy.has(app) || this.now() - at < APP_WORKER_IDLE_MS) continue;
      if (this.opts.workers.restApp(app)) this.lastAsked.delete(app);
    }
  }

  async closeAll() {
    for (const held of [...this.live.values()]) this.end(held, "browser_gone");
  }

  /** The workers end with the supervisor, and close what they have open. */
  async shutDown() {
    this.isClosed = true;
    clearInterval(this.timer);
  }
}
