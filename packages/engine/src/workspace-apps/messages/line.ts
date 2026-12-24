/** The messages on their way to an app's code: at most so many of them have a job in the outbox (ADR 0405 §5, ADR 0406 §6). */
import { APP_MESSAGES_A_MINUTE, APP_MESSAGES_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, rowsOf, sql } from "@agenteschat/db";
import { enqueueBatch, MESSAGE_JOB } from "../../outbox";
import type { AppRef } from "../database";
import { shared } from "../executions/line";
import { holdApp, lockMessages } from "../executions/state";
import { hasNoJob, NO_PLACE } from "../handlers";
import { actsSql } from "../standing";
import { type AppMessageDeps, heard, hearing, isHeardSql, workspaceApps } from "./state";

/** Fills the app's places in the outbox, with all that was said before the call. */
export const fillMessages = shared(fill);

/** The same, for whoever holds no job. */
export async function feedMessages(deps: AppMessageDeps, app: AppRef): Promise<void> {
  if ((await fillMessages(deps, app)) > 0) deps.wake?.();
}

/** Over `workspace_app_heard` as `h`: it waits for a try, which may be had now. */
const isDue = (
  now: Date,
) => sql`(h.queued_at is null and (h.due_at is null or h.due_at <= ${now.toISOString()}::timestamptz)
  and not exists (select 1 from ${hearing} hh where hh.app_id = h.app_id and hh.paused_at is not null) and ${isHeardSql})`;

async function fill(deps: AppMessageDeps, app: AppRef): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held || held.pause) return 0;
    await lockMessages(tx, app.id);
    const now = deps.now?.() ?? new Date();
    const its = eq(heard.appId, app.id);
    const free = APP_MESSAGES_AT_ONCE - (await tx.$count(heard, and(its, isNotNull(heard.queuedAt))));
    if (free <= 0) return 0;
    // One that a write changes right now is taken on the next look: whoever changes several messages waits for no line.
    const next = rowsOf<{ id: string }>(
      await tx.execute(sql`select h.message_id as id from ${heard} h where h.app_id = ${app.id}::uuid and ${isDue(now)}
        order by h.at, h.message_id limit ${free} for update of h skip locked`),
    );
    const ids: string[] = [];
    // The rest wait for the next look, in their order.
    for (const { id } of next) {
      const rule = { limit: APP_MESSAGES_A_MINUTE, windowMs: 60_000 };
      if (!(await deps.rateLimiter.consume(`workspace_app.messages:${app.id}`, rule)).allowed) break;
      ids.push(id);
    }
    if (ids.length === 0) return 0;
    await tx
      .update(heard)
      .set({ queuedAt: now })
      .where(and(its, inArray(heard.messageId, ids)));
    return enqueueBatch(
      tx,
      ids.map((messageId) => ({
        orgId: app.orgId,
        kind: MESSAGE_JOB,
        payload: { messageId, appId: app.id },
        runAt: now,
      })),
    );
  });
}

/** The apps with a message to be told of now: a new one, one that is tried again, or one a server that ended left. */
export const appsWithMessages = ({ db }: AppMessageDeps, now: Date): Promise<AppRef[]> =>
  db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(sql`${workspaceApps.id} in (select h.app_id from ${heard} h where ${isDue(now)})`, actsSql()));

/** A place whose job is gone is free again, and its message back in the line. */
export async function freeMessagePlaces({ db }: AppMessageDeps, now: Date): Promise<void> {
  const before = new Date(now.getTime() - 60_000).toISOString();
  const left = db
    .select({ appId: heard.appId, messageId: heard.messageId })
    .from(heard)
    .where(
      and(
        sql`${heard.queuedAt} < ${before}::timestamptz`,
        hasNoJob(MESSAGE_JOB, { messageId: sql`${heard.messageId}`, appId: sql`${heard.appId}` }),
      ),
    )
    .for("update", { skipLocked: true });
  await db.update(heard).set(NO_PLACE).where(sql`(${heard.appId}, ${heard.messageId}) in ${left}`);
}
