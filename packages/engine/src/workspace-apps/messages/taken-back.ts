/**
 * Tells an app's code that a place was taken back from it, so that it deletes what it copied (ADR 0409 §13). It is owed that
 * for as long as it takes: an app that is Paused, held, Archived or has no App sandbox is told once it acts again, before any
 * message by the same Need. It is told once for each time, and again only where its code fails: five times, as every handler.
 * After those its owner is told, and the next Version that goes live is told anew.
 *
 * A channel that turns private, is archived or is deleted takes nothing back by itself: whoever looks after the app does.
 */
import { APP_HALTED_MS, APP_HANDLER_WAITS_MS } from "@agenteschat/adapters";
import {
  and,
  type Executor,
  eq,
  isNotNull,
  isNull,
  lt,
  rowsOf,
  type SQL,
  sql,
  type Transaction,
} from "@agenteschat/db";
import { enqueue, MESSAGE_JOB, type OutboxJob } from "../../outbox";
import { callAppEvent } from "../call";
import type { AppRef } from "../database";
import { type HaltedGroup, tellOfHalted } from "../executions/halted";
import { jobDone } from "../executions/line";
import { errorOf } from "../executions/run";
import { holdApp, lockMessages } from "../executions/state";
import { hasNoJob, NO_PLACE, requireReady, tryHandler } from "../handlers";
import { isUpdating } from "../migrations";
import { actsSql, pauseReason, stateColumns, stateOf } from "../standing";
import { versionOf } from "../versions";
import { type AppMessageDeps, takenBack, workspaceApps, workspaceAppVersions } from "./state";

/** Its five tries ran out on the Version that is live still. */
const isSpentSql = sql`(b.failed_on is not null and b.failed_on = a.live_version_id)`;
/** Over `workspace_app_taken_back` as `b` and its app as `a`: the app is to be told of it now. */
const isDue = (now: Date) =>
  sql`(b.queued_at is null and (b.due_at is null or b.due_at <= ${now.toISOString()}::timestamptz) and not ${isSpentSql})`;
const dueOf = (now: Date, more: SQL) => sql`from ${takenBack} b join ${workspaceApps} a on a.id = b.app_id
  where ${isDue(now)} and ${more}`;

export const appsThatLostPlaces = ({ db }: AppMessageDeps, now: Date): Promise<AppRef[]> =>
  db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(sql`${workspaceApps.id} in (select b.app_id ${dueOf(now, sql`true`)})`, actsSql()));

/** One of an app's at a time gets its job. */
export async function feedTakenBack(deps: AppMessageDeps, app: AppRef): Promise<void> {
  const isQueued = await deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return false;
    await lockMessages(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const [next] = rowsOf<{ need: string }>(
      await tx.execute(sql`update ${takenBack} set queued_at = ${now.toISOString()}::timestamptz
        where app_id = ${app.id}::uuid and need = (select b.need ${dueOf(now, sql`b.app_id = ${app.id}::uuid`)}
          and not exists (select 1 from ${takenBack} q where q.app_id = b.app_id and q.queued_at is not null)
          order by b.taken_at, b.need limit 1) returning need`),
    );
    if (!next) return false;
    const payload = { need: next.need, appId: app.id };
    await enqueue(tx, { orgId: app.orgId, kind: MESSAGE_JOB, payload, runAt: now });
    return true;
  });
  if (isQueued) deps.wake?.();
}

/** One whose job is gone is told again. */
export const freeTakenBack = ({ db }: AppMessageDeps, now: Date) =>
  db
    .update(takenBack)
    .set(NO_PLACE)
    .where(
      and(
        lt(takenBack.queuedAt, new Date(now.getTime() - 60_000)),
        hasNoJob(MESSAGE_JOB, { need: sql`${takenBack.need}`, appId: sql`${takenBack.appId}` }),
      ),
    );

/** One that its code never took is let go of in the end, as whatever else of an app's failed. */
export const forgetTakenBack = ({ db }: AppMessageDeps, now: Date) =>
  db.delete(takenBack).where(lt(takenBack.failedAt, new Date(now.getTime() - APP_HALTED_MS)));

const isIts = (app: AppRef, need: string) => and(eq(takenBack.appId, app.id), eq(takenBack.need, need));

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runTakenBack(deps: AppMessageDeps, job: OutboxJob): Promise<void> {
  const { need, appId } = job.payload as { need: string; appId: string };
  const app = { id: appId, orgId: job.orgId ?? "" };
  if (await tell(deps, app, need, job.id)) await tellOfHalted(deps, app);
  await feedTakenBack(deps, app);
}

/** True: what the app's owner is told of it changed. */
async function tell(deps: AppMessageDeps, app: AppRef, need: string, jobId: string): Promise<boolean> {
  const { db } = deps;
  const its = isIts(app, need);
  const leave = (write?: (tx: Transaction) => Promise<unknown>) =>
    db.transaction(async (tx) => {
      await write?.(tx);
      await jobDone(tx, jobId);
      return false;
    });
  const [found] = await db
    .select({ row: takenBack, updating: isUpdating, version: workspaceAppVersions, ...stateColumns() })
    .from(takenBack)
    .innerJoin(workspaceApps, eq(workspaceApps.id, takenBack.appId))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(its);
  if (!found?.row.queuedAt) return leave();
  const standing = stateOf(found);
  if (pauseReason(standing)) return leave((tx) => tx.update(takenBack).set(NO_PLACE).where(its));
  const version = found.version && versionOf(found.version);
  // Its code has nothing to do for it any more.
  if (!version?.declaration.takenBack) {
    await leave((tx) => tx.delete(takenBack).where(its));
    return found.row.failedAt !== null;
  }
  requireReady(found.updating, deps.appDatabases);
  const claim = crypto.randomUUID();
  const isHeld = and(its, eq(takenBack.claim, claim));
  const mine = await db
    .update(takenBack)
    .set({ claim })
    .where(and(its, isNotNull(takenBack.queuedAt)))
    .returning();
  if (mine.length === 0) return false;
  const tried = await tryHandler(deps, {
    names: { appId: app.id, need },
    isHeld: async () => (await db.select({ need: takenBack.need }).from(takenBack).where(isHeld)).length > 0,
    letGo: () => db.update(takenBack).set({ claim: null }).where(isHeld),
    call: (signal, ask) => callAppEvent(deps, version, standing, { on: "takenBack", signal, ask, input: { need } }),
  });
  return db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return false;
    const now = deps.now?.() ?? new Date();
    const [held] = await tx.select().from(takenBack).where(isHeld).for("update");
    await jobDone(tx, jobId);
    if (!held) return false;
    if (!tried || tried.isPaused) {
      await tx.update(takenBack).set(NO_PLACE).where(its);
      return false;
    }
    const { answer } = tried;
    if (answer.ok) {
      await tx.delete(takenBack).where(its);
      return held.failedAt !== null;
    }
    const wait = APP_HANDLER_WAITS_MS[held.attempts];
    const next =
      wait === undefined
        ? {
            ...{ attempts: 0, dueAt: null, failedAt: now, failedOn: version.id },
            error: errorOf(answer.error, answer.logs),
          }
        : { attempts: held.attempts + 1, dueAt: new Date(now.getTime() + wait) };
    await tx
      .update(takenBack)
      .set({ ...NO_PLACE, ...next })
      .where(its);
    return wait === undefined;
  });
}

/**
 * The apps whose code kept failing as it was told, for their owner's inbox, and why, for the Activity tab. `isSpent`: it is
 * told no more by itself.
 */
export async function failingTakenBack(db: Executor, app?: AppRef) {
  const { appId, orgId, need, error, failedAt, failedOn } = takenBack;
  return db
    .select({
      ...{ appId, orgId, need, error, failedAt: sql<Date>`${failedAt}`.mapWith(failedAt), acts: actsSql() },
      isSpent: sql<boolean>`coalesce(${failedOn} = ${workspaceApps.liveVersionId}, false)`,
    })
    .from(takenBack)
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(isNotNull(failedAt), isNull(workspaceApps.archivedAt), app && and(eq(appId, app.id), eq(orgId, app.orgId))),
    )
    .orderBy(failedAt, need);
}
export async function lostPlaceGroups(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const byApp = Map.groupBy(await failingTakenBack(db, app), ({ appId }) => appId);
  return [...byApp.values()].flatMap((rows) => {
    const last = rows.at(-1);
    if (!last) return [];
    const { appId, orgId, acts, failedAt: newest } = last;
    return [
      {
        ...{ appId, orgId, acts, newest, count: rows.length },
        // As a schedule's: no Durable function has a name with a space in it.
        ...{ key: "its places", says: { takenBack: true }, waits: false, unreminded: null },
        remindedNow: async () => {},
      },
    ];
  });
}
