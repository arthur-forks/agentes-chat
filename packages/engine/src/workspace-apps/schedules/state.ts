/**
 * What an app's schedules are at work with (ADR 0406 §2), and what changes one as its app does, each within a transaction of
 * its caller's.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`), its schedules by their ids, a firing.
 */
import { APP_SCHEDULE_SPREAD_MS, type AppSandbox, type AppTiming } from "@agenteschat/adapters";
import {
  and,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  schema,
  sql,
  type Transaction,
} from "@agenteschat/db";
import type { AppCallDeps } from "../call";
import type { AppDatabases, AppRef } from "../database";
import { NO_PLACE } from "../handlers";
import type { AppVersion } from "../versions";
import { slotAfter } from "./timing";

export const {
  workspaceAppSchedules: schedules,
  workspaceAppScheduleFirings: firings,
  workspaceAppExecutions: executions,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppScheduleDeps extends Omit<AppCallDeps, "db" | "appSandbox" | "appDatabases"> {
  db: Database;
  appSandbox: Pick<AppSandbox, "call" | "status">;
  /** Null, or left out: this server's database keeps no apps' data. */
  appDatabases?: Pick<AppDatabases, "run" | "status"> | null;
  /** Tells the workers that something new is in the outbox. */
  wake?: () => void;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

export type AppSchedule = typeof schedules.$inferSelect;
export type AppFiring = typeof firings.$inferSelect;

/** Why a firing was given up before its last try. */
export const APP_FIRING_LEFT_WHY = ["off", "not_declared", "restored"] as const;
export type AppFiringLeftWhy = (typeof APP_FIRING_LEFT_WHY)[number];

export const scheduleOf = (
  { schedules }: Pick<AppVersion["declaration"], "schedules">,
  name: string,
): AppTiming | null => (Object.hasOwn(schedules, name) ? (schedules[name] ?? null) : null);

/** A schedule that a Version starts, or has fire at other times than now. */
export interface AppScheduleStart {
  schedule: string;
  timing: AppTiming;
  /** What the live Version has it fire at. Null: it has none of the name. */
  was: AppTiming | null;
  /** A person switched one of the name off, and it stays so. */
  off: boolean;
}
export async function schedulesToStart(
  db: Executor,
  { appId, declaration }: Pick<AppVersion, "appId" | "declaration">,
): Promise<AppScheduleStart[]> {
  const known = await db.select().from(schedules).where(eq(schedules.appId, appId));
  return Object.entries(declaration.schedules).flatMap(([schedule, timing]) => {
    const one = known.find(({ name }) => name === schedule);
    const was = one?.timing ?? null;
    return Bun.deepEquals(was, timing) ? [] : [{ schedule, timing, was, off: !!one?.offAt }];
  });
}

/** Held until the transaction ends: what is judged of its firings, and whether it fires, change one at a time. */
export async function lockSchedule(tx: Transaction, which: SQL | undefined): Promise<AppSchedule | null> {
  const [found] = await tx.select().from(schedules).where(which).for("no key update");
  return found ?? null;
}

/** When a slot is looked at. */
export const dueOf = ({ offsetMs }: Pick<AppSchedule, "offsetMs">, slot: Date) => new Date(slot.getTime() + offsetMs);

/** Its next slot is the first after `now`, and what came before is passed over. */
export const fromNow = (
  schedule: Pick<AppSchedule, "offsetMs" | "offAt" | "pausedAt">,
  timing: AppTiming | null,
  now: Date,
) => {
  const nextAt = timing && !schedule.offAt ? slotAfter(timing, now) : null;
  return { nextAt, dueAt: nextAt && !schedule.pausedAt ? dueOf(schedule, nextAt) : null };
};

/** Gives firings up that wait for a try. One whose try runs now comes to its end by itself. */
export const leaveFirings = (tx: Transaction, which: SQL | undefined, why: AppFiringLeftWhy, now: Date) =>
  tx
    .update(firings)
    .set({ ...NO_PLACE, state: "left", why, dueAt: null, endedAt: now })
    .where(and(eq(firings.state, "going"), which));

/** Has the slots looked at again that nothing fired for while the app did nothing. */
export const lookAgain = (db: Pick<Executor, "update" | "select">, which: SQL | undefined) =>
  db
    .update(schedules)
    .set({ dueAt: sql`${schedules.nextAt} + ${schedules.offsetMs} * interval '1 millisecond'` })
    .where(
      inArray(
        schedules.id,
        db
          .select({ id: schedules.id })
          .from(schedules)
          .where(and(which, isNotNull(schedules.nextAt), isNull(schedules.dueAt), isNull(schedules.pausedAt)))
          .orderBy(schedules.id)
          .for("no key update", { skipLocked: true }),
      ),
    );

/**
 * Another Version is live (ADR 0406 §8): its new schedules start on, a slot of a timing it changed is owed to nobody, and
 * one it doesn't declare fires no more. What a person or the platform set stays with the name. True: what people are told of
 * one may have changed. The caller holds the app.
 */
export async function settleSchedules(
  tx: Transaction,
  { appId, orgId, declaration }: Pick<AppVersion, "appId" | "orgId" | "declaration">,
  now: Date,
): Promise<boolean> {
  const its = eq(schedules.appId, appId);
  const known = await tx.select().from(schedules).where(its).orderBy(schedules.id).for("no key update");
  const changed = known.filter(({ name, timing }) => !Bun.deepEquals(timing, scheduleOf(declaration, name)));
  for (const one of changed) {
    const timing = scheduleOf(declaration, one.name);
    await tx
      .update(schedules)
      .set({ timing, ...fromNow(one, timing, now) })
      .where(eq(schedules.id, one.id));
  }
  const gone = changed.filter(({ name }) => !scheduleOf(declaration, name)).map(({ id }) => id);
  if (gone.length > 0)
    await leaveFirings(tx, and(inArray(firings.scheduleId, gone), isNull(firings.claim)), "not_declared", now);
  const fresh = Object.entries(declaration.schedules).filter(([name]) => !known.some((one) => one.name === name));
  if (fresh.length > 0)
    await tx.insert(schedules).values(
      fresh.map(([name, timing]) => {
        const starts = { offsetMs: Math.floor(Math.random() * APP_SCHEDULE_SPREAD_MS), offAt: null, pausedAt: null };
        return { orgId, appId, name, timing, ...starts, ...fromNow(starts, timing, now) };
      }),
    );
  return changed.some(({ pausedAt, failedAt }) => pausedAt !== null || failedAt !== null);
}

/**
 * An Archived app is restored (ADR 0406 §7): nothing is owed for all that time, and a firing that was under way as it was
 * archived is given up. The caller holds the app against all else.
 */
export async function startSchedulesAnew(tx: Transaction, { id }: AppRef, now: Date): Promise<void> {
  await leaveFirings(tx, eq(firings.appId, id), "restored", now);
  const its = await tx
    .select()
    .from(schedules)
    .where(and(eq(schedules.appId, id), isNotNull(schedules.timing)))
    .orderBy(schedules.id)
    .for("no key update");
  for (const one of its)
    await tx
      .update(schedules)
      .set(fromNow(one, one.timing, now))
      .where(eq(schedules.id, one.id));
}
