/**
 * The App sandbox under a workspace's suspension (ADR 0414 §3): all app code is killed at once and none starts, on every
 * server, and nothing of what it did is cancelled. Every server gives its engine and its routes this one, so whatever runs
 * an app's code goes through it. A hold and the days before a purge cut nothing here: what runs ends within its own time,
 * and what may start is `standing.ts`'s to say.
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
import { type AppMeter, type AppMeterDeps, createAppMeter, meteredSandbox } from "./usage/meter";
import { keepLooking } from "./while-allowed";

const { organizations } = schema;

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

export function standingSandbox(
  db: Database,
  given: AppSandbox,
  { clock = () => performance.now(), ...counting }: { clock?: () => number } & Omit<AppMeterDeps, "db"> = {},
): StandingSandbox {
  const meter = createAppMeter({ db, ...counting });
  // Past the workspace's standing: what it lets nobody call isn't counted.
  const sandbox = meteredSandbox(given, meter);
  /** What runs from this server, by workspace: its calls and its builds. */
  const running = new Map<string, Set<AbortController>>();
  let endLooking: (() => void) | undefined;
  /** When the App sandbox is told again. It may hold processes that a server which is gone started. */
  let dueAt = 0;

  const suspendedOf = async (which: SQL | undefined): Promise<string[]> =>
    (await db.select({ id: organizations.id }).from(organizations).where(and(suspendedOrg, which))).map(({ id }) => id);

  /** What runs here first: that needs nobody. */
  async function suspend(orgIds: readonly string[]): Promise<boolean> {
    for (const orgId of orgIds) for (const one of running.get(orgId) ?? []) one.abort(new Error("suspended"));
    const isTold = await sandbox.suspend(orgIds);
    if (!isTold) dueAt = 0;
    return isTold;
  }

  /** Another server may have been the one asked, and a call may have passed the look below just before. */
  async function look() {
    const suspended = await suspendedOf(inArray(organizations.id, [...running.keys()]));
    if (suspended.length > 0) await suspend(suspended);
  }

  async function whileOpen<T>(
    orgId: string,
    signal: AbortSignal | undefined,
    stopped: () => T,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const cut = new AbortController();
    const its = running.get(orgId) ?? new Set();
    running.set(orgId, its.add(cut));
    endLooking ??= keepLooking(look);
    try {
      // As it stands now, never as it is remembered.
      if ((await suspendedOf(eq(organizations.id, orgId))).length > 0) return stopped();
      return await run(signal ? AbortSignal.any([signal, cut.signal]) : cut.signal);
    } catch (error) {
      if (cut.signal.aborted) return stopped();
      throw error;
    } finally {
      its.delete(cut);
      if (its.size === 0) running.delete(orgId);
      if (running.size === 0) {
        endLooking?.();
        endLooking = undefined;
      }
    }
  }

  return {
    call: (call) =>
      whileOpen<AppAnswer>(
        call.version.orgId,
        call.signal,
        () => stoppedCall("suspended"),
        (signal) => sandbox.call({ ...call, signal }),
      ),
    build: (build) =>
      whileOpen(build.orgId, build.signal, suspendedBuild, (signal) => sandbox.build({ ...build, signal })),
    retire: (appId, keep) => sandbox.retire(appId, keep),
    used: (kept) => sandbox.used(kept),
    status: () => sandbox.status(),
    suspend,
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
