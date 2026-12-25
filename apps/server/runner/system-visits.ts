import { readdirSync } from "node:fs";
import { APP_WORKER_IDLE_MS } from "@agenteschat/adapters/app-guards";
import type { MachineReplies, MachineRequest } from "@agenteschat/adapters/machine-protocol";
import {
  VISIT_HOLDERS,
  type VisitAnswer,
  type VisitDriven,
  type VisitEnd,
  type VisitHanded,
  type VisitHeld,
  type VisitHolder,
  type VisitOpened,
  type VisitSeen,
} from "@agenteschat/adapters/visits";
import { type AgentUser, agentHome, isAppUser } from "./agent-users";
import { RunnerError } from "./errors";
import type { Supervisor } from "./supervisor";
import { EndedVisits, firstToGo, hasRoom, type VisitsHere, visitIds, visitsFolder } from "./visits";

/**
 * System mode's Visits (ADR 0411 §7, ADR 0057): each app has an OS user of its own, and its browsers run in a worker
 * that is that user. Root opens none and reads nothing of a page: it says which app a Visit is of, keeps the
 * computer's count, where agents' browsers go first, and removes the user once the app is gone.
 */

/** The apps whose Visits left something in the home of their user. */
export const appsWithLeft = (users: AgentUser[], homeOf = ({ user }: AgentUser) => agentHome(user)) =>
  users
    .filter((user) => {
      if (!isAppUser(user)) return false;
      try {
        return readdirSync(visitsFolder(homeOf(user))).length > 0;
      } catch {
        return false;
      }
    })
    .map(({ id }) => id);

type VisitOp = Extract<MachineRequest["op"], `visit.${string}`>;
type Asked = Record<string, unknown>;

interface Held {
  id: string;
  app: string;
  isUp: boolean;
  asked: number;
  lastUsed: number;
  /** Who has it in place of its app's code: root knows it for which one goes first, and nothing of what they do. */
  held?: { by: VisitHolder };
}

export interface SystemVisitsOptions {
  workers: Pick<Supervisor, "run" | "tell" | "agentsBrowsers" | "restApp" | "endApp">;
  users: {
    /** It has a user here, so something of it may be. */
    has(app: string): boolean;
    /** Those with something in the folder of open Visits in their home. */
    withLeft(): string[];
    remove(app: string): Promise<void>;
  };
  /** The browsers this computer takes at once. */
  atOnce: number;
  /** Has this computer the programs that a certificate's store is made with, installed now where they aren't. */
  certificateTools?: () => Promise<void>;
  log: (line: string) => void;
  now?: () => number;
  sweepMs?: number;
}

export class SystemVisits implements VisitsHere {
  private readonly live = new Map<string, Held>();
  private readonly ended: EndedVisits;
  /** When each app that has a worker was last asked something. */
  private readonly lastAsked = new Map<string, number>();
  /** The apps that opened a Visit in the worker they have. */
  private readonly opened = new Set<string>();
  private readonly leaving = new Map<string, Promise<void>>();
  /** What was asked of each app's worker and isn't answered yet: one that waits to start would make the user again. */
  private readonly pending = new Map<string, Set<Promise<unknown>>>();
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  private isClosed = false;

  constructor(private readonly opts: SystemVisitsOptions) {
    this.now = opts.now ?? Date.now;
    this.ended = new EndedVisits(this.now);
    this.timer = setInterval(() => this.sweep(), opts.sweepMs ?? 60_000);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /**
   * As the runner starts: what the Visits of an earlier run left. An app's worker lets go of it as it starts, so each app
   * that has some gets one. Root itself removes nothing in a home that is somebody's.
   */
  start() {
    for (const app of this.opts.users.withLeft()) this.clean(app);
  }
  private clean(app: string) {
    this.listProfiles(app).catch(() => this.opts.log("what an app's Visits left stays until its next one"));
  }

  private ask(app: string, op: VisitOp, rest: Asked) {
    this.lastAsked.set(app, this.now());
    const agent = { id: app, handle: "app" };
    const scope = { signal: new AbortController().signal, output: () => {} };
    const answer = this.opts.workers.run({ ...rest, op, agent } as MachineRequest, scope);
    const its = this.pending.get(app) ?? new Set();
    this.pending.set(app, its.add(answer));
    const answered = () => {
      its.delete(answer);
      if (its.size === 0 && this.pending.get(app) === its) this.pending.delete(app);
    };
    answer.then(answered, answered);
    return answer;
  }
  /** The same of an app that may have nothing here, once whatever is taking it away is done: `none` then. */
  private async askHere<T>(app: unknown, op: VisitOp, rest: Asked, none: T): Promise<T> {
    if (typeof app !== "string") return none;
    // Nothing comes between the look and the question: one that leaves meanwhile waits for its answer.
    for (let going = this.leaving.get(app); going; going = this.leaving.get(app)) await going.catch(() => {});
    return this.opts.users.has(app) ? ((await this.ask(app, op, { app, ...rest })) as T) : none;
  }

  async open(asked: Asked): Promise<VisitOpened> {
    const { visit: id, app } = visitIds(asked);
    if (this.isClosed) throw new RunnerError("browser_unavailable", "The runner is stopping");
    if (this.live.has(id) || this.ended.has(id)) throw new RunnerError("bad_request", "That Visit was opened before");
    const { workers, atOnce } = this.opts;
    if (!hasRoom([...this.live.values()], app, workers.agentsBrowsers(), atOnce)) return { busy: true };
    const held: Held = { id, app, isUp: false, asked: 0, lastUsed: this.now() };
    this.live.set(id, held);
    try {
      for (let going = this.leaving.get(app); going; going = this.leaving.get(app)) await going.catch(() => {});
      const { visit, sites, key, certificate } = asked;
      if (certificate !== undefined) await this.opts.certificateTools?.();
      this.opened.add(app);
      const its = { visit, app, sites, key, ...(certificate === undefined ? {} : { certificate }) };
      const answer = (await this.ask(app, "visit.open", its)) as VisitOpened;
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
    return this.of(
      held,
      () => this.ask(held.app, "visit.do", { visit: id, command }) as Promise<VisitAnswer>,
      () => this.ended.expired(id),
    );
  }

  async hold({ visit: id, by }: Asked): Promise<VisitHeld> {
    const its = typeof id === "string" ? this.live.get(id) : undefined;
    if (!its?.isUp) return this.ended.held(String(id));
    const gone = () => this.ended.held(its.id);
    const answer = await this.asks(its, () => this.ask(its.app, "visit.hold", { visit: id, by }), gone);
    const held = VISIT_HOLDERS.find((one) => one === by);
    if ("held" in answer && answer.held && held) its.held = held === "code" ? undefined : { by: held };
    return answer;
  }
  look = ({ visit, not, words }: Asked) => this.toOpen<VisitSeen>(visit, "visit.look", { not, words });
  hand = ({ visit, events, back }: Asked) => this.toOpen<VisitHanded>(visit, "visit.hand", { events, back });
  drive = ({ visit, drive }: Asked) => this.toOpen<VisitDriven>(visit, "visit.drive", { drive });
  private async toOpen<T>(
    id: unknown,
    op: "visit.look" | "visit.hand" | "visit.drive",
    rest: Asked,
  ): Promise<T | { gone: true }> {
    const its = typeof id === "string" ? this.live.get(id) : undefined;
    if (!its?.isUp) return { gone: true };
    return this.asks<T | { gone: true }>(
      its,
      () => this.ask(its.app, op, { visit: id, ...rest }),
      () => ({ gone: true }),
    );
  }
  /** `gone`: its worker ended under it, and its browser with it. */
  private async asks<T>(held: Held, asks: () => Promise<unknown>, gone: () => T): Promise<T> {
    try {
      return (await asks()) as T;
    } catch (error) {
      if (!this.live.has(held.id)) return gone();
      throw error;
    }
  }

  /** The file goes from the app's worker through root, which alone has the token (`Supervisor`). */
  async send({ visit: id, file, to }: Asked): Promise<{ sent: boolean }> {
    const held = typeof id === "string" ? this.live.get(id) : undefined;
    if (!held?.isUp) return { sent: false };
    const asked = { visit: id, file, ...(to === undefined ? {} : { to }) };
    return this.of(
      held,
      () => this.ask(held.app, "visit.send", asked) as Promise<{ sent: boolean }>,
      () => ({ sent: false }),
    );
  }

  /** The same of an open one that isn't idle meanwhile. */
  private async of<T>(held: Held, asks: () => Promise<T>, gone: () => T): Promise<T> {
    held.asked++;
    try {
      return await this.asks(held, asks, gone);
    } finally {
      held.asked--;
      held.lastUsed = this.now();
    }
  }

  /** Sealed to it goes past root unread, before its Visit is open too: then `app` says whose worker makes it. */
  async keyFor(asked: { visit: unknown; app?: unknown }): Promise<MachineReplies["visit.key"]> {
    if (asked.app !== undefined) {
      const { visit, app } = visitIds({ ...asked });
      if (this.isClosed) throw new RunnerError("browser_unavailable", "The runner is stopping");
      for (let going = this.leaving.get(app); going; going = this.leaving.get(app)) await going.catch(() => {});
      return (await this.ask(app, "visit.key", { visit, app })) as MachineReplies["visit.key"];
    }
    const id = asked.visit;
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

  listProfiles(app: unknown): Promise<MachineReplies["visit.profiles"]> {
    return this.askHere(app, "visit.profiles", {}, { profiles: [] });
  }

  deleteProfile({ app, key, id }: Asked): Promise<{ deleted: boolean }> {
    return this.askHere(app, "visit.profile.delete", { key, id }, { deleted: false });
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
    this.endAll(app);
    await this.opts.workers.endApp(app);
    for (let its = this.pending.get(app); its; its = this.pending.get(app)) {
      await Promise.allSettled(its);
      await this.opts.workers.endApp(app);
    }
    await this.opts.users.remove(app);
    this.lastAsked.delete(app);
    this.opened.delete(app);
  }

  // ── What the workers and the agents say ────────────────────────────────────

  /** A worker says a Visit ended by itself: one of its own app, whatever it says. */
  said(app: string, id: string, reason: VisitEnd | "closed") {
    if (this.live.get(id)?.app === app) this.over(id, reason);
  }
  private over(id: string, reason: VisitEnd | "closed") {
    if (this.live.delete(id)) this.ended.add(id, reason);
  }

  /** An app's worker stopped: its browsers went with it. One that was killed left their files, which the next lets go of. */
  workerGone(app: string) {
    this.endAll(app);
    // Once for what it opened, so one that dies as it starts isn't started over and over.
    if (!this.opened.delete(app)) return;
    // After the supervisor failed all that this worker was asked: asked now, it would fail too.
    setTimeout(() => {
      if (!this.isClosed && this.opts.users.withLeft().includes(app)) this.clean(app);
    }, 0);
  }
  private endAll(app: string) {
    for (const held of [...this.live.values()]) if (held.app === app) this.over(held.id, "browser_gone");
  }

  /** The agents' browsers changed: with too many open, Visits close, the ones that wait longest first. */
  makeWay() {
    while (this.live.size > 0 && this.opts.workers.agentsBrowsers() + this.live.size > this.opts.atOnce) {
      this.end(firstToGo([...this.live.values()], ({ isUp }) => isUp) as Held, "made_way");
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
