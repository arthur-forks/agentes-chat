/**
 * What an app's messages are at work with (ADR 0406 §6), and which of them it is told of, by the one rule every step asks.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`), how it hears (`lockHearing`), its places,
 * what people lend it of what they see (`views`), the ones it lost (`takenBack`), a post, a message it hears. `forgetMessages` alone has the last ones before the places, so what holds the places skips the
 * messages that somebody else holds.
 */
import type { RateLimiter } from "@agenteschat/adapters";
import { type Executor, eq, rowsOf, type SQL, schema, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { standsSql } from "../places/readable";
import { viewLentSql } from "../places/view";
import type { AppScheduleDeps } from "../schedules/state";

export const {
  channelMembers,
  workspaceAppHeard: heard,
  workspaceAppHearing: hearing,
  workspaceAppTakenBack: takenBack,
  workspaceAppBoundPlaces: places,
  workspaceAppViews: views,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppMessageDeps extends AppScheduleDeps {
  rateLimiter: Pick<RateLimiter, "consume">;
}

export type AppHearing = typeof hearing.$inferSelect;

/** Whose view an app lost, as it is kept beside the Needs it lost: no Need's name has a colon in it. */
const LOST_VIEW = "person:";
export const lostView = (person: string) => `${LOST_VIEW}${person}`;
/** Null: it is a Need's name. */
export const whoseLost = (what: string): string | null =>
  what.startsWith(LOST_VIEW) ? what.slice(LOST_VIEW.length) : null;

/**
 * Over a row `p` of the bound places: its Need hears now. Not while its channel is private or closed, nor while the app is
 * owed that it lost what the Need stood for before: until its code took that, it would delete what came since.
 */
const needHearsSql = sql`(${standsSql}
  and not exists (select 1 from ${takenBack} b where b.app_id = p.app_id and b.need = p.need))`;
/**
 * Over a row `lv` of the lent views: the app hears in that person's name now, in the channels they are in (ADR 0409 §7).
 * Not while their account is blocked, nor while the app is owed that it lost the view they lent it before.
 */
const viewHearsSql = sql`(lv.away and ${viewLentSql}
  and not exists (select 1 from ${takenBack} b where b.app_id = lv.app_id and b.need = ${LOST_VIEW} || lv.user_id))`;
/**
 * Over a row `h` of what the trigger noted: the places of the app it came through that hear now, and the lent views. Which
 * those are is the function `workspace_app_ways` of the database, which the trigger asks too. For one that doesn't hear what
 * was said waits.
 *
 * Another way to hear a message is another SELECT in that function, and has its part in three more spots: the trigger's first
 * look, which leaves a channel alone that no app was given; the join here, which says by which name it came and whether there
 * is a gap; and `hearingSql`.
 */
const waysSql = sql`from workspace_app_ways(h.channel_id, h.thread_id, h.said_at) way
  left join ${places} p on p.id = way.place_id left join ${views} lv on lv.id = way.place_id
  where way.app_id = h.app_id and ((p.id is not null and ${needHearsSql}) or (lv.id is not null and ${viewHearsSql}))`;
const takesNow = (appId: SQL, declares: SQL) => sql`(exists (
    select 1 from ${workspaceApps} pa join ${workspaceAppVersions} pv on pv.id = pa.live_version_id
      where pa.id = ${appId} and ${declares})
  and not exists (select 1 from ${hearing} hh where hh.app_id = ${appId} and hh.paused_at is not null)
  and not exists (select 1 from ${takenBack} b where b.app_id = ${appId} and b.attempts = 0 and b.failed_at is null))`;
/**
 * The apps and channels (`app_id`, `channel_id`) in which a live Version hears something now. Asked before any message is
 * looked at: a channel that turned private may have thousands that wait. An app that is to be told that it lost a place
 * hears nothing at all until that was tried once, so that what it was handling comes to its end (`taken-back.ts`).
 */
export const hearingSql = sql`(select p.app_id, p.channel_id from ${places} p
  where p.channel_id is not null and ${needHearsSql} and ${takesNow(sql`p.app_id`, sql`jsonb_exists(pv.declaration->'messages', p.need)`)}
  union all select lv.app_id, cm.channel_id from ${views} lv
    join ${channelMembers} cm on cm.org_id = lv.org_id and cm.user_id = lv.user_id
  where ${viewHearsSql} and ${takesNow(sql`lv.app_id`, sql`pv.declaration->'lentView'->>'hears' = 'true'`)})`;
/** Over the same row: some place hears it. */
export const isHeardSql = sql`exists (select 1 ${waysSql})`;

/**
 * An app lost what it called these Needs, or whose view it was (`lostView`): its code is told, where the live Version has a handler for that (`taken-back.ts`),
 * and nothing that it was to hear by them alone comes any more.
 */
export async function losePlaces(tx: Executor, app: AppRef, needs: readonly string[]): Promise<void> {
  await tx.execute(sql`insert into ${takenBack} (org_id, app_id, need)
    select a.org_id, a.id, n.need from ${workspaceApps} a
      join ${workspaceAppVersions} v on v.id = a.live_version_id and v.declaration->>'takenBack' = 'true',
      jsonb_array_elements_text(${JSON.stringify(needs)}::jsonb) n(need)
    where a.id = ${app.id}::uuid
    on conflict (app_id, need) do update set taken_at = excluded.taken_at, attempts = 0, due_at = null, queued_at = null,
      claim = null, failed_at = null, failed_on = null, error = null`);
  await dropUnheard(tx, app);
}

/**
 * Lets go of what no place of the app's brings it any more, once one was taken back or bound to another channel: of all it
 * was to be told, or of what is said under one post. One that a try holds ends by itself.
 */
export const dropUnheard = (tx: Executor, { id }: AppRef, post?: string) =>
  tx.execute(sql`delete from ${heard} where (app_id, message_id) in (select h.app_id, h.message_id from ${heard} h
    where h.app_id = ${id}::uuid and h.claim is null ${post ? sql`and h.thread_id = ${post}::uuid` : sql``}
      and not exists (select 1 from workspace_app_ways(h.channel_id, h.thread_id, h.said_at) way where way.app_id = h.app_id)
    for update of h skip locked)`);

export interface AppMessageWay {
  id: string;
  /** The Need whose channel it was said in, or whoever lent the app their view and is in it. */
  need: string | null;
  person: string | null;
  /** What was said there before was never told, for the app was stopped too long. */
  gap: boolean;
}
export const waysOf = async (db: Executor, app: AppRef, messageId: string): Promise<AppMessageWay[]> =>
  rowsOf<AppMessageWay>(
    await db.execute(sql`select w.* from ${heard} h,
        lateral (select way.place_id as id, p.need, lv.user_id as person, coalesce(p.gap, lv.gap) as gap ${waysSql}) w
      where h.app_id = ${app.id}::uuid and h.message_id = ${messageId}::uuid order by w.need, w.person`),
  );

export const isIts = (app: AppRef, messageId: string): SQL =>
  sql`${heard.appId} = ${app.id}::uuid and ${heard.messageId} = ${messageId}::uuid`;

/** Held until the transaction ends: what is judged of its messages changes one at a time. Null: none ever ran out of tries. */
export async function lockHearing(tx: Transaction, { id }: AppRef): Promise<AppHearing | null> {
  const [found] = await tx.select().from(hearing).where(eq(hearing.appId, id)).for("no key update");
  return found ?? null;
}
