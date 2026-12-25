import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { APP_VISIT_COMMANDS, APP_VISIT_IDLE_MS, APP_VISIT_MS, appVisitsAtOnce } from "@agenteschat/adapters/app-guards";
import { readVisitCommand, readVisitSites, type VisitAnswer, type VisitEnd } from "@agenteschat/adapters/visits";
import type { BrowserManager, OwnChrome } from "./browser";
import { RunnerError } from "./errors";
import { VisitOver, VisitPage, type VisitPageOptions } from "./visit-page";

/**
 * The Visits of the workspace's apps on this computer (ADR 0411): each a Chrome of its own on a new profile, which goes
 * with it. The limits are held here, whatever the server asks, and every browser an agent or a person wants comes first:
 * a Visit opens only where one is free, and closes when theirs needs its place.
 */

/** A closed Visit's reason is kept this long, for the command that comes after. */
const TOLD_MS = 60 * 60_000;
const SWEEP_MS = 5000;
/** The server's own ids, of a Visit and of an app. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface OpenVisit {
  id: string;
  app: string;
  /** Its folder, named here. */
  folder: string;
  openedAt: number;
  lastUsed: number;
  commands: number;
  /** Commands asked and not answered yet, the one that runs among them. */
  asked: number;
  queue: Promise<unknown>;
  chrome?: OwnChrome;
  page?: VisitPage;
  end?: VisitEnd | "closed";
}

export interface VisitsOptions extends Pick<VisitPageOptions, "lookup" | "isPublic" | "navigationMs" | "elementMs"> {
  home: string;
  log: (line: string) => void;
  browsers: Pick<BrowserManager, "startVisitChrome" | "stopVisitChrome" | "agentsOpen" | "atOnce" | "settled">;
  now?: () => number;
  sweepMs?: number;
}

export class Visits {
  private readonly live = new Map<string, OpenVisit>();
  private readonly ended = new Map<string, { at: number; reason: VisitEnd | "closed" }>();
  private readonly folder: string;
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  /** What an earlier run left goes before the first one opens. */
  private readonly ready: Promise<void>;
  private isClosed = false;

  constructor(private readonly opts: VisitsOptions) {
    this.now = opts.now ?? Date.now;
    this.folder = path.join(opts.home, "visits");
    this.timer = setInterval(() => this.sweep(), opts.sweepMs ?? SWEEP_MS);
    (this.timer as { unref?: () => void }).unref?.();
    this.ready = this.clear();
  }

  /** The Chromes an earlier run left are stopped by `BrowserManager` as it starts, then their profiles go. */
  private async clear() {
    await this.opts.browsers.settled();
    await rm(this.folder, { recursive: true, force: true }).catch((error: unknown) =>
      this.opts.log(`the folders of earlier Visits stayed: ${error instanceof Error ? error.message : error}`),
    );
  }

  count() {
    return this.live.size;
  }
  pids(): number[] {
    return [...this.live.values()].flatMap(({ chrome }) => (chrome ? [chrome.pid] : []));
  }

  /** `visit.open`. It takes its place at once and gives it back if its Chrome doesn't start. */
  async open(asked: { visit: unknown; app: unknown; sites: unknown }): Promise<{ opened: true } | { busy: true }> {
    const { visit: id, app } = asked;
    const sites = readVisitSites(asked.sites);
    if (typeof id !== "string" || !ID.test(id) || typeof app !== "string" || !ID.test(app) || !sites)
      throw new RunnerError("bad_request", "A Visit has an id, an app and the sites it may open");
    if (this.isClosed) throw new RunnerError("browser_unavailable", "The runner is stopping");
    if (this.live.has(id) || this.ended.has(id)) throw new RunnerError("bad_request", "That Visit was opened before");
    const { browsers } = this.opts;
    const its = [...this.live.values()].filter((one) => one.app === app).length;
    if (its >= appVisitsAtOnce(browsers.atOnce) || browsers.agentsOpen() + this.live.size >= browsers.atOnce)
      return { busy: true };
    const at = this.now();
    const visit: OpenVisit = {
      ...{ id, app, folder: path.join(this.folder, randomUUID()) },
      ...{ openedAt: at, lastUsed: at, commands: 0, asked: 0, queue: Promise.resolve() },
    };
    this.live.set(id, visit);
    let failed: unknown = null;
    try {
      await this.ready;
      const profile = path.join(visit.folder, "profile");
      await mkdir(profile, { recursive: true, mode: 0o700 });
      if (!visit.end) await this.start(visit, profile, sites);
    } catch (error) {
      failed = error;
    }
    visit.lastUsed = this.now();
    if (!failed && !visit.end) return { opened: true };
    // Closed while it opened, for an agent that needed its place: it may be asked for again.
    const madeWay = visit.end === "made_way";
    this.live.delete(id);
    this.ended.delete(id);
    visit.end ??= "browser_gone";
    await this.stop(visit);
    if (madeWay) return { busy: true };
    throw failed ?? new RunnerError("browser_unavailable", "The browser was closed while it opened. Try again.");
  }

  private async start(visit: OpenVisit, profile: string, sites: string[]) {
    const { chrome, identity, proxied } = await this.opts.browsers.startVisitChrome(profile);
    visit.chrome = chrome;
    void chrome.exited.then(() => this.end(visit, "browser_gone"));
    const { lookup, isPublic, navigationMs, elementMs } = this.opts;
    visit.page = await VisitPage.open(`ws://127.0.0.1:${chrome.port}${chrome.wsPath ?? ""}`, {
      ...{ sites, identity, proxied, lookup, isPublic, navigationMs, elementMs },
    });
    visit.page.onOver = () => this.end(visit, "browser_gone");
  }

  /** `visit.do`: one command at a time in each Visit, in the order they came. */
  async do(asked: { visit: unknown; command: unknown }): Promise<VisitAnswer> {
    const command = readVisitCommand(asked.command);
    if (typeof asked.visit !== "string" || !command)
      throw new RunnerError("bad_request", "That isn't a command of a Visit");
    this.sweep();
    const visit = this.live.get(asked.visit);
    if (!visit?.page) return this.expired(asked.visit);
    if (visit.commands >= APP_VISIT_COMMANDS) {
      this.end(visit, "commands");
      return this.expired(visit.id);
    }
    const { page } = visit;
    visit.commands++;
    visit.asked++;
    const run = visit.queue.then(async (): Promise<VisitAnswer> => {
      if (visit.end) return this.expired(visit.id);
      try {
        return await page.run(command);
      } catch (error) {
        if (!(error instanceof VisitOver)) throw error;
        this.end(visit, "browser_gone");
        return this.expired(visit.id);
      } finally {
        visit.asked--;
        visit.lastUsed = this.now();
      }
    });
    visit.queue = run.catch(() => undefined);
    return run;
  }

  /** What the next command of a closed Visit is told. One nobody here knows was open when the runner restarted. */
  private expired(id: string): VisitAnswer {
    const reason = this.ended.get(id)?.reason ?? "computer_restarted";
    return { refused: { code: "visit_expired", ...(reason === "closed" ? {} : { reason }) } };
  }

  /** `visit.close`: answered once its browser and its profile are gone. */
  async close(id: unknown): Promise<{ closed: boolean }> {
    const visit = typeof id === "string" ? this.live.get(id) : undefined;
    if (!visit) return { closed: false };
    await this.end(visit, "closed");
    return { closed: true };
  }

  /** An agent or a person needs the place of one: a kept one that waits longest, else the last that opened. */
  giveWay(): boolean {
    const open = [...this.live.values()];
    const waiting = open.filter((one) => one.page && one.asked === 0).sort((a, b) => a.lastUsed - b.lastUsed);
    const visit = waiting[0] ?? open.at(-1);
    if (!visit) return false;
    this.opts.log("a Visit's browser closed: an agent's needed its place");
    void this.end(visit, "made_way");
    return true;
  }

  private sweep() {
    const now = this.now();
    for (const visit of this.live.values()) {
      if (now - visit.openedAt >= APP_VISIT_MS) void this.end(visit, "time");
      else if (visit.asked === 0 && visit.page && now - visit.lastUsed >= APP_VISIT_IDLE_MS)
        void this.end(visit, "idle");
    }
    for (const [id, { at }] of this.ended) if (now - at >= TOLD_MS) this.ended.delete(id);
  }

  /** Its place is free from now on; its Chrome and its folder go right after. */
  private end(visit: OpenVisit, reason: VisitEnd | "closed"): Promise<void> {
    if (visit.end) return Promise.resolve();
    visit.end = reason;
    this.live.delete(visit.id);
    this.ended.set(visit.id, { at: this.now(), reason });
    return this.stop(visit);
  }

  private async stop({ page, chrome, folder }: OpenVisit) {
    page?.close();
    if (chrome) await this.opts.browsers.stopVisitChrome(chrome);
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error: unknown) =>
      this.opts.log(`a Visit's folder stayed: ${error instanceof Error ? error.message : error}`),
    );
  }

  /** The switch went off, or the runner stops. */
  async closeAll() {
    await Promise.all([...this.live.values()].map((visit) => this.end(visit, "browser_gone")));
  }
  async shutDown() {
    this.isClosed = true;
    clearInterval(this.timer);
    await this.closeAll();
  }
}
