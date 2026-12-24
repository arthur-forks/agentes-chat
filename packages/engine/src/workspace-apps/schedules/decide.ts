/**
 * What a person decides on an app's schedule (ADR 0406 §2): it is switched off or on, and one that the platform paused goes
 * on. Whoever looks after the app does.
 */
import { and, type Database, eq, isNull, type Transaction } from "@agenteschat/db";
import { ConflictError, NotFoundError } from "../../errors";
import type { AppRef } from "../database";
import { enqueueAppChanged } from "../database/changes";
import { auditManaged, type ManagedApp, onManagedApp } from "../managing";
import type { Asking } from "../requests";
import {
  type AppSchedule,
  type AppScheduleDeps,
  dueOf,
  firings,
  fromNow,
  leaveFirings,
  lockSchedule,
  schedules,
} from "./state";

export const APP_SCHEDULE_ACTS = ["switch_off", "switch_on", "resume"] as const;
export type AppScheduleAct = (typeof APP_SCHEDULE_ACTS)[number];

export interface AskingSchedule extends Asking {
  /** Its name, as the app's code gives it. */
  schedule: string;
}

export const noSchedule = () => new NotFoundError("The app has no such schedule", "workspace_app.no_schedule");
const notDeclared = () =>
  new ConflictError("The app's live version has no such schedule", "workspace_app.schedule_not_live");

/**
 * One that is so already stays as it is. Switched off, it passes over its slots, and whatever kept failing is forgotten.
 * Resumed, it fires once for those it missed. `goOn`: has it fire at once, where it is to.
 */
export async function changeSchedule(
  deps: Pick<AppScheduleDeps, "now"> & { db: Database },
  goOn: (app: AppRef) => Promise<void>,
  asking: AskingSchedule,
  act: AppScheduleAct,
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const app = await onManagedApp(deps.db, asking, { adds: act !== "switch_off" }, async (tx, app) => {
    const schedule = await lockSchedule(tx, and(eq(schedules.appId, app.id), eq(schedules.name, asking.schedule)));
    if (!schedule) throw noSchedule();
    const set = await whatChanges(tx, schedule, act, now);
    if (set) {
      await tx.update(schedules).set(set).where(eq(schedules.id, schedule.id));
      await auditManaged(tx, asking, app, AUDITED[act], { schedule: schedule.name });
      await enqueueAppChanged(tx, app, { state: true });
    }
    return app satisfies ManagedApp;
  });
  if (act !== "switch_off") await goOn(app);
}
const AUDITED: Record<AppScheduleAct, string> = {
  switch_off: "schedule_switched_off",
  switch_on: "schedule_switched_on",
  resume: "schedule_resumed",
};

const ANEW = { pausedAt: null, failedInARow: 0, failedAt: null };

/** Null: it is so already. */
async function whatChanges(
  tx: Transaction,
  schedule: AppSchedule,
  act: AppScheduleAct,
  now: Date,
): Promise<Partial<AppSchedule> | null> {
  const { id, timing, nextAt, offAt, pausedAt } = schedule;
  if (act === "switch_off") {
    if (offAt) return null;
    await leaveFirings(tx, and(eq(firings.scheduleId, id), isNull(firings.claim)), "off", now);
    return { ...ANEW, offAt: now, nextAt: null, dueAt: null };
  }
  if (act === "switch_on")
    return offAt ? { offAt: null, ...fromNow({ ...schedule, ...ANEW, offAt: null }, timing, now) } : null;
  if (!pausedAt) return null;
  if (!timing) throw notDeclared();
  return { ...ANEW, dueAt: nextAt && dueOf(schedule, nextAt) };
}
