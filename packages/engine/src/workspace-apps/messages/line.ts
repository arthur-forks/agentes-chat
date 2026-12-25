/** The messages on their way to an app's code: at most so many of them have a job in the outbox (ADR 0405 §5, ADR 0406 §6). */
import { APP_MESSAGES_A_MINUTE, APP_MESSAGES_AT_ONCE } from "@agenteschat/adapters";
import { and, eq, inArray, isNotNull, rowsOf, type SQL, sql } from "@agenteschat/db";
import { enqueueBatch, MESSAGE_JOB } from "../../outbox";
import type { AppRef } from "../database";
import { shared } from "../executions/line";
import { holdApp, lockMessages } from "../executions/state";
import { hasNoJob, NO_PLACE } from "../handlers";
import { standsSql } from "../places/readable";
import { actsSql } from "../standing";
import {
  type AppMessageDeps,
  heard,
  hearing,
  isHeardSql,
  places,
  takenBack,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

/** Fills the app's places in the outbox, with all that was said before the call. */
export const fillMessages = shared(fill);

/** The same, for whoever holds no job. */
export async function feedMessages(deps: AppMessageDeps, app: AppRef): Promise<void> {
  if ((await fillMessages(deps, app)) > 0) deps.wake?.();
}

/** Over `workspace_app_heard` as `h`: it waits for a try, which may be had now. */
const isDue = (now: Date) =>
  sql`(h.queued_at is null and (h.due_at is null or h.due_at <= ${now.toISOString()}::timestamptz) and ${isHeardSql})`;
/**
 * Over a row `p` of the bound places: the live Version hears something there now. Asked before any message is looked at: a
 * channel that turned private may have thousands that wait. The app is told first that it lost what the Need stood for.
 */
const hearsSql = sql`(p.channel_id is not null and ${standsSql}
  and exists (select 1 from ${workspaceApps} pa join ${workspaceAppVersions} pv on pv.id = pa.live_version_id
    where pa.id = p.app_id and jsonb_exists(pv.declaration->'messages', p.need))
  and not exists (select 1 from ${hearing} hh where hh.app_id = p.app_id and hh.paused_at is not null)
  and not exists (select 1 from ${takenBack} b where b.app_id = p.app_id and b.need = p.need and b.failed_at is null))`;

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
      await tx.execute(sql`select h.message_id as id from ${heard} h where h.app_id = ${app.id}::uuid and h.queued_at is null
        and h.message_id in (select next.message_id from (select distinct p.channel_id from ${places} p
            where p.app_id = ${app.id}::uuid and ${hearsSql}) c,
          lateral (select h.message_id, h.at from ${heard} h where h.app_id = ${app.id}::uuid and h.channel_id = c.channel_id
            and ${isDue(now)} order by h.at limit ${free}) next
          order by next.at, next.message_id limit ${free})
        order by h.at, h.message_id for update of h skip locked`),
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

/**
 * The apps with a message to be told of now: a new one, one that is tried again, or one a server that ended left. From one
 * app and channel with something waiting to the next, by the index, however many wait in each. The messages of an app that
 * is stopped are never read: `able` is worked out first, which PostgreSQL would otherwise do last.
 */
export const appsWithMessages = async ({ db }: AppMessageDeps, now: Date): Promise<AppRef[]> => {
  const next = (after: SQL) => sql`(select h.app_id, h.channel_id from ${heard} h where h.queued_at is null and ${after}
    order by h.app_id, h.channel_id limit 1)`;
  return rowsOf<AppRef>(
    await db.execute(sql`with recursive waiting(app_id, channel_id) as (${next(sql`true`)}
        union all select n.* from waiting w, lateral ${next(sql`(h.app_id, h.channel_id) > (w.app_id, w.channel_id)`)} n),
      able as materialized (select w.app_id, w.channel_id, ${workspaceApps.orgId} as org_id
        from waiting w join ${workspaceApps} on ${workspaceApps.id} = w.app_id and ${actsSql()}
        where exists (select 1 from ${places} p where p.app_id = w.app_id and p.channel_id = w.channel_id and ${hearsSql}))
      select distinct able.app_id as id, able.org_id as "orgId" from able
      where (select true from ${heard} h where h.app_id = able.app_id and h.channel_id = able.channel_id and ${isDue(now)}
        limit 1)`),
  );
};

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
