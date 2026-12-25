/** The changes of an app's accounts on their way to its code: at most so many of them have a job in the outbox. */
import { APP_ACCOUNT_CHANGES_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, rowsOf, sql } from "@agenteschat/db";
import { ACCOUNT_CHANGE_JOB, enqueueBatch } from "../../outbox";
import type { AppRef } from "../database/records";
import { shared } from "../executions/line";
import { holdApp, lockAccountChanges } from "../executions/state";
import { hasNoJob, NO_PLACE } from "../handlers";
import { actsSql } from "../standing";
import { type AppAccountChangeDeps, changes, workspaceApps } from "./state";

/** Fills the app's places in the outbox, with all that changed before the call. */
export const fillChanges = shared(fill);

/** The same, for whoever holds no job. */
export async function feedChanges(deps: AppAccountChangeDeps, app: AppRef): Promise<void> {
  if ((await fillChanges(deps, app)) > 0) deps.wake?.();
}

/** Over the changes as `c`: it waits for a try that may be had now, and nothing of its key comes before it. */
const isDue = (now: Date) => sql`(c.queued_at is null and c.halted_at is null
  and (c.due_at is null or c.due_at <= ${now.toISOString()}::timestamptz)
  and not exists (select 1 from ${changes} b where b.app_id = c.app_id and b.account = c.account and b.key = c.key
    and b.id < c.id and b.halted_at is null))`;

async function fill(deps: AppAccountChangeDeps, app: AppRef): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockAccountChanges(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const its = eq(changes.appId, app.id);
    const free = APP_ACCOUNT_CHANGES_AT_ONCE - (await tx.$count(changes, and(its, isNotNull(changes.queuedAt))));
    if (free <= 0) return 0;
    const ids = rowsOf<{ id: string | number }>(
      await tx.execute(sql`select c.id from ${changes} c where c.app_id = ${app.id}::uuid and ${isDue(now)}
        order by c.id limit ${free} for update of c skip locked`),
    ).map(({ id }) => Number(id));
    if (ids.length === 0) return 0;
    await tx
      .update(changes)
      .set({ queuedAt: now })
      .where(and(its, inArray(changes.id, ids)));
    return enqueueBatch(
      tx,
      ids.map((changeId) => ({
        orgId: app.orgId,
        kind: ACCOUNT_CHANGE_JOB,
        payload: { changeId, appId: app.id },
        runAt: now,
      })),
    );
  });
}

/** The apps that are to be told of a change now: a new one, one that is tried again, or one a server that ended left. */
export const appsWithChanges = ({ db }: AppAccountChangeDeps, now: Date): Promise<AppRef[]> =>
  db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(sql`${workspaceApps.id} in (select c.app_id from ${changes} c where ${isDue(now)})`, actsSql()));

/** A place whose job is gone is free again, and its change back in the line. */
export async function freeChangePlaces({ db }: AppAccountChangeDeps, now: Date): Promise<void> {
  const before = new Date(now.getTime() - 60_000).toISOString();
  const left = db
    .select({ id: changes.id })
    .from(changes)
    .where(
      and(
        sql`${changes.queuedAt} < ${before}::timestamptz`,
        hasNoJob(ACCOUNT_CHANGE_JOB, { changeId: sql`${changes.id}` }),
      ),
    )
    .for("update", { skipLocked: true });
  await db.update(changes).set(NO_PLACE).where(inArray(changes.id, left));
}
