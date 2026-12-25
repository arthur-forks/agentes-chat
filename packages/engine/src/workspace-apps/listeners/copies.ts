/**
 * The copies that this server process runs (ADR 0407 §3, §6, §7), one for each key whose lease it holds.
 *
 * Every server that has an App sandbox starts copies, whichever comes first, also while two versions of the server share the
 * database: whoever holds a key's lease keeps it, and a process that is to end tells its copies `new_process` and gives them
 * up, so that the others have them within a second or two.
 */
import {
  APP_COPY_STOP_MS,
  APP_LISTENER_APP_STARTS_A_SECOND,
  APP_LISTENER_LEASE_MS,
  APP_LISTENER_MARGIN_MS,
  APP_LISTENER_RENEW_MS,
  APP_LISTENER_STARTS_A_SECOND,
  type AppAnswer,
  type AppCopyStop,
  type AppFailure,
  type AppKillReason,
  AppRefusal,
} from "@agenteschat/adapters";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, sql } from "@agenteschat/db";
import { suspendedOrg } from "../../standing";
import { callAppListener } from "../call";
import type { AppRef } from "../database";
import { tellOfHalted } from "../executions/halted";
import { holdApp } from "../executions/state";
import { isUpdating } from "../migrations";
import { actsSql, isAppHeld, pauseReason, stateColumns, stateOf } from "../standing";
import { pauseKilledApps } from "../states";
import { type AppVersion, testedAs, versionOf } from "../versions";
import type { Mailbox } from "./mailbox";
import { type CopyEnd, endOf, LONGEST_WAIT_MS, settleCopy } from "./settle";
import {
  type AppListenerDeps,
  approvedSql,
  clock,
  type ListenerRow,
  listeners,
  lockCount,
  organizations,
  roomSql,
  wantedSql,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

interface Copy {
  id: string;
  generation: number;
  app: AppRef;
  versionId: string;
  mailbox: Mailbox;
  /** Tells its code to end, with the reason. */
  stop: AbortController;
  /** Ends its call, and with that whatever it asks. */
  cut: AbortController;
  /** When this process last knew that the lease was its own, by a clock nobody sets. */
  renewedAt: number;
  ended: Promise<void>;
}

/** Why a copy is cut off with no word to its code. */
type Cut = "lease" | "workspace_hold" | "paused" | AppKillReason;

/** Keys that one look reads: of servers that are gone, and due. */
const LOOKED_AT = 200;

export interface Copies {
  /** Renews every lease, and cuts off the copies whose lease isn't this process's any more. */
  renew(): Promise<void>;
  /** Tells the copies that are to end, and starts the ones that are due. */
  look(): Promise<void>;
  /** Gives up the keys of servers that are gone. */
  free(): Promise<void>;
  /** This process is to end: its copies have their time to, and no more are started. */
  stop(): Promise<void>;
  /** Once every copy that runs now has ended. */
  settled(): Promise<void>;
  /** As if this process had ended there and then. For a test. */
  vanish(): void;
}

export function createCopies(deps: AppListenerDeps): Copies {
  const { db, listeners: door, appSandbox, appDatabases, log } = deps;
  const { holder } = door;
  const leaseMs = deps.leaseMs ?? APP_LISTENER_LEASE_MS;
  /** Not renewed for so long, a copy is cut off: another server may have its key soon after. */
  const cutMs = leaseMs - Math.min(APP_LISTENER_MARGIN_MS, leaseMs / 4);
  const copies = new Map<string, Copy>();
  let ends = false;
  let gone = false;

  const tell = (copy: Copy, why: AppCopyStop) => {
    copy.mailbox.tell();
    if (!copy.stop.signal.aborted) copy.stop.abort(why);
  };
  const cut = (copy: Copy, why: Cut) => {
    if (!copy.cut.signal.aborted) copy.cut.abort(why);
  };

  // Of its own, whatever else this process waits for: past it another copy may run.
  const watch = setInterval(
    () => {
      const now = performance.now();
      for (const copy of copies.values()) if (now - copy.renewedAt > cutMs) cut(copy, "lease");
    },
    Math.min(500, leaseMs / 20),
  );
  watch.unref();

  /* Starting. */

  /** The keys whose next copy is due, a few of each app. */
  async function due(now: Date) {
    const rows = await db
      .select({ id: listeners.id, appId: listeners.appId, orgId: listeners.orgId })
      .from(listeners)
      .innerJoin(workspaceApps, eq(workspaceApps.id, listeners.appId))
      .where(and(lte(listeners.dueAt, now), isNull(listeners.holder), wantedSql, approvedSql, roomSql, actsSql()))
      .orderBy(asc(listeners.dueAt), asc(listeners.id))
      .limit(LOOKED_AT);
    const ofApp = new Map<string, number>();
    return rows
      .filter(({ appId }) => {
        const nth = (ofApp.get(appId) ?? 0) + 1;
        ofApp.set(appId, nth);
        return nth <= APP_LISTENER_APP_STARTS_A_SECOND;
      })
      .slice(0, APP_LISTENER_STARTS_A_SECOND);
  }

  /** Takes a key's lease. Null: another server did, or it isn't to run any more. */
  const claim = ({ id, appId, orgId }: { id: string; appId: string; orgId: string }) =>
    db.transaction(async (tx) => {
      const held = await holdApp(tx, { id: appId, orgId });
      if (!held || held.pause) return null;
      const [app] = await tx
        .select({ version: workspaceAppVersions, updating: isUpdating, ...stateColumns() })
        .from(workspaceApps)
        .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
        .where(eq(workspaceApps.id, appId));
      if (!app || app.updating) return null;
      await lockCount(tx, orgId);
      const now = await clock(deps, tx);
      const [row] = await tx
        .update(listeners)
        .set({
          ...{ holder, claimedAt: now, leaseUntil: new Date(now.getTime() + leaseMs), versionId: app.version.id },
          ...{ dueAt: null, upAt: null, status: null, restarts: false },
          generation: sql`${listeners.generation} + 1`,
        })
        .where(
          and(
            ...[eq(listeners.id, id), lte(listeners.dueAt, now), isNull(listeners.holder)],
            ...[wantedSql, approvedSql, roomSql],
          ),
        )
        .returning();
      return row ? { row, version: testedAs(versionOf(app.version), appId, id), standing: stateOf(app) } : null;
    });

  function run({ row, version, standing }: NonNullable<Awaited<ReturnType<typeof claim>>>, renewedAt: number) {
    const ref = { id: row.id, generation: row.generation };
    const copy: Copy = {
      ...ref,
      app: { id: row.appId, orgId: row.orgId },
      versionId: version.id,
      mailbox: door.open(ref),
      stop: new AbortController(),
      cut: new AbortController(),
      renewedAt,
      ended: Promise.resolve(),
    };
    copies.set(row.id, copy);
    copy.ended = work(copy, row, version, standing)
      // Its lease runs out by itself: nobody renews it.
      .catch((error) =>
        log?.warn("how a Listener ended wasn't written down", { listenerId: row.id, error: String(error) }),
      )
      .finally(() => copies.get(row.id) === copy && copies.delete(row.id));
  }

  async function work(copy: Copy, row: ListenerRow, version: AppVersion, standing: ReturnType<typeof stateOf>) {
    const refused: AppFailure[] = [];
    let end: CopyEnd;
    try {
      const answer = await callAppListener(deps, version, standing, {
        listener: row.name,
        input: { key: row.key, reason: row.startsFor, attempt: row.endedInARow + 1 },
        copy: { id: copy.id, generation: copy.generation, versionId: copy.versionId },
        stop: copy.stop.signal,
        signal: copy.cut.signal,
        ask: (own) => async (request, whole) => {
          try {
            return await own(request, whole);
          } catch (error) {
            if (error instanceof AppRefusal) refused.push(error.failure);
            throw error;
          }
        },
      });
      end = await ending(copy, answer, refused);
    } catch (error) {
      const why = copy.cut.signal.aborted ? (copy.cut.signal.reason as Cut) : null;
      // The Version's files couldn't be read: the storage's fault, and nothing ran.
      if (!why) log?.warn("a Listener's code couldn't be run", { listenerId: copy.id, error: String(error) });
      end = !why ? { reason: "platform", noRoom: true } : { reason: why === "lease" ? "platform" : why };
    } finally {
      copy.mailbox.end();
    }
    if (!gone) await release(copy, end);
  }

  async function ending(copy: Copy, answer: AppAnswer, refused: AppFailure[]): Promise<CopyEnd> {
    if (answer.logs.length > 0) door.logs.note(copy.app, copy, await clock(deps, db), answer.logs);
    const asks = !answer.ok && answer.error.code === "unreachable" && !answer.error.reason;
    return endOf(answer, refused, asks && (await appSandbox.status()).state === "on", { id: copy.versionId });
  }

  async function release(copy: Copy, end: CopyEnd): Promise<void> {
    const its = and(eq(listeners.id, copy.id), eq(listeners.generation, copy.generation), eq(listeners.holder, holder));
    const halted = await db.transaction(async (tx) => {
      if (!(await holdApp(tx, copy.app))) return false;
      const [row] = await tx.select().from(listeners).where(its).for("update");
      return row ? settleCopy(tx, row, end, await clock(deps, tx)) : false;
    });
    if (halted) await tellOfHalted(deps, copy.app);
    // At once, and not at the next look at the App sandbox: with its copies starting again it is soon killed once more.
    if (end.reason === "memory" || end.reason === "computing") {
      const status = await appSandbox.status();
      if (status.state !== "unreachable")
        await pauseKilledApps(
          deps,
          status.killed.filter(({ appId }) => appId === copy.app.id),
        );
    }
  }

  async function startDue() {
    const now = await clock(deps, db);
    const rows = await due(now);
    if (rows.length === 0 || (appDatabases && appDatabases.status().state !== "on")) return;
    if ((await appSandbox.status()).state !== "on") return;
    for (const one of rows) {
      if (ends) return;
      const from = performance.now();
      const taken = await claim(one);
      if (taken) run(taken, from);
    }
  }

  /* Stopping. */

  /** Why this process's copies are to end now. */
  async function lookAtOwn() {
    if (copies.size === 0) return;
    const rows = await db
      .select({
        ...{ id: listeners.id, generation: listeners.generation, holder: listeners.holder },
        ...{ stoppedBy: listeners.stoppedBy, restarts: listeners.restarts, declared: listeners.declared },
        ...{ haltedAt: listeners.haltedAt, haltedFor: listeners.haltedFor },
        approved: approvedSql,
        live: workspaceApps.liveVersionId,
        suspended: suspendedOrg,
        ...stateColumns(),
      })
      .from(listeners)
      .innerJoin(workspaceApps, eq(workspaceApps.id, listeners.appId))
      .innerJoin(organizations, eq(organizations.id, listeners.orgId))
      .where(inArray(listeners.id, [...copies.keys()]));
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const copy of copies.values()) {
      const row = byId.get(copy.id);
      if (!row || row.generation !== copy.generation || row.holder !== holder) cut(copy, "lease");
      // Killed with no word to its code, as whatever else of the workspace runs (ADR 0407 §7).
      else if (row.suspended) cut(copy, "workspace_hold");
      else if (isAppHeld(stateOf(row))) cut(copy, "paused");
      else if (row.haltedAt) cut(copy, row.haltedFor === "computing" ? "computing" : "memory");
      else {
        const pause = pauseReason(stateOf(row));
        const why: AppCopyStop | null =
          row.stoppedBy ??
          (row.restarts || !row.approved
            ? "person"
            : !row.declared || row.live !== copy.versionId
              ? "new_version"
              : pause === null
                ? null
                : pause === "deleting" || pause === "workspace_hold"
                  ? "workspace_hold"
                  : "paused");
        if (why) tell(copy, why);
      }
    }
  }

  async function renew() {
    const mine = [...copies.values()];
    if (mine.length === 0) return;
    const from = performance.now();
    const at = deps.now ? sql`${deps.now().toISOString()}::timestamptz` : sql`clock_timestamp()`;
    const ids = mine.map(({ id }) => id);
    // By their ids, as whatever else takes several of them.
    const held = db
      .select({ id: listeners.id })
      .from(listeners)
      .where(and(inArray(listeners.id, ids), eq(listeners.holder, holder)))
      .orderBy(listeners.id)
      .for("no key update");
    const rows = await db
      .update(listeners)
      .set({ leaseUntil: sql`${at} + ${leaseMs} * interval '1 millisecond'` })
      .where(inArray(listeners.id, held))
      .returning({ id: listeners.id, generation: listeners.generation });
    const renewed = new Map(rows.map(({ id, generation }) => [id, generation]));
    for (const copy of mine)
      if (renewed.get(copy.id) === copy.generation) copy.renewedAt = from;
      else cut(copy, "lease");
  }

  async function free() {
    const now = await clock(deps, db);
    const past = and(isNotNull(listeners.holder), lte(listeners.leaseUntil, now));
    const apps = await db
      .selectDistinct({ id: listeners.appId, orgId: listeners.orgId })
      .from(listeners)
      .where(past)
      .limit(LOOKED_AT);
    for (const app of apps)
      await db.transaction(async (tx) => {
        if (!(await holdApp(tx, app))) return;
        const rows = await tx
          .select()
          .from(listeners)
          .where(and(eq(listeners.appId, app.id), past))
          .orderBy(listeners.id)
          .for("update", { skipLocked: true });
        for (const row of rows) await settleCopy(tx, row, { reason: "platform" }, now);
      });
    // The clock was set back: nothing waits longer for it than it would have.
    const most = (ms: number) => new Date(now.getTime() + ms);
    await db
      .update(listeners)
      .set({ leaseUntil: most(leaseMs) })
      .where(and(isNotNull(listeners.holder), gt(listeners.leaseUntil, most(leaseMs + APP_LISTENER_RENEW_MS))));
    await db
      .update(listeners)
      .set({ dueAt: most(LONGEST_WAIT_MS) })
      .where(gt(listeners.dueAt, most(LONGEST_WAIT_MS + APP_LISTENER_RENEW_MS)));
  }

  const settled = async () => {
    await Promise.all([...copies.values()].map(({ ended }) => ended));
  };
  return {
    renew,
    free,
    async look() {
      await lookAtOwn();
      if (!ends) await startDue();
    },
    async stop() {
      ends = true;
      // Their time to end is to fit in what is left of the lease.
      await renew().catch((error) => log?.warn("the leases of Listeners weren't renewed", { error: String(error) }));
      for (const copy of copies.values()) tell(copy, "new_process");
      await Promise.race([settled(), Bun.sleep(APP_COPY_STOP_MS + 1000)]);
      clearInterval(watch);
    },
    settled,
    vanish() {
      ends = true;
      gone = true;
      clearInterval(watch);
      for (const copy of copies.values()) cut(copy, "lease");
      copies.clear();
    },
  };
}
