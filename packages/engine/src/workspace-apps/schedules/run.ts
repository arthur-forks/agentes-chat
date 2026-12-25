/**
 * Runs one firing's handler (ADR 0406 §1, §2). What it came to is written in one transaction, by the claim it was taken
 * with, and a server that ends before leaves it to be run again: a slot is a start key for what must not be done twice.
 */
import { APP_HANDLER_WAITS_MS } from "@agenteschat/adapters";
import { and, eq, isNotNull, isNull, type Transaction } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import { callAppSchedule } from "../call";
import type { AppRef } from "../database";
import { tellOfHalted } from "../executions/halted";
import { jobDone } from "../executions/line";
import { holdApp } from "../executions/state";
import { errorOf } from "../failure";
import { executionsOf, NO_PLACE, requireReady, tryHandler } from "../handlers";
import { isUpdating } from "../migrations";
import { pauseReason, stateColumns, stateOf } from "../standing";
import { versionOf } from "../versions";
import { judge } from "./judge";
import { fillFirings } from "./line";
import {
  type AppFiring,
  type AppFiringLeftWhy,
  type AppScheduleDeps,
  firings,
  leaveFirings,
  lockSchedule,
  lookAgain,
  scheduleOf,
  schedules,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

type Taken = NonNullable<Awaited<ReturnType<typeof take>>>;

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take({ db, appDatabases, now }: AppScheduleDeps, firingId: string, jobId: string) {
  const [found] = await db
    .select({
      firing: firings,
      schedule: schedules,
      updating: isUpdating,
      version: workspaceAppVersions,
      ...stateColumns(),
    })
    .from(firings)
    .innerJoin(schedules, eq(schedules.id, firings.scheduleId))
    .innerJoin(workspaceApps, eq(workspaceApps.id, firings.appId))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(firings.id, firingId));
  const its = eq(firings.id, firingId);
  const leave = (write?: (tx: Transaction) => Promise<unknown>) =>
    db.transaction(async (tx) => {
      await write?.(tx);
      await jobDone(tx, jobId);
      return null;
    });
  if (found?.firing.state !== "going" || !found.firing.queuedAt) return leave();
  const { schedule } = found;
  const standing = stateOf(found);
  if (pauseReason(standing) || schedule.pausedAt) return leave((tx) => tx.update(firings).set(NO_PLACE).where(its));
  const version = found.version && versionOf(found.version);
  const why: AppFiringLeftWhy | null = schedule.offAt
    ? "off"
    : !version || !scheduleOf(version.declaration, schedule.name)
      ? "not_declared"
      : null;
  if (why || !version)
    return leave(async (tx) => {
      await leaveFirings(tx, its, why ?? "not_declared", now?.() ?? new Date());
      await lookAgain(tx, eq(schedules.id, schedule.id));
    });
  requireReady(found.updating, appDatabases);
  const [mine] = await db
    .update(firings)
    .set({ claim: crypto.randomUUID() })
    .where(and(its, eq(firings.state, "going"), isNotNull(firings.queuedAt)))
    .returning();
  if (!mine?.claim) return null;
  return { firing: { ...mine, claim: mine.claim }, schedule, version, standing, jobId };
}

const isHeld = ({ firing: { id, claim } }: { firing: AppFiring & { claim: string } }) =>
  and(eq(firings.id, id), eq(firings.claim, claim), eq(firings.state, "going"));

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runFiring(deps: AppScheduleDeps, job: OutboxJob): Promise<void> {
  const { firingId, appId } = job.payload as { firingId: string; appId: string };
  const app = { id: appId, orgId: job.orgId ?? "" };
  const taken = await take(deps, firingId, job.id);
  if (taken) await handle(deps, app, taken);
  await fillFirings(deps, app);
}

async function handle(deps: AppScheduleDeps, app: AppRef, taken: Taken): Promise<void> {
  const { db } = deps;
  const { firing, schedule, version, standing } = taken;
  const tried = await tryHandler(deps, {
    names: { firingId: firing.id },
    isHeld: async () => (await db.select({ id: firings.id }).from(firings).where(isHeld(taken))).length > 0,
    letGo: () => db.update(firings).set({ claim: null }).where(isHeld(taken)),
    call: (signal, ask) =>
      callAppSchedule(deps, version, standing, {
        ...{ schedule: schedule.name, id: firing.id, signal, ask },
        input: { slot: firing.slot.toISOString(), missed: firing.missed },
      }),
  });
  if (!tried) return;
  const { answer, ms, isPaused } = tried;
  const isNews = await db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return false;
    const now = deps.now?.() ?? new Date();
    const its = eq(firings.id, firing.id);
    const locked = await lockSchedule(tx, eq(schedules.id, schedule.id));
    const [held] = await tx
      .select({ started: executionsOf("firing").any })
      .from(firings)
      .where(isHeld(taken))
      .for("update");
    await jobDone(tx, taken.jobId);
    if (!locked || !held) return false;
    if (isPaused) {
      await tx.update(firings).set(NO_PLACE).where(its);
      return false;
    }
    const error = answer.ok ? null : errorOf(answer.error, answer.logs, version);
    const attempts = firing.attempts + (answer.ok ? 0 : 1);
    const wait = answer.ok ? undefined : APP_HANDLER_WAITS_MS[attempts - 1];
    const after = { ...NO_PLACE, ms, error, attempts };
    if (wait !== undefined) {
      await tx
        .update(firings)
        .set({ ...after, dueAt: new Date(now.getTime() + wait) })
        .where(its);
      return false;
    }
    await tx
      .update(firings)
      .set({ ...after, state: answer.ok ? "done" : "failed", dueAt: null, endedAt: now })
      .where(its);
    // What came while nothing could fire is fired for now that this one is over.
    await lookAgain(tx, and(eq(schedules.id, schedule.id), isNull(schedules.pausedAt)));
    if (answer.ok && held.started) return false;
    return judge(tx, locked, firing.id, answer.ok ? "well" : "failed", now);
  });
  if (isNews) await tellOfHalted(deps, app);
}
