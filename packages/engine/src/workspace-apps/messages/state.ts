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
  workspaceAppBoundPlaces: places,
  workspaceApps,
  workspaceAppVersions,
} = schema;

export interface AppMessageDeps extends AppScheduleDeps {
  rateLimiter: Pick<RateLimiter, "consume">;
}

export type AppHearing = typeof hearing.$inferSelect;

/**
 * Over a row `h` of what the trigger noted: the places of the app it came through that hear now. Of a channel the app posts
 * in, what is answered to its posts since that was approved. One that stopped, or that the live Version listens on no more,
 * hears nothing, and what was said waits. Another way to hear a message is another place here.
 */
const waysSql = sql`from ${places} p join ${workspaceApps} pa on pa.id = p.app_id
  join ${workspaceAppVersions} pv on pv.id = pa.live_version_id
  where p.app_id = h.app_id and p.channel_id = h.channel_id and p.posts_from <= h.at and ${standsSql}
    and jsonb_exists(pv.declaration->'messages', p.need)`;
/** Over the same row: some place hears it. */
export const isHeardSql = sql`exists (select 1 ${waysSql})`;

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
