/**
 * What the server does of an app's Visits (ADR 0411): a browser opened on the app's computer for a Step of its, each command
 * sent there once the Visit may still have it, and every browser closed whose Visit is over. The computer's runner holds a
 * Visit to its verbs, its sites and its limits by itself (`apps/server/runner/visits.ts`).
 */
import {
  APP_HAND_OFF_AWAY_MS,
  APP_HAND_OFF_LOOK_MS,
  APP_VISIT_CERTIFICATE_BYTES,
  APP_VISIT_CERTIFICATE_IDLE_MS,
  APP_VISIT_IDLE_MS,
  APP_VISIT_MS,
  APP_VISIT_SECRET_LEAST,
  APP_VISIT_WAIT_MS,
  type AppFailure,
  AppRefusal,
  type MachineOp,
  type MachineReplies,
  type MachineRequest,
  type PubSub,
  readVisitFile,
  VISIT_ENDS,
  VISIT_HANDS_PROTOCOL,
  type VisitCertificate,
  type VisitCommand,
  type VisitHolder,
  type VisitRefusal,
  type VisitTarget,
  type VisitValue,
} from "@agenteschat/adapters";
import { sealSecret, visitCertificateAad, visitSecretAad } from "@agenteschat/adapters/secret-box";
import {
  and,
  type Database,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { UUID } from "../../authority";
import { type MachineCaller, MachineRequestError, requestTimeoutMs } from "../../machine-hub";
import { MachineOfflineError } from "../../machines";
import { requireKey } from "../accounts/held";
import { notLent } from "../accounts/own";
import type { AccountsAsking, AppAccounts, DeclaredAccounts } from "../accounts/service";
import { NotTaken, weighPath } from "../app-files/path";
import { type AppFileDeps, doneBefore, oneFileIsAtMost } from "../app-files/records";
import type { AppRef } from "../database";
import { refusal, superseded } from "../database/answers";
import { appItself } from "../database/records";
import { type AskingStep, writeOf } from "../executions/ask";
import { type GiveOver, giveInTest, givenBefore, giveOver } from "../hand-offs/give";
import { handOffs, letWait, mayComeSql, stillAsksSql } from "../hand-offs/state";
import { actsSql, pauseReason, stateColumns, stateOf } from "../standing";
import { requireApproved } from "../tests/reach";
import { addUse, dayOf } from "../usage/store";
import { approvedBrowsers, type BrowserNeed, sitesOf } from "./approved";
import { switchedOffSql, whyNoApps } from "./bind";
import { type AgentPages, createAgentPages } from "./by-agent";
import { packedFor, shownTo, showsCertificate } from "./certificates";
import { ComputerAway, type NoBrowserWhy, whyNothing } from "./computer";
import { lendFile, mostFor, takeFile, type VisitMake } from "./files";
import { createProfileRemovals, oweRemoval, profileDigest } from "./profiles";
import {
  browsers,
  endVisits,
  isApprovedSql,
  isIdle,
  isRestingSql,
  outOfTime,
  type VisitEnding,
  type VisitRow,
  visits,
} from "./state";

const { machines, organizations, workspaceAppExecutions, workspaceAppExecutionWork: work, workspaceApps } = schema;

/** With the store of the apps' files, which what a page downloads becomes. */
export interface AppVisitsDeps extends Pick<AppFileDeps, "blobs" | "appDatabases"> {
  db: Database;
  machines: Pick<MachineCaller, "call">;
  /** Null, or left out: this server keeps no App accounts, and types nothing of one. */
  accounts?: Pick<AppAccounts, "toType" | "toShow" | "noteUse"> | null;
  /** Tells whoever looks at a channel of the card posted there, and the workers of what is in the outbox. */
  pubsub?: PubSub;
  wake?: () => void;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
  /** How long until a full computer is asked again. For a test. */
  againMs?: number;
}

/** The try of a Step that asks, what its Version declares, and how long it has. */
export interface VisitAsking extends AccountsAsking {
  step: AskingStep;
  browsers: readonly BrowserNeed[];
  /** When the call is cut off. */
  endsAt: number;
  over?: AbortSignal;
}

export interface VisitOptions {
  /** The app's own key of the browser profile it comes back to. Left out: a new one, which goes with the Visit. */
  profile?: string;
  /**
   * The account whose fields the platform types in it, and whose certificate its browser shows, as `ctx.accounts` takes it:
   * `key` for which of a collection, `person` for whose own it is.
   */
  account?: string;
  key?: string;
  person?: string;
}

export interface AppVisits {
  open(app: AppRef, asking: VisitAsking, need: string, options?: VisitOptions): Promise<string>;
  /** Takes up one that a Step kept. */
  resume(app: AppRef, asking: VisitAsking, need: string, handle: string): Promise<string>;
  do(app: AppRef, asking: VisitAsking, visit: string, command: VisitCommand): Promise<VisitValue>;
  /** Has the computer type a field of the Visit's account: sealed there, and masked in all the Visit answers from then on. */
  fillSecret(app: AppRef, asking: VisitAsking, visit: string, target: VisitTarget, field: string): Promise<void>;
  /**
   * Has the computer make a file, a picture of the page or what its site sends, and keeps it among the app's: as JSON, and
   * the same one however often its Step is tried. `nth`: which one of these the Step asks for.
   */
  makeFile(
    app: AppRef,
    asking: VisitAsking,
    visit: string,
    asked: { make: VisitMake; path?: string; nth: number },
  ): Promise<string>;
  /** Puts one of the app's files in a field of the page. */
  upload(app: AppRef, asking: VisitAsking, visit: string, target: VisitTarget, path: string): Promise<void>;
  /** Deletes a browser profile by the app's key. Its computer away, it goes once that is back. */
  deleteProfile(app: AppRef, key: string): Promise<void>;
  keep(app: AppRef, asking: VisitAsking, visit: string): Promise<void>;
  close(app: AppRef, asking: VisitAsking, visit: string): Promise<void>;
  /**
   * Leaves its page to a person (ADR 0411 §10), once for each time a Step asks: the browser waits for them, kept, and the code
   * has it no more until they are done. Answers what a body waits for, as JSON.
   */
  handTo(
    app: AppRef,
    asking: VisitAsking,
    visit: string,
    asked: { to: GiveOver["to"]; doing: string; nth: number },
  ): Promise<string>;
  /** The try of a Step is over: whatever it didn't keep closes. */
  stepOver(app: AppRef, step: AskingStep): Promise<void>;
  /**
   * Leaves a kept page to an agent with the work that `give` gives it, which leaves it in its own transaction where somebody
   * takes the work. Answers what `give` does.
   */
  lend(app: AppRef, step: AskingStep, visit: string, give: (page: LentPage) => Promise<string>): Promise<string>;
  /**
   * The same of the page that a Step failed on, with a picture of it as an App file where one could be made. Null: this try has
   * none open.
   */
  lendFailed(
    app: AppRef,
    asking: VisitAsking,
    give: (page: LentPage, picture: { path: string; name: string } | null) => Promise<string>,
  ): Promise<{ assignment: string; visit: string } | null>;
  /** The pages that agents have now, for their tools. */
  agents: AgentPages;
  /** Ends the ones nothing holds or allows any more, and has their computers close them. */
  tick(): Promise<void>;
  /** Once every close under way was answered. For a test. */
  settled(): Promise<void>;
}

/** A kept page on its way to an agent. Throws where it is no more what it was. */
export interface LentPage {
  visit: string;
  leave(tx: Transaction, now: Date): Promise<void>;
}

const noBrowser = (reason?: NoBrowserWhy) =>
  reason === "offline" ? new ComputerAway() : refusal("no_browser", { ...(reason ? { reason } : {}), retryable: true });
const expired = (row?: Pick<VisitRow, "ending">) => {
  const ending = row?.ending;
  const says = ending && ending !== "closed" && ending !== "step_ended";
  return refusal("visit_expired", says ? { reason: ending } : {});
};

/** Somebody else has the browser: the code waits for that to end. */
const handedOver = () => refusal("no_browser", { reason: "handed_over" });

/** The page may be another by the next time. */
const RETRYABLE = new Set<VisitRefusal["code"]>(["navigation_stalled", "element_not_found"]);
const refusedBy = ({ code, what, reason, seconds }: VisitRefusal): AppRefusal => {
  const more: Partial<AppFailure> = { what, reason, seconds, retryable: RETRYABLE.has(code) };
  return refusal(code, more);
};

const holderOf = ({ held }: Pick<VisitRow, "held">): VisitHolder =>
  held === null ? "code" : held === "waiting" ? "nobody" : held;

const AGAIN_MS = 3000;
/** Left of a Step's time once a browser was waited for in vain, for its code to hear so. */
const HEARD_MS = 5000;
/** A computer that didn't answer by then has closed it by its own limits. */
const TOLD_FOR_MS = APP_VISIT_MS + APP_VISIT_IDLE_MS;
const AT_ONCE = 200;

export function createAppVisits({
  db,
  machines: hub,
  accounts,
  blobs,
  appDatabases,
  pubsub,
  wake,
  log,
  now = () => new Date(),
  againMs = AGAIN_MS,
}: AppVisitsDeps): AppVisits {
  const files: AppFileDeps = { db, blobs, appDatabases, now };
  const closing = new Map<string, Promise<void>>();
  /** When this server last asked whether the browser of one that waits is there still. */
  const lookedAt = new Map<string, number>();
  const removals = createProfileRemovals({ db, machines: hub, log });

  /** Has the computer close the browser of one that ended. Away, it is told by a later tick. */
  function closeThere({ id, machineId }: Pick<VisitRow, "id" | "machineId">) {
    if (closing.has(id)) return;
    const done = hub
      .call(machineId, { op: "visit.close", visit: id })
      .then(async () => void (await db.update(visits).set({ isThere: false }).where(eq(visits.id, id))))
      .catch((error: unknown) => {
        if (!(error instanceof MachineOfflineError))
          log?.warn("a Visit's browser wasn't closed yet", { visit: id, error: String(error) });
      })
      .finally(() => closing.delete(id));
    closing.set(id, done);
  }
  async function end(which: SQL | undefined, ending: VisitEnding) {
    const ended = await db.transaction((tx) => endVisits(tx, which, ending, now()));
    for (const one of ended) closeThere(one);
  }

  const itsApp = sql`exists (select 1 from workspace_apps join organizations on organizations.id = workspace_apps.org_id
    where workspace_apps.id = ${visits.appId} and ${actsSql()})`;
  const isOpen = isNull(visits.endedAt);
  const isMine = (app: AppRef, { step, claim }: AskingStep, id: string) =>
    and(eq(visits.id, id), eq(visits.appId, app.id), eq(visits.stepId, step), eq(visits.claim, claim));

  /** Why this try of a Step may do nothing more in a browser, thrown. */
  async function requireActing(app: AppRef, { step, claim }: AskingStep): Promise<void> {
    const [found] = await db
      .select({ ...stateColumns(), claim: work.claim })
      .from(workspaceApps)
      .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
      .leftJoin(work, eq(work.id, step))
      .where(eq(workspaceApps.id, app.id));
    const pause = found && pauseReason(stateOf(found));
    if (pause) throw refusal("paused", { reason: pause });
    if (found?.claim !== claim) throw superseded();
  }
  const idOf = (id: string) => {
    if (!UUID.test(id)) throw expired();
    return id;
  };
  const rowOf = async (app: AppRef, id: string) =>
    (
      await db
        .select()
        .from(visits)
        .where(and(eq(visits.id, id), eq(visits.appId, app.id)))
    )[0];

  async function stepOver(app: AppRef, { step, claim }: AskingStep) {
    const its = and(eq(visits.appId, app.id), eq(visits.stepId, step), eq(visits.claim, claim));
    await end(and(its, eq(visits.kept, false)), "step_ended");
  }

  /** Where a Need's browser opens, and what it may open there. */
  async function placeFor(app: AppRef, { browsers: declared }: VisitAsking, need: string) {
    await requireApproved(db, app, "need", need);
    const asked = declared.find((one) => one.need === need);
    const approved = asked && (await approvedBrowsers(db, appItself(app).id)).find((one) => one.need === need);
    const sites = approved ? sitesOf(asked, approved.sites) : [];
    if (!approved || sites.length === 0) throw refusal("not_bound", { what: need });
    const [machine] = await db.select().from(machines).where(eq(machines.id, approved.machineId));
    const why = machine ? whyNoApps(machine) : "offline";
    if (why) throw noBrowser(why);
    return { machine: machine as typeof machines.$inferSelect, sites, certificates: approved.certificates };
  }

  /** What its browser shows of the account it opens with. Null: nothing, for the account has no certificate for its sites. */
  async function certificateFor(
    app: AppRef,
    asking: VisitAsking,
    { machine, sites, certificates }: Awaited<ReturnType<typeof placeFor>>,
    { need, ...its }: { need: string; account: string; key?: string; person?: string },
  ) {
    const { account } = its;
    if (!showsCertificate(asking.accounts[account] as DeclaredAccounts[string], sites)) return null;
    if (!certificates.includes(account)) throw refusal("not_bound", { what: need });
    const why = whyNoApps(machine, { toShow: true });
    if (why) throw noBrowser(why);
    if (!accounts) throw refusal("unreachable", { reason: "server", retryable: true });
    const { id, kept, hosts: goesTo } = await accounts.toShow(app, asking, its);
    const hosts = shownTo(goesTo, sites);
    // Whoever's own it is, or whoever approved the account, let it go to other addresses alone.
    if (hosts.length === 0)
      throw its.person === undefined ? refusal("not_bound", { what: account }) : refusal("not_lent", notLent(account));
    const file = await packedFor(app.orgId, kept);
    if (!file) {
      log?.warn("a certificate wasn't packed for a Visit: is openssl installed?", { app: app.id });
      throw refusal("unreachable", { reason: "server", retryable: true });
    }
    return { id, hosts, json: JSON.stringify(file) };
  }

  /** The certificate as one `visit.open` takes it: sealed to a key that is good for that one. */
  async function sealedFor(
    app: AppRef,
    { visit, machineId, hosts, json }: { visit: string; machineId: string; hosts: string[]; json: string },
  ): Promise<VisitCertificate> {
    const { vaultKey } = await hub.call(machineId, { op: "visit.key", visit, app: app.id });
    const { keyId, publicKey } = vaultKey;
    const aad = visitCertificateAad({ keyId, visit, hosts });
    return { hosts, keyId, box: await sealSecret(publicKey, json, aad, APP_VISIT_CERTIFICATE_BYTES) };
  }

  /** The row of an open Visit this try holds, with the command it is about to do counted. */
  async function takeUp(app: AppRef, { step }: VisitAsking, id: string, more = 1): Promise<VisitRow> {
    const [row] = await db
      .update(visits)
      .set({ usedAt: now(), commands: sql`${visits.commands} + ${more}` })
      .where(and(isMine(app, step, id), isOpen, isNull(visits.held), isApprovedSql(), itsApp))
      .returning();
    if (row) return row;
    await requireActing(app, step);
    const [has] = await db
      .select()
      .from(visits)
      .where(isMine(app, step, id));
    if (has?.held && !has.endedAt) throw handedOver();
    throw expired(has && has.endedAt === null ? { ending: "taken_back" } : has);
  }

  /** What an open Visit's computer didn't answer to, thrown. */
  async function unheard(id: string, what: string, error: unknown): Promise<never> {
    const why = whyNothing(error);
    if (why === "switched_off") await end(eq(visits.id, id), "switched_off");
    if (why) throw noBrowser(why);
    log?.warn("a Visit's command had no answer", { visit: id, verb: what, error: String(error) });
    // Whether the page did it nobody knows.
    throw refusal("unreachable", { reason: "computer" });
  }

  /** Has its computer keep the browser for `by`. One that isn't there any more ends here, and throws. */
  async function hold({ id, machineId }: VisitRow, by: VisitHolder) {
    const answer = await hub
      .call(machineId, { op: "visit.hold", visit: id, by })
      .catch((error: unknown) => unheard(id, "hold", error));
    if (answer.held) return;
    const why = VISIT_ENDS.find((one) => one === answer.reason) ?? "browser_gone";
    await end(eq(visits.id, id), why);
    throw expired({ ending: why });
  }

  /** A runner that hands a page over: an older one opens Visits, and keeps each for the code alone. */
  async function requireHands(machineId: string) {
    const [machine] = await db.select().from(machines).where(eq(machines.id, machineId));
    if (!machine || machine.protocol < VISIT_HANDS_PROTOCOL) throw noBrowser("old_runner");
  }

  /** Has the computer keep it for whoever has it by now, also where that changed as it was told. Null: it is over. */
  async function tellHolder(row: VisitRow): Promise<VisitRow | null> {
    for (let one = row; ; ) {
      const by = holderOf(one);
      const answer = await hub.call(one.machineId, { op: "visit.hold", visit: one.id, by });
      if (!answer.held) {
        await end(eq(visits.id, one.id), VISIT_ENDS.find((why) => why === answer.reason) ?? "browser_gone");
        return null;
      }
      const [now] = await db.select().from(visits).where(eq(visits.id, one.id));
      if (!now || now.endedAt) return null;
      if (holderOf(now) === by) return now;
      one = now;
    }
  }

  /** The ones that somebody else has: whether they are there still, and whether whoever has control went away. */
  async function lookAfterHeld(at: Date) {
    const asksNobody = sql`exists (select 1 from ${handOffs} h where h.visit_id = ${visits.id}
      and h.state in ('waiting', 'held') and not ${stillAsksSql})`;
    await end(and(isOpen, asksNobody), "taken_back");
    const since = new Date(at.getTime() - APP_HAND_OFF_AWAY_MS);
    const left = await db.transaction(async (tx) => {
      const wentAway = and(
        eq(handOffs.state, "held"),
        or(lt(handOffs.seenAt, since), sql`not ${mayComeSql(sql`${handOffs.controllerUserId}`)}`),
      );
      const rows = await tx
        .select({ handOff: handOffs })
        .from(visits)
        .innerJoin(handOffs, eq(handOffs.visitId, visits.id))
        .where(and(isOpen, wentAway))
        .orderBy(visits.id)
        .for("update", { skipLocked: true });
      const gone = rows.map(({ handOff }) => handOff);
      await letWait(tx, gone);
      return gone.map(({ visitId }) => visitId);
    });
    if (left.length > 0) wake?.();
    const held = await db
      .select()
      .from(visits)
      .where(and(isOpen, isNotNull(visits.held)));
    for (const id of lookedAt.keys()) if (!held.some((one) => one.id === id)) lookedAt.delete(id);
    for (const one of held) {
      const isDue = (lookedAt.get(one.id) ?? 0) + APP_HAND_OFF_LOOK_MS <= at.getTime();
      if (!isDue && !left.includes(one.id)) continue;
      lookedAt.set(one.id, at.getTime());
      // Away, or its runner starting: it is asked again, and its own time runs out if it stays away.
      await tellHolder(one).catch(() => null);
    }
  }

  /** Its idle time runs from here, as its computer counts it. */
  const used = (id: string) =>
    db
      .update(visits)
      .set({ usedAt: now() })
      .where(and(eq(visits.id, id), isOpen));

  /** Asks its computer. One that shows a certificate has less time with nobody at it than a request may take. */
  async function askThere<Op extends MachineOp>(
    { id, machineId, certificateAccountId }: VisitRow,
    request: Extract<MachineRequest, { op: Op }>,
  ): Promise<MachineReplies[Op]> {
    const longest = requestTimeoutMs(request);
    if (certificateAccountId !== null && longest > APP_VISIT_CERTIFICATE_IDLE_MS)
      await db
        .update(visits)
        .set({ usedAt: new Date(now().getTime() + longest) })
        .where(and(eq(visits.id, id), isOpen));
    return hub.call<Op>(machineId, request);
  }

  /** Has the computer do one, and hears what it came to. */
  async function send(row: VisitRow, command: VisitCommand): Promise<VisitValue> {
    const { id } = row;
    const answer = await askThere(row, { op: "visit.do", visit: id, command }).catch((error: unknown) =>
      unheard(id, command.verb, error),
    );
    await used(id);
    if ("value" in answer) return answer.value;
    const { refused } = answer;
    if (refused.code === "visit_expired") {
      const why = VISIT_ENDS.find((one) => one === refused.reason);
      await end(eq(visits.id, id), why ?? "browser_gone");
    }
    throw refusedBy(refused);
  }

  const makeFile: AppVisits["makeFile"] = async (app, asking, visit, { make, path, nth }) => {
    const { verb } = make;
    const at = path === undefined ? null : weighPath(path);
    const once = writeOf(asking.step, ["visits", verb, at], nth);
    // The page that made it is another by now, and it isn't pressed again.
    const before = await doneBefore(files, once);
    if (before !== null) return before;
    const row = await takeUp(app, asking, idOf(visit));
    const { id, machineId } = row;
    const most = await mostFor(files, app);
    const answer = await send(row, { ...make, most }).catch((error: unknown) => {
      const isTooLarge = error instanceof AppRefusal && error.failure.code === "message_too_large";
      throw isTooLarge ? oneFileIsAtMost(most) : error;
    });
    const made = readVisitFile(answer);
    if (!made) return unheard(id, verb, new Error("it answered with no file"));
    const asked = { op: "visit.send" as const, visit: id, file: made.file };
    let isAsked = false;
    try {
      return await takeFile(files, app, row, { made, verb, path: at, once }, async (to) => {
        isAsked = true;
        const { sent } = await askThere(row, { ...asked, to }).catch(async (error: unknown) => {
          // It ended with its file on the way.
          const now = await rowOf(app, id);
          if (now?.endedAt) throw expired(now);
          return unheard(id, verb, error);
        });
        await used(id);
        return sent;
      });
    } finally {
      // Refused before any of it moved, or nothing to move: the computer lets go of it.
      if (!isAsked) await hub.call(machineId, asked).catch(() => {});
    }
  };

  const lend: AppVisits["lend"] = async (app, step, visit, give) => {
    const its = and(
      ...[eq(visits.id, idOf(visit)), eq(visits.appId, app.id), eq(visits.kept, true), isOpen, isNull(visits.held)],
      ...[isApprovedSql(), itsApp, or(isRestingSql, eq(visits.claim, step.claim))],
    );
    const [row] = await db.select().from(visits).where(its);
    if (!row) {
      await requireActing(app, step);
      const has = await rowOf(app, visit);
      throw has?.held && !has.endedAt ? handedOver() : expired(has);
    }
    await requireHands(row.machineId);
    // Before any agent is told of it: from here on it is the runner that keeps it from the code.
    await hold(row, "nobody");
    const leave = async (tx: Transaction, at: Date) => {
      const left = await tx
        .update(visits)
        .set({ held: "waiting", heldAt: at, usedAt: at })
        .where(its)
        .returning({ id: visits.id });
      if (left.length === 0) throw expired();
    };
    try {
      return await give({ visit: row.id, leave });
    } finally {
      // Nobody took the work, or it wasn't given: the page is the code's still.
      const now = await rowOf(app, row.id);
      if (now && !now.endedAt && !now.held) await hold(row, "code").catch(() => {});
    }
  };

  /** The page this try was on last, of those it has open. */
  async function lastOpen(app: AppRef, { step, claim }: AskingStep): Promise<VisitRow | undefined> {
    const its = and(eq(visits.appId, app.id), eq(visits.stepId, step), eq(visits.claim, claim));
    const [row] = await db
      .select()
      .from(visits)
      .where(and(its, isOpen, isNull(visits.held)))
      .orderBy(desc(visits.usedAt))
      .limit(1);
    return row;
  }

  let removing: Promise<void> | null = null;
  const agents = createAgentPages({ db, machines: hub, accounts, end, tellHolder, log, now });

  return {
    async open(app, asking, need, { profile: client, account, key, person } = {}) {
      const { step, over } = asking;
      await requireActing(app, step);
      if (account === undefined && key !== undefined)
        throw new NotTaken("key says which of an account's a browser opens with: open({ account, key })");
      if (account !== undefined) {
        if (!Object.hasOwn(asking.accounts, account)) throw refusal("not_bound", { what: account });
        requireKey(asking.accounts[account] as DeclaredAccounts[string], key);
      }
      const profile = client === undefined ? undefined : profileDigest(app, client);
      const place = await placeFor(app, asking, need);
      const shown =
        account === undefined ? null : await certificateFor(app, asking, place, { need, account, key, person });
      const { sites } = place;
      const machineId = place.machine.id;
      const until = Math.min(now().getTime() + APP_VISIT_WAIT_MS, asking.endsAt - HEARD_MS);
      // Written before the computer hears of it: a server that ends here leaves a row that the next tick closes.
      const [row] = await db
        .insert(visits)
        .values({
          ...{ orgId: app.orgId, appId: app.id, executionId: step.execution, stepId: step.step, claim: step.claim },
          ...{ need, machineId, sites, usedAt: now() },
          ...{ account, accountPerson: person, accountKey: key, certificateAccountId: shown?.id },
        })
        .returning();
      if (!row) throw superseded();
      const { id } = row;
      const drop = () => db.delete(visits).where(eq(visits.id, id));
      for (;;) {
        // What a removal from before still has to take there would take what this one keeps.
        const isClear = await removals.isClear(app, machineId, profile);
        const asked = {
          op: "visit.open" as const,
          visit: id,
          app: app.id,
          sites,
          ...(profile ? { key: profile } : {}),
        };
        const ask = async () => {
          if (!isClear) {
            // Asked all the same whether it is there: one that is away isn't waited for.
            await hub.call(machineId, { op: "visit.profiles", app: app.id });
            return { busy: true as const, why: undefined };
          }
          const certificate = shown && (await sealedFor(app, { visit: id, machineId, ...shown }));
          return hub.call(machineId, { ...asked, ...(certificate ? { certificate } : {}) });
        };
        const answer = await ask().catch(async (error: unknown) => {
          const isRefused = shown && error instanceof MachineRequestError && error.code === "unsupported";
          const why = isRefused ? "no_certificates" : whyNothing(error);
          if (why) await drop();
          // It may have opened with nobody to say so.
          else await end(eq(visits.id, id), "browser_gone");
          if (!why) log?.warn("a Visit's browser didn't open", { visit: id, error: String(error) });
          throw noBrowser(why ?? undefined);
        });
        if ("opened" in answer) break;
        if (now().getTime() + againMs > until || over?.aborted) {
          await drop();
          throw noBrowser(answer.why);
        }
        await new Promise((go) => setTimeout(go, againMs));
        try {
          await requireActing(app, step);
          if ((await rowOf(app, id))?.endedAt !== null) throw refusal("not_bound", { what: need });
        } catch (error) {
          await drop();
          throw error;
        }
      }
      const at = now();
      const isOurs = await db.transaction(async (tx) => {
        const set = { openedAt: at, usedAt: at };
        const it = and(eq(visits.id, id), isOpen);
        if ((await tx.update(visits).set(set).where(it).returning({ id: visits.id })).length === 0) return false;
        // A test's leaves no mark on the app's own.
        const its = and(eq(browsers.appId, app.id), eq(browsers.need, need));
        await tx.update(browsers).set({ openedAt: at }).where(its);
        const day = dayOf(at);
        await addUse(tx, [{ orgId: app.orgId, appId: app.id, day, measure: "visits", word: "", amount: 1 }]);
        return true;
      });
      // It was ended as it opened, and whoever ended it may have asked for its close before there was one.
      if (!isOurs) {
        await closing.get(id);
        await db.update(visits).set({ isThere: true }).where(eq(visits.id, id));
        closeThere({ id, machineId });
        throw expired(await rowOf(app, id));
      }
      // So was the Step, whose end saw no Visit yet to close.
      if (over?.aborted) await stepOver(app, step);
      return id;
    },

    async resume(app, { step, browsers: declared }, need, handle) {
      await requireActing(app, step);
      if (!declared.some((one) => one.need === need)) throw refusal("not_bound", { what: need });
      const id = idOf(handle);
      const [taken] = await db
        .update(visits)
        .set({ executionId: step.execution, stepId: step.step, claim: step.claim, kept: false })
        .where(
          and(
            ...[eq(visits.id, id), eq(visits.appId, app.id), eq(visits.need, need), eq(visits.kept, true)],
            ...[isOpen, isNull(visits.held), isApprovedSql(), or(isRestingSql, eq(visits.claim, step.claim))],
          ),
        )
        .returning();
      if (taken) {
        // Somebody else had it: its computer hears that the code goes on there.
        if (taken.heldMs > 0) await hold(taken, "code");
        return id;
      }
      const row = await rowOf(app, id);
      if (row?.need === need && row.held && !row.endedAt) throw handedOver();
      // Another Step has it: for this one it is none.
      throw expired(row?.need === need ? row : undefined);
    },

    async do(app, asking, visit, command) {
      return send(await takeUp(app, asking, idOf(visit)), command);
    },

    async fillSecret(app, asking, visit, target, field) {
      const row = await takeUp(app, asking, idOf(visit));
      const { id, machineId, account, accountPerson, accountKey } = row;
      if (!account)
        throw new NotTaken("fillSecret types a field of the account the browser was opened with: open({ account })");
      if (!accounts) throw refusal("unreachable", { reason: "server", retryable: true });
      const person = accountPerson ?? undefined;
      const its = await accounts.toType(app, asking, { account, field, person, key: accountKey ?? undefined });
      if (its === "no_such_field") throw new NotTaken(`the account ${account} has no field ${field} with a text in it`);
      const { value, hosts, itemId } = its;
      if ([...value].length < APP_VISIT_SECRET_LEAST)
        throw new NotTaken(
          `what ${account}.${field} holds is shorter than ${APP_VISIT_SECRET_LEAST} characters, too short to be kept out of what the page says`,
        );
      const { vaultKey } = await hub.call(machineId, { op: "visit.key", visit: id }).catch(async (error: unknown) => {
        // Its browser closed by itself: as a command there would hear.
        if (!(error instanceof MachineRequestError && error.code === "not_found"))
          return unheard(id, "fillSecret", error);
        await end(eq(visits.id, id), "browser_gone");
        throw expired({ ending: "browser_gone" });
      });
      const { keyId, publicKey } = vaultKey;
      const box = await sealSecret(publicKey, value, visitSecretAad({ keyId, visit: id, hosts }));
      const host = await send(row, { verb: "fillSecret", target, hosts, keyId, box });
      if (itemId) await accounts.noteUse(app, [itemId], typeof host === "string" ? host : null);
    },

    makeFile,

    async upload(app, asking, visit, target, path) {
      const at = weighPath(path);
      const row = await takeUp(app, asking, idOf(visit));
      const { machineId } = row;
      await lendFile(files, app, { machineId, path: at }, (file) => send(row, { verb: "upload", target, file }));
    },

    async deleteProfile(app, key) {
      const its = eq(browsers.appId, appItself(app).id);
      const has = await db.select({ id: browsers.machineId }).from(browsers).where(its).limit(1);
      for (const { id } of has) {
        const profile = profileDigest(app, key);
        await oweRemoval(db, app, [id], profile);
        await removals.isClear(app, id, profile);
      }
    },

    async keep(app, { step }, visit) {
      const id = idOf(visit);
      const [kept] = await db
        .update(visits)
        .set({ kept: true })
        .where(and(isMine(app, step, id), isOpen))
        .returning({ id: visits.id });
      if (!kept)
        throw expired(
          (
            await db
              .select()
              .from(visits)
              .where(isMine(app, step, id))
          )[0],
        );
    },

    async close(app, { step }, visit) {
      await end(isMine(app, step, idOf(visit)), "closed");
    },

    async handTo(app, asking, visit, { to, doing, nth }) {
      const { step } = asking;
      const whom = "place" in to ? to.place.need : to.person;
      const once = writeOf(step, ["handTo", whom], nth);
      const before = await givenBefore(db, once);
      if (before !== null) return before;
      const row = await takeUp(app, asking, idOf(visit), 0);
      await requireHands(row.machineId);
      const by = asking.caller.person?.id;
      const given = { visit: row.id, to, doing, once, execution: step.execution, by };
      if (app.test) {
        const answer = await giveInTest({ db }, app, given, now());
        closeThere(row);
        wake?.();
        return answer;
      }
      // Before anybody is asked to come: from here on it is the runner that holds it for them.
      await hold(row, "nobody");
      try {
        const answer = await giveOver({ db, pubsub }, app, given, now());
        lookedAt.set(row.id, now().getTime());
        wake?.();
        return answer;
      } catch (error) {
        await hold(row, "code").catch(() => {});
        throw error;
      }
    },

    lend,

    async lendFailed(app, asking, give) {
      const row = await lastOpen(app, asking.step);
      if (!row) return null;
      // Its own each time, as no Step asks for one twice in a moment. Without it the work is given all the same.
      const nth = now().getTime();
      const picture = await makeFile(app, asking, row.id, { make: { verb: "screenshot" }, nth })
        .then((made): { path: string; name: string } => JSON.parse(made))
        .catch((error: unknown) => {
          log?.warn("no picture of the page a Step failed on", { visit: row.id, error: String(error) });
          return null;
        });
      await db
        .update(visits)
        .set({ kept: true })
        .where(and(isMine(app, asking.step, row.id), isOpen));
      try {
        const assignment = await lend(app, asking.step, row.id, (page) => give(page, picture));
        return { assignment, visit: row.id };
      } catch (error) {
        await end(and(eq(visits.id, row.id), isNull(visits.held)), "step_ended");
        throw error;
      }
    },

    agents,

    stepOver,

    async tick() {
      const at = now();
      // Beside the rest: a computer that takes long to answer holds up the closing of no browser.
      removing ??= removals
        .work()
        .catch((error: unknown) => log?.warn("browser profiles weren't removed yet", { error: String(error) }))
        .finally(() => {
          removing = null;
        });
      const switchedOff = sql`exists (select 1 from machines m where m.id = ${visits.machineId} and ${switchedOffSql})`;
      const [some] = await db.select({ id: visits.id }).from(visits).where(eq(visits.isThere, true)).limit(1);
      if (!some) return;
      await end(and(isOpen, sql`not ${isApprovedSql()}`), "taken_back");
      await end(and(isOpen, switchedOff), "switched_off");
      // While a Step holds it a command may be in flight: that one is let end, and the next is refused.
      await end(and(isOpen, isRestingSql, sql`not ${itsApp}`), "stopped");
      await end(and(isOpen, isRestingSql, eq(visits.kept, false)), "step_ended");
      const isDone = sql`exists (select 1 from ${workspaceAppExecutions} e
        where e.id = ${visits.executionId} and (e.ended_at is not null
          or (e.state = 'cancelled' and ${visits.held} is not null)))`;
      await end(and(isOpen, isRestingSql, isDone), "step_ended");
      await end(and(isOpen, outOfTime(at)), "time");
      await end(and(isOpen, isIdle(at)), "idle");
      await lookAfterHeld(at);
      await db
        .update(visits)
        .set({ isThere: false })
        .where(and(eq(visits.isThere, true), lt(visits.endedAt, new Date(at.getTime() - TOLD_FOR_MS))));
      const left = await db
        .select({ id: visits.id, machineId: visits.machineId })
        .from(visits)
        .where(and(eq(visits.isThere, true), isNotNull(visits.endedAt)))
        .limit(AT_ONCE);
      for (const one of left) closeThere(one);
    },

    async settled() {
      await removing;
      while (closing.size > 0) await Promise.all(closing.values());
    },
  };
}
