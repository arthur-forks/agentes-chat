/** What an app is told of no more, and that its code hears of the gap (ADR 0406 §7). */
import { APP_MESSAGE_DAYS } from "@agenteschat/adapters";
import { type Database, sql } from "@agenteschat/db";
import { heard, places } from "./state";

const DAY_MS = 24 * 60 * 60_000;

/** Lets go of what waited for so long. The next message told of a channel says that some before it never were. */
export async function forgetMessages({ db }: { db: Database }, now: Date): Promise<void> {
  const before = new Date(now.getTime() - APP_MESSAGE_DAYS * DAY_MS).toISOString();
  await db.execute(sql`with gone as (delete from ${heard} where (app_id, message_id) in (select h.app_id, h.message_id
        from ${heard} h where h.at < ${before}::timestamptz and h.claim is null for update skip locked)
      returning app_id, channel_id)
    update ${places} p set gap = true where not p.gap and exists (
      select 1 from gone where gone.app_id = p.app_id and gone.channel_id = p.channel_id)`);
}
