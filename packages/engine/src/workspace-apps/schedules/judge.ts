/**
 * What a schedule's firings came to, one after another (ADR 0406 §2): five that failed in a row pause it, and it alone. One
 * that started executions failed if all of them Halted, which shows only once they came to rest.
 */
import { APP_FAILED_IN_A_ROW } from "@agenteschat/adapters";
import { and, eq, isNull, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import type { AppRef } from "../database";
import { enqueueAppChanged } from "../database/changes";
import { tellOfHalted } from "../executions/halted";
import { startedBy } from "../handlers";
import { type AppSchedule, type AppScheduleDeps, firings, lockSchedule, schedules, workspaceApps } from "./state";

/** The caller holds the schedule. True: what its owner is told of it changed. */
export async function judge(
  tx: Transaction,
  schedule: AppSchedule,
  firingId: string,
  came: "well" | "failed",
  now: Date,
): Promise<boolean> {
  const failed = came === "failed";
  await tx.update(firings).set({ failed }).where(eq(firings.id, firingId));
  // Its count starts over as it is switched on again.
  if (schedule.offAt || (!failed && schedule.failedInARow === 0)) return false;
  const failedInARow = failed ? schedule.failedInARow + 1 : 0;
  const pauses = failedInARow >= APP_FAILED_IN_A_ROW && schedule.pausedAt === null;
  await tx
    .update(schedules)
    .set({ failedInARow, failedAt: failed ? now : null, ...(pauses ? { pausedAt: now, dueAt: null } : {}) })
    .where(eq(schedules.id, schedule.id));
  if (!pauses) return true;
  const app: AppRef = { id: schedule.appId, orgId: schedule.orgId };
  const [named] = await tx
    .select({ app: workspaceApps.name, handle: workspaceApps.handle })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, app.id));
  await recordAudit(tx, {
    orgId: app.orgId,
    actor: { type: "system", id: null },
    action: "workspace_app.schedule_paused",
    target: { type: "workspace_app", id: app.id },
    details: { ...named, schedule: schedule.name },
  });
  await enqueueAppChanged(tx, app, { state: true });
  return true;
}

/** Firings looked at in one sweep. What is left comes with the next. */
const AT_A_LOOK = 500;

/** Judges the firings whose executions have all come to rest since. */
export async function judgeStarted(deps: AppScheduleDeps, now: Date): Promise<void> {
  const { db } = deps;
  const its = startedBy("firing");
  const waiting = and(eq(firings.state, "done"), isNull(firings.failed));
  const found = await db
    .select({ id: firings.id, scheduleId: firings.scheduleId, halted: its.halted })
    .from(firings)
    .where(and(waiting, its.rest))
    .orderBy(firings.id)
    .limit(AT_A_LOOK);
  for (const { id, scheduleId, halted } of found) {
    const app = await db.transaction(async (tx) => {
      const schedule = await lockSchedule(tx, eq(schedules.id, scheduleId));
      const [still] = await tx
        .select({ id: firings.id })
        .from(firings)
        .where(and(eq(firings.id, id), waiting));
      if (!schedule || !still || !(await judge(tx, schedule, id, halted ? "failed" : "well", now))) return null;
      return { id: schedule.appId, orgId: schedule.orgId };
    });
    if (app) await tellOfHalted(deps, app);
  }
}
