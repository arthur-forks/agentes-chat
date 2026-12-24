/**
 * Schedules (ADR 0406 §2): an app's code runs at the times its source says, once for each, and once for all that came while
 * nothing could run. Off where there is no App sandbox.
 */
import { APP_FIRING_DAYS, APP_FIRINGS } from "@agenteschat/adapters";
import { and, count, desc, eq, gt, inArray, isNotNull, lt, lte, ne, or } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import type { AppRef } from "../database";
import { actsSql } from "../standing";
import { type AppScheduleAct, type AskingSchedule, changeSchedule } from "./decide";
import { appsWithSlots, takeSlots } from "./due";
import { judgeStarted } from "./judge";
import { appsWithFirings, feedFirings, freeFiringPlaces } from "./line";
import { runFiring } from "./run";
import { type AppScheduleDeps, firings, lookAgain, schedules, workspaceApps } from "./state";

export { APP_SCHEDULE_ACTS, type AppScheduleAct, type AskingSchedule } from "./decide";
export {
  APP_FIRING_OUTCOMES,
  type AppFiringLine,
  type AppFiringOutcome,
  type AppScheduleLine,
  type AppSchedulePage,
  appFirings,
  appSchedulePage,
} from "./read";
export { APP_FIRING_LEFT_WHY, type AppFiringLeftWhy, type AppScheduleDeps } from "./state";

export interface AppSchedules {
  readonly deps: AppScheduleDeps;
  /** The outbox's handler of `FIRING_JOB`. */
  run(job: OutboxJob): Promise<void>;
  /** The app may act again: what it missed is fired for once, and what waited for a try goes on. */
  goOn(app: AppRef): Promise<void>;
  /** A person switches a schedule off or on, or has one go on that the platform paused. */
  change(asking: AskingSchedule, act: AppScheduleAct): Promise<void>;
  /** Every second: the slots whose time came, and the firings to be tried again or that a server left. */
  tick(): Promise<void>;
  /** Every minute: slots missed while an app did nothing, places left behind, firings whose executions came to rest. */
  sweep(): Promise<void>;
  /** Every hour: the record of the firings that are over, down to what is kept of it. */
  prune(): Promise<void>;
}

export function createAppSchedules(deps: AppScheduleDeps): AppSchedules {
  const { db } = deps;
  const clock = () => deps.now?.() ?? new Date();
  const isOn = async () => (await deps.appSandbox.status()).state === "on";
  const goOn = async (app: AppRef) => {
    const its = and(eq(workspaceApps.id, app.id), actsSql());
    const [acts] = await db.select({ id: workspaceApps.id }).from(workspaceApps).where(its);
    if (!acts) return;
    await lookAgain(db, eq(schedules.appId, app.id));
    if (!(await isOn())) return;
    await takeSlots(deps, app, clock());
    await feedFirings(deps, app);
  };
  return {
    deps,
    run: (job) => runFiring(deps, job),
    goOn,
    change: (asking, act) => changeSchedule(deps, goOn, asking, act),
    async tick() {
      const now = clock();
      const slots = await appsWithSlots(deps, now);
      const waiting = await appsWithFirings(deps, now);
      // With no App sandbox a slot is as good as missed: it is taken once that is back.
      if (slots.length + waiting.length === 0 || !(await isOn())) return;
      for (const app of slots) await takeSlots(deps, app, now);
      for (const app of new Map([...slots, ...waiting].map((app) => [app.id, app])).values())
        await feedFirings(deps, app);
    },
    async sweep() {
      const now = clock();
      // A workspace's hold that ends tells nobody.
      await lookAgain(
        db,
        inArray(schedules.appId, db.select({ id: workspaceApps.id }).from(workspaceApps).where(actsSql())),
      );
      await freeFiringPlaces(deps, now);
      await judgeStarted(deps, now);
    },
    async prune() {
      const { scheduleId, endedAt, id } = firings;
      const before = new Date(clock().getTime() - APP_FIRING_DAYS * 24 * 60 * 60_000);
      // One whose executions go on is still to be judged, and they name it.
      const isJudged = or(ne(firings.state, "done"), isNotNull(firings.failed));
      await db.delete(firings).where(and(lt(endedAt, before), isJudged));
      const tooMany = await db
        .select({ scheduleId })
        .from(firings)
        .where(isNotNull(endedAt))
        .groupBy(scheduleId)
        .having(gt(count(), APP_FIRINGS));
      for (const one of tooMany) {
        const its = and(eq(scheduleId, one.scheduleId), isNotNull(endedAt));
        const newest = db.select({ id }).from(firings).where(its).orderBy(desc(id)).offset(APP_FIRINGS).limit(1);
        await db.delete(firings).where(and(its, lte(id, newest), isJudged));
      }
    },
  };
}
