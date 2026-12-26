import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  APP_HAND_OFF_CERTIFICATE_MS,
  APP_HAND_OFF_MS,
  APP_VISIT_CERTIFICATE_IDLE_MS,
  APP_VISIT_COMMANDS,
  APP_VISIT_IDLE_MS,
  APP_VISIT_MS,
  appVisitsAtOnce,
} from "@agenteschat/adapters/app-guards";
import type { MachineReplies, MachineRequest } from "@agenteschat/adapters/machine-protocol";
import { openSecret, visitCertificateAad, visitSecretAad } from "@agenteschat/adapters/secret-box";
import {
  isVisitProfileKey,
  readVisitCertificate,
  readVisitCertificateFile,
  readVisitCommand,
  readVisitDrive,
  readVisitFileTo,
  readVisitSites,
  VISIT_HOLDERS,
  type VisitAnswer,
  type VisitCertificate,
  type VisitCertificateFile,
  type VisitCommand,
  type VisitDriven,
  type VisitEnd,
  type VisitHanded,
  type VisitHeld,
  type VisitHolder,
  type VisitLook,
  type VisitOpened,
  type VisitProfile,
  type VisitSecretCommand,
  type VisitSeen,
} from "@agenteschat/adapters/visits";
import { type BrowserManager, type OwnChrome, prepareProfile } from "./browser";
import { onOwnNetwork, publicAddress } from "./egress";
import { RunnerError } from "./errors";
import { RunnerVault } from "./vault";
import type { CertificateStores } from "./visit-certificates";
import { VisitFiles, type VisitServer } from "./visit-files";
import { readHands } from "./visit-hands";
import { VisitOver, VisitPage, type VisitPageOptions } from "./visit-page";
import { type KeptProfile, VisitProfiles, type VisitProfilesOptions } from "./visit-profiles";

/**
 * The Visits of the workspace's apps on this computer (ADR 0411): each a Chrome of its own, on a new profile that goes
 * with it or on one the app comes back to (`visit-profiles.ts`). The limits are held here, whatever the server asks, and every browser an agent or a person wants comes first:
 * a Visit opens only where one is free, and closes when theirs needs its place.
 */

/** A closed Visit's reason is kept this long, for the command that comes after. */
const TOLD_MS = 60 * 60_000;
const SWEEP_MS = 5000;
/** How long a look waits for another picture, and how often it takes one. */
const LOOK_MS = 2000;
const LOOK_EVERY_MS = 250;
/** Past a day of the server's, whose clock is another. */
const HAND_OFF_SPARE_MS = 60 * 60_000;
const NO_CERTIFICATES = "Only an app's own user on a computer in system mode opens a browser that shows a certificate";
/** In a kept profile's folder, beside Chrome's own: the cookies Chrome forgets as it closes. */
const SESSION = "session.json";
/** The server's own ids, of a Visit and of an app. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a Visit's page may go, as this computer sees it: the public internet, never its own networks. */
export const OUTSIDE: Pick<VisitPageOptions, "lookup" | "isPublic"> = {
  lookup: async (host) => (await lookup(host, { all: true })).map(({ address }) => address),
  isPublic: (address) => publicAddress(address) && !onOwnNetwork(address),
};

/** Its ids, checked: what else a Visit asks for is the one's that opens it. */
export function visitIds({ visit, app }: Record<string, unknown>): { visit: string; app: string } {
  if (typeof visit !== "string" || !ID.test(visit) || typeof app !== "string" || !ID.test(app))
    throw new RunnerError("bad_request", "A Visit has an id and an app");
  return { visit, app };
}

/** `VISITS_PROTOCOL`'s requests. */
export type VisitRequest = Extract<MachineRequest, { op: `visit.${string}` }>;
export const isVisitRequest = (req: MachineRequest): req is VisitRequest => String(req.op).startsWith("visit.");

interface Placed {
  app: string;
  asked: number;
  lastUsed: number;
  held?: { by: VisitHolder };
}
/** Whether an app may have one more: up to its own part of the computer's, and what the agents' browsers leave. */
export function hasRoom(open: readonly Placed[], app: string, agents: number, atOnce: number) {
  const its = open.filter((one) => one.app === app).length;
  return its < appVisitsAtOnce(atOnce) && agents + open.length < atOnce;
}
/**
 * Which one gives its place to an agent or a person: of those that wait the longest there, else the last that opened. One
 * that was handed over goes after all the others, and one that somebody has now the last.
 */
export function firstToGo<T extends Placed>(open: readonly T[], isUp: (one: T) => boolean): T | undefined {
  const its = open.filter(({ held }) => !held);
  const waiting = its.filter((one) => isUp(one) && one.asked === 0).sort((a, b) => a.lastUsed - b.lastUsed);
  return waiting[0] ?? its.at(-1) ?? open.find(({ held }) => held?.by === "nobody") ?? open.at(-1);
}

/** Why each Visit that is over ended, for the command that comes after. */
export class EndedVisits {
  private readonly told = new Map<string, { at: number; reason: VisitEnd | "closed" }>();
  constructor(private readonly now: () => number) {}

  add(id: string, reason: VisitEnd | "closed") {
    for (const [old, { at }] of this.told) if (this.now() - at >= TOLD_MS) this.told.delete(old);
    this.told.set(id, { at: this.now(), reason });
  }
  has(id: string) {
    return this.told.has(id);
  }
  forget(id: string) {
    this.told.delete(id);
  }
  /** The same for whoever asks if it is there still. */
  held(id: string): VisitHeld {
    const reason = this.told.get(id)?.reason ?? "computer_restarted";
    return { held: false, ...(reason === "closed" ? {} : { reason }) };
  }
  /** What its next command is told. One nobody here knows was open when the runner restarted. */
  expired(id: string): VisitAnswer {
    const reason = this.told.get(id)?.reason ?? "computer_restarted";
    return { refused: { code: "visit_expired", ...(reason === "closed" ? {} : { reason }) } };
  }
}

interface OpenVisit {
  id: string;
  app: string;
  /** Its folder, named here: the profile's own, or one that goes with the Visit. */
  folder: string;
  profile?: KeptProfile;
  /** Where the certificate it shows is (`CertificateStores`), which goes with it whatever becomes of its profile. */
  certificate?: string;
  /** Its files' folder, which goes with it whatever becomes of its profile. */
  files: VisitFiles;
  /** Fires as it ends: a file on its way stops. */
  over: AbortController;
  /** It opened: from then on whatever ends it lets go of what it holds. */
  isUp?: true;
  /** Once its browser is gone and its profile is free. */
  released: { promise: Promise<void>; resolve: () => void };
  openedAt: number;
  lastUsed: number;
  commands: number;
  /** Commands asked and not answered yet, the one that runs among them. */
  asked: number;
  queue: Promise<unknown>;
  /** Who has it in place of its app's code, from when it is anybody else's (`at`), and theirs (`since`). `awayMs`: how long others had it before. */
  held?: { by: Exclude<VisitHolder, "code">; at: number; since: number };
  awayMs: number;
  /** The picture somebody waits for. */
  look?: Promise<VisitLook | null>;
  chrome?: OwnChrome;
  page?: VisitPage;
  end?: VisitEnd | "closed";
}

export interface VisitsOptions extends Pick<VisitPageOptions, "lookup" | "isPublic" | "navigationMs" | "elementMs"> {
  home: string;
  log: (line: string) => void;
  /** Without one it moves no files. */
  server?: VisitServer;
  /** Without them it opens none that shows a certificate: this isn't an app's own OS user. */
  certificates?: CertificateStores;
  keeps?: VisitProfilesOptions["keeps"];
  browsers: Pick<BrowserManager, "startVisitChrome" | "stopVisitChrome" | "agentsOpen" | "atOnce" | "settled">;
  now?: () => number;
  sweepMs?: number;
  /** One that had opened ended, whatever ended it. */
  onEnd?: (id: string, reason: VisitEnd | "closed") => void;
}

/** What the server may ask of Visits: this process's own, or in system mode the apps' workers' (`system-visits.ts`). */
export type VisitsHere = Pick<
  Visits,
  | "open"
  | "do"
  | "hold"
  | "look"
  | "hand"
  | "drive"
  | "send"
  | "keyFor"
  | "close"
  | "listProfiles"
  | "deleteProfile"
  | "forget"
  | "closeAll"
  | "shutDown"
>;

/** Where the browser and the files of each open Visit are. */
export const visitsFolder = (home: string) => path.join(home, "visits");

export class Visits {
  private readonly live = new Map<string, OpenVisit>();
  private readonly ended: EndedVisits;
  /** Whose browser isn't gone yet, those that opened, open or end now. */
  private readonly holding = new Set<OpenVisit>();
  private readonly folder: string;
  private readonly profiles: VisitProfiles;
  private readonly vault = new RunnerVault();
  private readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  /** What an earlier run left goes before the first one opens. */
  private readonly ready: Promise<void>;
  private isClosed = false;

  constructor(private readonly opts: VisitsOptions) {
    this.now = opts.now ?? Date.now;
    this.ended = new EndedVisits(this.now);
    this.folder = visitsFolder(opts.home);
    const kept = path.join(opts.home, "visit-profiles");
    this.profiles = new VisitProfiles({ folder: kept, log: opts.log, now: this.now, keeps: opts.keeps });
    this.timer = setInterval(() => this.sweep(), opts.sweepMs ?? SWEEP_MS);
    (this.timer as { unref?: () => void }).unref?.();
    this.ready = this.clear();
  }

  /** The Chromes an earlier run left are stopped by `BrowserManager` as it starts, then their profiles go. */
  private async clear() {
    await this.opts.browsers.settled();
    // Before the folders of the Visits, by which root knows that something was left (`appsWithLeft`).
    await this.opts.certificates?.clear();
    await rm(this.folder, { recursive: true, force: true }).catch((error: unknown) =>
      this.opts.log(`the folders of earlier Visits stayed: ${error instanceof Error ? error.message : error}`),
    );
    await this.profiles.load();
  }

  count() {
    return this.live.size;
  }
  pids(): number[] {
    return [...this.live.values()].flatMap(({ chrome }) => (chrome ? [chrome.pid] : []));
  }

  /** `visit.open`. It takes its place at once and gives it back if its Chrome doesn't start. */
  async open(asked: {
    visit: unknown;
    app: unknown;
    sites: unknown;
    key?: unknown;
    certificate?: unknown;
  }): Promise<VisitOpened> {
    const { visit: id, app } = visitIds(asked);
    const { key } = asked;
    const sites = readVisitSites(asked.sites);
    if (!sites) throw new RunnerError("bad_request", "A Visit has the sites it may open");
    if (key !== undefined && !isVisitProfileKey(key))
      throw new RunnerError("bad_request", "A browser profile is named by a digest");
    const certificate = asked.certificate === undefined ? null : readVisitCertificate(asked.certificate);
    if (asked.certificate !== undefined && !certificate)
      throw new RunnerError("bad_request", "A certificate comes sealed, for hosts by name");
    if (certificate && !this.opts.certificates) throw new RunnerError("unsupported", NO_CERTIFICATES);
    if (this.isClosed) throw new RunnerError("browser_unavailable", "The runner is stopping");
    if (this.live.has(id) || this.ended.has(id)) throw new RunnerError("bad_request", "That Visit was opened before");
    const { browsers } = this.opts;
    if (!hasRoom([...this.live.values()], app, browsers.agentsOpen(), browsers.atOnce)) return { busy: true };
    const at = this.now();
    const visit: OpenVisit = {
      ...{ id, app, folder: path.join(this.folder, randomUUID()) },
      files: new VisitFiles(path.join(this.folder, randomUUID()), this.opts.server),
      over: new AbortController(),
      ...{ openedAt: at, lastUsed: at, commands: 0, asked: 0, awayMs: 0, queue: Promise.resolve() },
      released: Promise.withResolvers<void>(),
    };
    this.live.set(id, visit);
    this.holding.add(visit);
    let failed: unknown = null;
    let isInUse = false;
    try {
      await this.ready;
      if (key !== undefined) {
        const kept = await this.profiles.take(app, key);
        isInUse = !kept;
        if (kept) Object.assign(visit, { profile: kept, folder: this.profiles.folderOf(kept) });
        else visit.end ??= "closed";
      }
      const profile = path.join(visit.folder, "profile");
      await mkdir(profile, { recursive: true, mode: 0o700 });
      await visit.files.make();
      const shows = certificate && !visit.end ? await this.keepCertificate(visit, certificate) : undefined;
      if (!visit.end) await this.start(visit, profile, sites, shows);
    } catch (error) {
      failed = error;
    }
    visit.lastUsed = this.now();
    if (!failed && !visit.end) {
      visit.isUp = true;
      return { opened: true };
    }
    // Closed while it opened, for an agent that needed its place: it may be asked for again.
    const madeWay = visit.end === "made_way";
    this.live.delete(id);
    this.ended.forget(id);
    visit.end ??= "browser_gone";
    await this.stop(visit);
    await this.release(visit);
    if (isInUse) return { busy: true, why: "profile_in_use" };
    if (madeWay) return { busy: true };
    if (failed && !(failed instanceof VisitOver)) throw failed;
    throw new RunnerError("browser_unavailable", "The browser was closed while it opened. Try again.");
  }

  /** Its certificate in a store of its own, before the Chrome that reads it starts. */
  private async keepCertificate(visit: OpenVisit, { keyId, hosts, box }: VisitCertificate) {
    const stores = this.opts.certificates as CertificateStores;
    const file = await this.opened(visit, { keyId, box }, visitCertificateAad({ keyId, visit: visit.id, hosts }));
    const its: VisitCertificateFile | null = readVisitCertificateFile(file);
    if (!its) throw new RunnerError("bad_request", "That is no certificate of a Visit");
    visit.certificate = stores.newFolder();
    const store = await stores.make(visit.certificate, its);
    return { store, certificate: { hosts, name: its.name } };
  }

  private async start(
    visit: OpenVisit,
    profile: string,
    sites: string[],
    shows?: Awaited<ReturnType<Visits["keepCertificate"]>>,
  ) {
    const { chrome, identity, proxied } = await this.opts.browsers.startVisitChrome(profile, shows);
    visit.chrome = chrome;
    void chrome.exited.then(() => this.end(visit, "browser_gone"));
    const { lookup, isPublic, navigationMs, elementMs } = this.opts;
    visit.page = await VisitPage.open(`ws://127.0.0.1:${chrome.port}${chrome.wsPath ?? ""}`, {
      ...{ sites, identity, proxied, lookup, isPublic, navigationMs, elementMs, files: visit.files },
      showsCertificate: shows !== undefined,
    });
    visit.page.onOver = () => this.end(visit, "browser_gone");
    if (visit.profile) await visit.page.bringBack(path.join(visit.folder, SESSION));
  }

  /** `visit.do`: one command at a time in each Visit, in the order they came. */
  async do(asked: { visit: unknown; command: unknown }): Promise<VisitAnswer> {
    const command = readVisitCommand(asked.command);
    if (typeof asked.visit !== "string" || !command)
      throw new RunnerError("bad_request", "That isn't a command of a Visit");
    this.sweep();
    const visit = this.live.get(asked.visit);
    if (!visit?.page) return this.ended.expired(asked.visit);
    if (visit.held) throw new RunnerError("bad_request", "Somebody else has that Visit's browser");
    if (visit.commands >= APP_VISIT_COMMANDS) {
      this.end(visit, "commands");
      return this.ended.expired(visit.id);
    }
    // At once: the key it is sealed to is gone in two minutes, and the commands before it may take longer.
    const secret = command.verb === "fillSecret" ? this.unseal(visit, command) : null;
    secret?.catch(() => {});
    visit.commands++;
    return this.inTurn(visit, () =>
      this.answered(visit, async (page) => {
        // A file nobody had sent goes as the next command comes, and so does one of a command that failed.
        await visit.files.clear();
        let isDone = false;
        try {
          const answer = await this.does(visit, page, command, secret);
          isDone = "value" in answer;
          return answer;
        } finally {
          if (!isDone) await visit.files.clear();
        }
      }),
    );
  }
  /** What an open one's page says, or why it is over. */
  private async answered(visit: OpenVisit, does: (page: VisitPage) => Promise<VisitAnswer>): Promise<VisitAnswer> {
    if (visit.end || !visit.page) return this.ended.expired(visit.id);
    try {
      return await does(visit.page);
    } catch (error) {
      if (!(error instanceof VisitOver)) throw error;
      this.end(visit, "browser_gone");
      return this.ended.expired(visit.id);
    }
  }
  private async does(visit: OpenVisit, page: VisitPage, command: VisitCommand, secret: Promise<string> | null) {
    if (command.verb === "fillSecret") return page.fillSecret(command.target, command.hosts, (await secret) ?? "");
    if (command.verb !== "upload") return page.run(command);
    const { target, file } = command;
    return page.upload(target, (use) => visit.files.lend(file, visit.over.signal, use));
  }
  /** One thing at a time in each Visit, in the order they came. */
  private inTurn<T>(visit: OpenVisit, does: () => Promise<T>): Promise<T> {
    visit.asked++;
    const run = visit.queue.then(does).finally(() => {
      visit.asked--;
      visit.lastUsed = this.now();
    });
    visit.queue = run.catch(() => undefined);
    return run;
  }

  // ── In place of the app's code (ADR 0411 §10) ──────────────────────────────

  /** `visit.hold`: who has it from now on, once what its code asked is done. */
  async hold(asked: { visit: unknown; by: unknown }): Promise<VisitHeld> {
    const by = VISIT_HOLDERS.find((one) => one === asked.by);
    if (typeof asked.visit !== "string" || !by) throw new RunnerError("bad_request", "Nobody like that has a Visit");
    this.sweep();
    const visit = this.live.get(asked.visit);
    if (!visit?.page) return this.ended.held(asked.visit);
    if ((visit.held?.by ?? "code") === by) return { held: true };
    await visit.queue;
    if (visit.end) return this.ended.held(visit.id);
    const at = this.now();
    if (by === "code") {
      visit.awayMs += visit.held ? at - visit.held.at : 0;
      visit.held = undefined;
    } else visit.held = { by, at: visit.held?.at ?? at, since: at };
    visit.lastUsed = at;
    return { held: true };
  }

  /** `visit.look`: once it shows another picture than `not`, or after a while that it doesn't. With its `words`, at once. */
  async look(asked: { visit: unknown; not?: unknown; words?: unknown }): Promise<VisitSeen> {
    if (asked.words === true) {
      const visit = typeof asked.visit === "string" ? this.live.get(asked.visit) : undefined;
      if (!visit?.page) return { gone: true };
      const look = await this.pictureOf(visit, visit.page, true);
      return look ? { look } : visit.end ? { gone: true } : { same: true };
    }
    const until = Date.now() + LOOK_MS;
    for (;;) {
      const visit = typeof asked.visit === "string" ? this.live.get(asked.visit) : undefined;
      if (!visit?.page) return { gone: true };
      visit.look ??= this.pictureOf(visit, visit.page).finally(() => {
        visit.look = undefined;
      });
      // Behind a command that takes its time the picture is what it was.
      const late = new Promise<null>((done) => setTimeout(() => done(null), Math.max(0, until - Date.now())));
      const look = await Promise.race([visit.look, late]);
      if (look && look.mark !== asked.not) return { look };
      if (Date.now() >= until) return { same: true };
      await new Promise((done) => setTimeout(done, LOOK_EVERY_MS));
    }
  }
  /** In its turn, for a covered page is no page to work on. Looking is no use of it. */
  private pictureOf(visit: OpenVisit, page: VisitPage, words = false): Promise<VisitLook | null> {
    const taken = visit.queue.then(() => (visit.end ? null : page.show(words)));
    visit.queue = taken.catch(() => undefined);
    return taken.catch(() => {
      void this.end(visit, "browser_gone");
      return null;
    });
  }

  /** `visit.hand`: only while a person has it. */
  async hand(asked: { visit: unknown; events: unknown; back?: unknown }): Promise<VisitHanded> {
    const events = readHands(asked.events);
    this.sweep();
    const visit = typeof asked.visit === "string" ? this.live.get(asked.visit) : undefined;
    if (!visit?.page) return { gone: true };
    const { page } = visit;
    return this.inTurn(visit, async () => {
      if (visit.end) return { gone: true };
      if (visit.held?.by !== "person") throw new RunnerError("bad_request", "Nobody has control of that Visit");
      try {
        const { kept } = await page.takeHands(events, asked.back === true);
        return { did: true, ...(kept ? { kept } : {}) };
      } catch (error) {
        if (!(error instanceof VisitOver)) throw error;
        void this.end(visit, "browser_gone");
        return { gone: true };
      }
    });
  }

  /** `visit.drive`: only while an agent has it. */
  async drive(asked: { visit: unknown; drive: unknown }): Promise<VisitDriven> {
    const drive = readVisitDrive(asked.drive);
    if (typeof asked.visit !== "string" || !drive)
      throw new RunnerError("bad_request", "No agent does that in a Visit");
    this.sweep();
    const visit = this.live.get(asked.visit);
    if (!visit?.page) return this.endedAs(asked.visit);
    const { page } = visit;
    if (visit.held?.by !== "agent") throw new RunnerError("bad_request", "No agent has that Visit");
    // At once, as `do` does.
    const secret = drive.does === "secret" ? this.unseal(visit, drive) : null;
    secret?.catch(() => {});
    return this.inTurn(visit, async () => {
      if (visit.end) return this.endedAs(visit.id);
      if (visit.held?.by !== "agent") throw new RunnerError("bad_request", "No agent has that Visit");
      try {
        return await page.drive(drive, await secret);
      } catch (error) {
        if (!(error instanceof VisitOver)) throw error;
        void this.end(visit, "browser_gone");
        return this.endedAs(visit.id);
      }
    });
  }
  private endedAs(id: string): VisitDriven {
    const { reason } = this.ended.held(id) as { reason?: VisitEnd };
    return { gone: true, ...(reason ? { reason } : {}) };
  }

  /** `visit.send`: one of its files goes to the server, or only goes. */
  async send(asked: { visit: unknown; file: unknown; to?: unknown }): Promise<{ sent: boolean }> {
    const to = asked.to === undefined ? null : readVisitFileTo(asked.to);
    if (asked.to !== undefined && !to) throw new RunnerError("bad_request", "That is no place for a Visit's file");
    const visit = typeof asked.visit === "string" ? this.live.get(asked.visit) : undefined;
    if (!visit) return { sent: false };
    return this.inTurn(visit, async () => {
      const sent = to !== null && !visit.end && (await visit.files.send(asked.file, to, visit.over.signal));
      if (!to) await visit.files.clear();
      return { sent };
    });
  }

  /**
   * `visit.key`: for one value that is typed in this Visit or, with its `app`, for the certificate it is about to open with.
   * Its other half stays in this process's memory.
   */
  async keyFor(asked: { visit: unknown; app?: unknown }): Promise<MachineReplies["visit.key"]> {
    if (asked.app !== undefined) {
      if (!this.opts.certificates) throw new RunnerError("unsupported", NO_CERTIFICATES);
      return { vaultKey: await this.vault.issueKey(visitIds({ ...asked }).visit) };
    }
    const visit = typeof asked.visit === "string" ? this.live.get(asked.visit) : undefined;
    if (!visit?.page) throw new RunnerError("not_found", "That Visit isn't open here");
    return { vaultKey: await this.vault.issueKey(visit.id) };
  }
  private unseal(visit: OpenVisit, { keyId, hosts, box }: Pick<VisitSecretCommand, "keyId" | "hosts" | "box">) {
    return this.opened(visit, { keyId, box }, visitSecretAad({ keyId, visit: visit.id, hosts }));
  }
  private async opened(
    { id }: OpenVisit,
    { keyId, box }: Pick<VisitSecretCommand, "keyId" | "box">,
    aad: string,
  ): Promise<string> {
    const key = this.vault.takeKey(id, keyId);
    const value = key && (await openSecret(key, box, aad).catch(() => null));
    if (!value) throw new RunnerError("bad_request", "The key that value was sealed to is gone, or was another's");
    return value;
  }

  /** `visit.close`: answered once its browser and its profile are gone. */
  async close(id: unknown): Promise<{ closed: boolean }> {
    const visit = typeof id === "string" ? this.live.get(id) : undefined;
    if (!visit) return { closed: false };
    await this.end(visit, "closed");
    return { closed: true };
  }

  /** An agent or a person needs the place of one. */
  giveWay(): boolean {
    const visit = firstToGo([...this.live.values()], ({ page }) => page !== undefined);
    if (!visit) return false;
    this.opts.log("a Visit's browser closed: an agent's needed its place");
    void this.end(visit, "made_way");
    return true;
  }

  /** Root's word on one of its app's (`system-visits.ts`). */
  endOne(id: string, reason: VisitEnd) {
    const visit = this.live.get(id);
    if (visit) void this.end(visit, reason);
  }

  private sweep() {
    const now = this.now();
    for (const visit of this.live.values()) {
      const { held, certificate } = visit;
      // The code's time stands still while somebody else has it, for a day at most: the server ends it before that.
      const isOver = held
        ? now - held.at >= APP_HAND_OFF_MS + HAND_OFF_SPARE_MS ||
          (certificate !== undefined && held.by === "nobody" && now - held.since >= APP_HAND_OFF_CERTIFICATE_MS)
        : now - visit.openedAt - visit.awayMs >= APP_VISIT_MS;
      // The key of a certificate is on this computer meanwhile: an agent that thinks for long is no use of it either.
      const idleMs = certificate === undefined ? APP_VISIT_IDLE_MS : APP_VISIT_CERTIFICATE_IDLE_MS;
      const waits = held && (held.by === "nobody" || (held.by === "agent" && certificate === undefined));
      if (isOver) void this.end(visit, "time");
      else if (!waits && visit.asked === 0 && visit.page && now - visit.lastUsed >= idleMs)
        void this.end(visit, "idle");
    }
  }

  /** Its place is free from now on; its Chrome and its folder go right after. */
  private end(visit: OpenVisit, reason: VisitEnd | "closed"): Promise<void> {
    if (visit.end) return Promise.resolve();
    visit.end = reason;
    visit.over.abort();
    this.live.delete(visit.id);
    this.ended.add(visit.id, reason);
    if (visit.isUp) this.opts.onEnd?.(visit.id, reason);
    const stopped = this.stop(visit);
    return visit.isUp ? stopped.then(() => this.release(visit)) : stopped;
  }

  private async release(visit: OpenVisit) {
    if (visit.profile) await this.profiles.free(visit.profile).catch((error: unknown) => this.opts.log(String(error)));
    this.holding.delete(visit);
    visit.released.resolve();
  }

  // ── The profiles apps come back to (ADR 0411 §7) ───────────────────────────

  async listProfiles(app: unknown): Promise<{ profiles: VisitProfile[] }> {
    await this.ready;
    return { profiles: this.profiles.listed(String(app)) };
  }

  async deleteProfile({ app, key, id }: Record<string, unknown>): Promise<{ deleted: boolean }> {
    await this.ready;
    const its = this.profiles.find(String(app), typeof key === "string" ? { key } : { id: String(id) });
    if (its) await this.drop(its);
    return { deleted: its !== undefined };
  }

  /** The app is gone from here, and whatever it has open. */
  async forget(app: unknown): Promise<{ forgotten: true }> {
    await this.ready;
    await Promise.all([...this.holding].filter((one) => one.app === app).map((visit) => this.finish(visit)));
    await Promise.all(this.profiles.of(String(app)).map((one) => this.drop(one)));
    return { forgotten: true };
  }

  private drop(profile: KeptProfile) {
    const open = [...this.holding].filter((visit) => visit.profile?.id === profile.id);
    return this.profiles.delete(profile, Promise.all(open.map((visit) => this.finish(visit))));
  }
  /** Ends it, and answers once its browser is gone, though it was opening. */
  private finish(visit: OpenVisit) {
    void this.end(visit, "browser_gone");
    return visit.released.promise;
  }

  private async stop({ page, chrome, folder, profile, files, certificate }: OpenVisit) {
    if (profile && page) await page.quit(path.join(folder, SESSION));
    page?.close();
    if (chrome) await this.opts.browsers.stopVisitChrome(chrome);
    if (certificate !== undefined) {
      await this.opts.certificates?.drop(certificate);
      // The rules that named it go from a profile that stays.
      if (profile) prepareProfile(path.join(folder, "profile"), undefined, undefined, { certificate: null });
    }
    for (const one of profile ? [files.folder] : [files.folder, folder])
      await rm(one, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error: unknown) =>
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
    // One that was opening too: a certificate may still have been on its way into a folder.
    await Promise.all([...this.holding].map((visit) => visit.released.promise));
  }
}
