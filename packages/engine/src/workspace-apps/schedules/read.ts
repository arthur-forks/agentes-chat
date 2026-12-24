/** An app's schedules as whoever looks after the app reads them (ADR 0406 §10). */
import { APP_FIRING_EXECUTIONS_SHOWN, APP_FIRINGS_SHOWN, type AppTiming } from "@agenteschat/adapters";
import { and, type Database, desc, eq, lt, rowsOf, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { type AppFailureShown, activityReader, failureShown } from "../activity/reader";
import { type AppState, stateColumns, stateOf } from "../standing";
import { type AskingSchedule, noSchedule } from "./decide";
import { type AppFiring, type AppSchedule, executions, firings, schedules, workspaceApps } from "./state";
import { slotAfter, slotsIn } from "./timing";

/** How a schedule stands, for its page and its line in a list. */
export interface AppScheduleLine {
  schedule: string;
  /** How often it fires. Null: the live Version has none of the name. */
  timing: AppTiming | null;
  /** Its next slot from now on. Null: it won't fire then, for it or its app is stopped, or it isn't declared. */
  nextAt: Date | null;
  /** Slots nothing fired for yet: they become one firing once it goes on. */
  missed: number;
  /** A person switched it off then. */
  offAt: Date | null;
  /** The platform paused it then, for its firings kept failing. */
  pausedAt: Date | null;
  last: Pick<AppFiringLine, "slot" | "outcome"> | null;
}

export const APP_FIRING_OUTCOMES = ["going", "retrying", "started", "done", "failed", "halted", "left"] as const;
/**
 * `retrying`: its handler failed and is tried again. `started`: it is done, and some of what it started isn't yet. `halted`:
 * all it started Halted, which counts as failed.
 */
export type AppFiringOutcome = (typeof APP_FIRING_OUTCOMES)[number];

const outcomeOf = ({ state, failed, attempts }: Pick<AppFiring, "state" | "failed" | "attempts">): AppFiringOutcome => {
  if (state === "going") return attempts > 0 ? "retrying" : "going";
  if (state === "done") return failed === null ? "started" : failed ? "halted" : "done";
  return state;
};

/** One line of the record. */
export interface AppFiringLine {
  id: string;
  /** The moment it stands for. */
  slot: Date;
  outcome: AppFiringOutcome;
  /** Slots before it that nothing fired for, and those that came as it was going. */
  missed: number;
  skipped: number;
  /** Why it was given up. */
  why: AppFiring["why"];
  startedAt: Date;
  endedAt: Date | null;
  /** How long its code took, the last time. */
  ms: number | null;
  /** Tries that failed, and when the next is. */
  attempts: number;
  dueAt: Date | null;
  failure: AppFailureShown | null;
  /** What it started: the first few, and how many there are. */
  executions: { count: number; first: { id: string; function: string; title: string | null }[] };
}

const lineOf = (row: AppSchedule, app: AppState, newest: AppFiring | undefined, now: Date): AppScheduleLine => {
  const { name: schedule, timing, nextAt, offAt, pausedAt, offsetMs } = row;
  const last = newest ? { slot: newest.slot, outcome: outcomeOf(newest) } : null;
  const line = { schedule, timing, offAt, pausedAt, last };
  const fires = app.state === "live" && !pausedAt;
  if (!timing || !nextAt) return { ...line, nextAt: null, missed: 0 };
  const { count, last: slot } = slotsIn(timing, nextAt, new Date(now.getTime() - offsetMs));
  // One that is about to fire for it is late by a moment, and missed nothing.
  const next = slot ? slotAfter(timing, slot) : nextAt;
  return { ...line, nextAt: fires ? next : null, missed: slot ? count : 0 };
};

/** All an app has, the ones its live Version declares first. */
export async function schedulesOfApp(db: Database, appId: string, now: Date): Promise<AppScheduleLine[]> {
  const rows = await db
    .select({ schedule: schedules, ...stateColumns() })
    .from(schedules)
    .innerJoin(workspaceApps, eq(workspaceApps.id, schedules.appId))
    .where(eq(schedules.appId, appId))
    .orderBy(sql`${schedules.timing} is null`, schedules.name);
  if (rows.length === 0) return [];
  const newest = await db
    .select()
    .from(firings)
    .where(
      sql`${firings.id} in (select (select f.id from workspace_app_schedule_firings f where f.schedule_id = s.id
        order by f.id desc limit 1) from workspace_app_schedules s where s.app_id = ${appId})`,
    );
  return rows.map(({ schedule, ...standing }) =>
    lineOf(
      schedule,
      stateOf(standing),
      newest.find(({ scheduleId }) => scheduleId === schedule.id),
      now,
    ),
  );
}

export interface AppSchedulePage extends AppScheduleLine {
  app: { id: string; handle: string; name: string };
  /** False: the reader isn't in the app's audience, and what its code said is left out. */
  readsAll: boolean;
  standing: AppState;
}

async function readable(db: Database, asking: AskingSchedule) {
  const reader = await activityReader(db, asking);
  const [schedule] = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.appId, reader.app.id), eq(schedules.name, asking.schedule)));
  if (!schedule) throw noSchedule();
  return { ...reader, schedule };
}

export async function appSchedulePage(
  db: Database,
  asking: AskingSchedule,
  now = new Date(),
): Promise<AppSchedulePage> {
  const { app, readsAll, schedule } = await readable(db, asking);
  const [[standing], [last]] = await Promise.all([
    db.select(stateColumns()).from(workspaceApps).where(eq(workspaceApps.id, app.id)),
    db.select().from(firings).where(eq(firings.scheduleId, schedule.id)).orderBy(desc(firings.id)).limit(1),
  ]);
  if (!standing) throw noSchedule();
  const state = stateOf(standing);
  return {
    app: { id: app.id, handle: app.handle, name: app.name },
    readsAll,
    standing: state,
    ...lineOf(schedule, state, last, now),
  };
}

/** The newest first. `before`: the last one's id of the page before. */
export async function appFirings(
  db: Database,
  asking: AskingSchedule,
  before?: string,
): Promise<{ firings: AppFiringLine[]; next: string | null }> {
  const { schedule, readsAll } = await readable(db, asking);
  const rows = await db
    .select()
    .from(firings)
    .where(and(eq(firings.scheduleId, schedule.id), before && UUID.test(before) ? lt(firings.id, before) : undefined))
    .orderBy(desc(firings.id))
    .limit(APP_FIRINGS_SHOWN + 1);
  const page = rows.slice(0, APP_FIRINGS_SHOWN);
  const started = await startedIn(
    db,
    page.map(({ id }) => id),
  );
  return {
    firings: page.map((row) => {
      const { id, slot, missed, skipped, why, startedAt, endedAt, ms, attempts, dueAt, error } = row;
      const its = started.filter(({ firing }) => firing === id);
      return {
        ...{ id, slot, missed, skipped, why, startedAt, endedAt, ms, attempts, dueAt, outcome: outcomeOf(row) },
        failure: error && failureShown(error, readsAll),
        executions: {
          count: its[0]?.count ?? 0,
          first: its.map(({ execution, name, title }) => ({
            ...{ id: execution, function: name, title: readsAll ? title : null },
          })),
        },
      };
    }),
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}

/** The first few executions each of these firings started, with how many it did. */
async function startedIn(db: Database, ids: string[]) {
  if (ids.length === 0) return [];
  return rowsOf<{ firing: string; execution: string; name: string; title: string | null; count: number }>(
    await db.execute(sql`
      select firing_id as firing, id as execution, name, title, count from (
        select e.firing_id, e.id, e.name, e.title, (count(*) over all_of)::int as count, row_number() over in_order as nth
        from ${executions} e where e.firing_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
        window all_of as (partition by e.firing_id), in_order as (partition by e.firing_id order by e.id)) its
      where nth <= ${APP_FIRING_EXECUTIONS_SHOWN} order by firing_id, id`),
  );
}
