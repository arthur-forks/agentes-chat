/**
 * What an app's messages are at work with (ADR 0406 §6), and which of them it is told of, by the one rule every step asks.
 *
 * Whatever takes several rows takes them in one order: the app (`holdApp`), how it hears (`lockHearing`), its places, a
 * post, a message it hears. `forgetMessages` alone has the last ones before the places, so what holds the places skips the
 * messages that somebody else holds.
 */
import type { RateLimiter } from "@agenteschat/adapters";
import { type Executor, eq, rowsOf, type SQL, schema, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { standsSql } from "../places/readable";
import type { AppScheduleDeps } from "../schedules/state";

export const {
  workspaceAppHeard: heard,
  workspaceAppHearing: hearing,
  workspaceAppTakenBack: takenBack,
  workspaceAppBoundPlaces: places,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppMessageDeps extends AppScheduleDeps {
  rateLimiter: Pick<RateLimiter, "consume">;
}

export type AppHearing = typeof hearing.$inferSelect;

/**
 * Over a row `h` of what the trigger noted: the places of the app it came through that hear now. Which those are is the
 * function `workspace_app_ways` of the database, which the trigger asks too: another way to hear a message is another
 * SELECT there. One that stopped hears nothing, and what was said waits.
 */
const waysSql = sql`from workspace_app_ways(h.channel_id, h.thread_id, h.said_at) way
  join ${places} p on p.id = way.place_id where way.app_id = h.app_id and ${standsSql}`;
/** Over the same row: some place hears it. */
export const isHeardSql = sql`exists (select 1 ${waysSql})`;

/**
 * An app lost what it called these Needs: its code is told, where the live Version has a handler for that (`taken-back.ts`),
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
  need: string;
  /** What was said there before was never told, for the app was stopped too long. */
  gap: boolean;
}
export const waysOf = async (db: Executor, app: AppRef, messageId: string): Promise<AppMessageWay[]> =>
  rowsOf<AppMessageWay>(
    await db.execute(sql`select p.id, p.need, p.gap from ${heard} h, lateral (select p.id, p.need, p.gap ${waysSql}) p
      where h.app_id = ${app.id}::uuid and h.message_id = ${messageId}::uuid order by p.need`),
  );

export const isIts = (app: AppRef, messageId: string): SQL =>
  sql`${heard.appId} = ${app.id}::uuid and ${heard.messageId} = ${messageId}::uuid`;

/** Held until the transaction ends: what is judged of its messages changes one at a time. Null: none ever ran out of tries. */
export async function lockHearing(tx: Transaction, { id }: AppRef): Promise<AppHearing | null> {
  const [found] = await tx.select().from(hearing).where(eq(hearing.appId, id)).for("no key update");
  return found ?? null;
}
