/**
 * The App sandbox under a workspace's suspension (ADR 0414 §3): all app code is killed at once and none starts, on every
 * server, and nothing of what it did is cancelled. Every server gives its engine and its routes this one, so whatever runs
 * an app's code goes through it. A hold and the days before a purge cut nothing here: what runs ends within its own time,
 * and what may start is `standing.ts`'s to say. A deleted app is cut off the same way, alone (ADR 0414 §6), but for its
 * own log-out while that has time.
 */
import {
  APP_SUSPENDED_TOLD_EVERY_MS,
  type AppAnswer,
  type AppBuildAnswer,
  type AppCall,
  type AppSandbox,
  stoppedCall,
} from "@agenteschat/adapters";
import { and, type Database, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { suspendedOrg } from "../standing";
import { type AppMeter, type AppMeterDeps, createAppMeter, meteredSandbox } from "./usage/meter";
import { keepLooking } from "./while-allowed";

const { organizations, workspaceApps } = schema;

export interface StandingSandbox extends AppSandbox {
  /** Every second: tells the App sandbox again of the suspended workspaces, once it is time to or it couldn't be told. */
  tick(): Promise<void>;
  /** What is counted of the apps that this server calls (ADR 0413 §3): written down by itself, and as this closes. */
  meter: AppMeter;
}

const suspendedBuild = (): AppBuildAnswer => ({
  ok: false,
  error: { code: "unreachable", reason: "suspended", retryable: true },
});

/** What an app's code runs as one of its accounts changed hands: all that a deleted app still runs, as it logs out. */
export const ACCOUNT_CHANGED = "accounts.";
const isLogOut = ({ kind, name }: AppCall) => kind === "handler" && name.startsWith(ACCOUNT_CHANGED);

interface Run {
  orgId: string;
  appId: string;
  isLogOut: boolean;
  cut: AbortController;
}

export function standingSandbox(
  db: Database,
  given: AppSandbox,
  { clock = () => performance.now(), ...counting }: { clock?: () => number } & Omit<AppMeterDeps, "db"> = {},
): StandingSandbox {
  const meter = createAppMeter({ db, ...counting });
  // Past the workspace's standing: what it lets nobody call isn't counted.
  const sandbox = meteredSandbox(given, meter);
  /** What runs from this server: its calls and its builds. */
  const running = new Set<Run>();
  let endLooking: (() => void) | undefined;
  /** When the App sandbox is told again. It may hold processes that a server which is gone started. */
  let dueAt = 0;

  const suspendedOf = async (which: SQL | undefined): Promise<string[]> =>
    (await db.select({ id: organizations.id }).from(organizations).where(and(suspendedOrg, which))).map(({ id }) => id);

  /** Which of these run for an app that was deleted: one whose row is gone too. */
  async function deletedOf(runs: readonly Run[]): Promise<Run[]> {
    const { id, deletedAt, eraseFrom } = workspaceApps;
    const there = await db
      .select({ id, isDeleted: sql<boolean>`${deletedAt} is not null`, isLeaving: sql<boolean>`${eraseFrom} > now()` })
      .from(workspaceApps)
      .where(inArray(id, [...new Set(runs.map(({ appId }) => appId))]));
    const apps = new Map(there.map((app) => [app.id, app]));
    return runs.filter((run) => {
      const app = apps.get(run.appId);
      return !app || (app.isDeleted && !(run.isLogOut && app.isLeaving));
    });
  }

  /** What runs here first: that needs nobody. */
  const cutOff = (isTheirs: (run: Run) => boolean) => {
    for (const run of [...running]) if (isTheirs(run)) run.cut.abort(new Error("suspended"));
  };

  async function suspend(orgIds: readonly string[]): Promise<boolean> {
    cutOff(({ orgId }) => orgIds.includes(orgId));
    const isTold = await sandbox.suspend(orgIds);
    if (!isTold) dueAt = 0;
    return isTold;
  }

  /** Another server may have been the one asked, and a call may have passed the look below just before. */
  async function look() {
    const suspended = await suspendedOf(inArray(organizations.id, [...new Set([...running].map((run) => run.orgId))]));
    if (suspended.length > 0) await suspend(suspended);
    // Only what this server runs: whoever deleted it has the App sandbox end the rest, and its log-out may run by now.
    const gone = new Set(await deletedOf([...running]));
    cutOff((run) => gone.has(run));
  }

  async function whileOpen<T>(
    which: Omit<Run, "cut">,
    signal: AbortSignal | undefined,
    stopped: () => T,
    call: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const run: Run = { ...which, cut: new AbortController() };
    const { cut } = run;
    running.add(run);
    endLooking ??= keepLooking(look);
    try {
      // As they stand now, never as they are remembered.
      const [suspended, deleted] = await Promise.all([
        suspendedOf(eq(organizations.id, run.orgId)),
        deletedOf([run]),
      ]);
      if (suspended.length > 0 || deleted.length > 0) return stopped();
      return await call(signal ? AbortSignal.any([signal, cut.signal]) : cut.signal);
    } catch (error) {
      if (cut.signal.aborted) return stopped();
      throw error;
    } finally {
      running.delete(run);
      if (running.size === 0) {
        endLooking?.();
        endLooking = undefined;
      }
    }
  }

  return {
    call: (call) =>
      whileOpen<AppAnswer>(
        { orgId: call.version.orgId, appId: call.version.appId, isLogOut: isLogOut(call) },
        call.signal,
        () => stoppedCall("suspended"),
        (signal) => sandbox.call({ ...call, signal }),
      ),
    build: (build) =>
      whileOpen(
        { orgId: build.orgId, appId: build.appId, isLogOut: false },
        build.signal,
        suspendedBuild,
        (signal) => sandbox.build({ ...build, signal }),
      ),
    retire: (appId, keep) => sandbox.retire(appId, keep),
    used: (kept) => sandbox.used(kept),
    status: () => sandbox.status(),
    suspend,
    endApp(id) {
      cutOff(({ appId }) => appId === id);
      return sandbox.endApp(id);
    },
    async tick() {
      if (clock() < dueAt) return;
      dueAt = clock() + APP_SUSPENDED_TOLD_EVERY_MS;
      const suspended = await suspendedOf(
        sql`exists (select 1 from workspace_apps a where a.org_id = ${organizations.id})`,
      );
      if (suspended.length > 0) await suspend(suspended);
    },
    meter,
    async close() {
      await sandbox.close();
      await meter.flush();
    },
  };
}
