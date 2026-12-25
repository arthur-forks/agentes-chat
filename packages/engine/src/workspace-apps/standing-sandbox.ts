/**
 * The App sandbox under a workspace's suspension (ADR 0414 §3): all app code is killed at once and none starts, on every
 * server, and nothing of what it did is cancelled. Every server gives its engine and its routes this one, so whatever runs
 * an app's code goes through it. A hold and the days before a purge cut nothing here: what runs ends within its own time,
 * and what may start is `standing.ts`'s to say. An app the operator holds is cut off the same way, alone (§10).
 */
import {
  APP_SUSPENDED_TOLD_EVERY_MS,
  type AppAnswer,
  type AppBuildAnswer,
  type AppSandbox,
  stoppedCall,
} from "@agenteschat/adapters";
import { and, type Database, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { suspendedOrg } from "../standing";
import { heldSql } from "./standing";
import { type AppMeter, type AppMeterDeps, createAppMeter, meteredSandbox } from "./usage/meter";
import { keepLooking } from "./while-allowed";

const { organizations, workspaceApps } = schema;

export interface StandingSandbox extends AppSandbox {
  /** Every second: tells the App sandbox again what was suspended or is held, once it is time to or it couldn't be told. */
  tick(): Promise<void>;
  /** What is counted of the apps that this server calls (ADR 0413 §3): written down by itself, and as this closes. */
  meter: AppMeter;
}

/** What stopped a run, as its caller is told: the workspace's suspension, or the operator's hold of the app alone. */
type Why = "suspended" | "paused";
const stoppedBuild = (reason: Why): AppBuildAnswer => ({
  ok: false,
  error: { code: "unreachable", reason, retryable: true },
});

interface Run {
  orgId: string;
  appId: string;
  cut: AbortController;
  why: Why;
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
  /** Of these, or of every app. They are few, and an index holds them alone. */
  const heldOf = async (appIds?: readonly string[]): Promise<string[]> => {
    const which = appIds && inArray(sql`${workspaceApps.id}::text`, [...new Set(appIds)]);
    return (await db.select({ id: workspaceApps.id }).from(workspaceApps).where(and(heldSql, which))).map(
      ({ id }) => id,
    );
  };

  /** What runs here first: that needs nobody. */
  const cutOff = (why: Why, isTheirs: (run: Run) => boolean) => {
    for (const run of [...running]) {
      if (!isTheirs(run) || run.cut.signal.aborted) continue;
      run.why = why;
      run.cut.abort(new Error(why));
    }
  };

  async function suspend(orgIds: readonly string[]): Promise<boolean> {
    cutOff("suspended", ({ orgId }) => orgIds.includes(orgId));
    const isTold = await sandbox.suspend(orgIds);
    if (!isTold) dueAt = 0;
    return isTold;
  }
  async function endApp(id: string): Promise<boolean> {
    cutOff("paused", ({ appId }) => appId === id);
    const isTold = await sandbox.endApp(id);
    if (!isTold) dueAt = 0;
    return isTold;
  }

  /** Another server may have been the one asked, and a call may have passed the look below just before. */
  async function look() {
    const runs = [...running];
    const suspended = await suspendedOf(inArray(organizations.id, [...new Set(runs.map(({ orgId }) => orgId))]));
    if (suspended.length > 0) await suspend(suspended);
    for (const id of await heldOf(runs.map(({ appId }) => appId))) await endApp(id);
  }

  async function whileOpen<T>(
    { orgId, appId }: { orgId: string; appId: string },
    signal: AbortSignal | undefined,
    stopped: (why: Why) => T,
    call: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const cut = new AbortController();
    const run: Run = { orgId, appId, cut, why: "suspended" };
    running.add(run);
    endLooking ??= keepLooking(look);
    try {
      // As they stand now, never as they are remembered.
      const [suspended, held] = await Promise.all([suspendedOf(eq(organizations.id, orgId)), heldOf([appId])]);
      if (suspended.length > 0) return stopped("suspended");
      if (held.length > 0) return stopped("paused");
      return await call(signal ? AbortSignal.any([signal, cut.signal]) : cut.signal);
    } catch (error) {
      if (cut.signal.aborted) return stopped(run.why);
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
    call: async (call) => {
      const { orgId, appId } = call.version;
      const answer = await whileOpen<AppAnswer>({ orgId, appId }, call.signal, stoppedCall, (signal) =>
        sandbox.call({ ...call, signal }),
      );
      // The App sandbox ended it as another server told it to, and says no more than that.
      const wasEnded = !answer.ok && answer.error.code === "stopping" && answer.error.reason === "suspended";
      return wasEnded && (await heldOf([appId])).length > 0 ? stoppedCall("paused") : answer;
    },
    build: (build) => whileOpen(build, build.signal, stoppedBuild, (signal) => sandbox.build({ ...build, signal })),
    retire: (appId, keep) => sandbox.retire(appId, keep),
    used: (kept) => sandbox.used(kept),
    status: () => sandbox.status(),
    suspend,
    endApp,
    async tick() {
      if (clock() < dueAt) return;
      dueAt = clock() + APP_SUSPENDED_TOLD_EVERY_MS;
      const suspended = await suspendedOf(
        sql`exists (select 1 from workspace_apps a where a.org_id = ${organizations.id})`,
      );
      if (suspended.length > 0) await suspend(suspended);
      for (const id of await heldOf()) await endApp(id);
    },
    meter,
    async close() {
      await sandbox.close();
      await meter.flush();
    },
  };
}
