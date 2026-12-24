/** What an app is told of no more, and that its code hears of the gap (ADR 0406 §7). */
import { APP_MESSAGE_DAYS } from "@agenteschat/adapters";
import { and, type Database, eq, isNotNull, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { heard, places } from "./state";

const DAY_MS = 24 * 60 * 60_000;

/** Lets go of what waited for so long. The next message told of a channel says that some before it never were. */
export async function forgetMessages({ db }: { db: Database }, now: Date): Promise<void> {
  const before = new Date(now.getTime() - APP_MESSAGE_DAYS * DAY_MS).toISOString();
  await db.execute(sql`with gone as (delete from ${heard} where (app_id, message_id) in (select h.app_id, h.message_id
        from ${heard} h where h.at < ${before}::timestamptz and h.claim is null for update skip locked)
      returning app_id, channel_id)
    update ${places} p set gap = true from gone where p.app_id = gone.app_id and p.channel_id = gone.channel_id
      and p.posts_from is not null and not p.gap`);
}

/**
 * An Archived app is restored: nothing of all that time is told, for nothing was noted, nor what was under way as it was
 * archived. The caller holds the app against all else.
 */
export async function hearAnew(tx: Transaction, { id }: AppRef): Promise<void> {
  await tx.delete(heard).where(eq(heard.appId, id));
  await tx
    .update(places)
    .set({ gap: true })
    .where(and(eq(places.appId, id), isNotNull(places.postsFrom)));
}
