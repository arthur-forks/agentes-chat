/** What never reaches an app, whoever's eyes it reads with (ADR 0409 §6, §7), over the rows as `readable.ts` calls them. */
import { schema, sql } from "@agenteschat/db";

const { channels, confidentialThreads } = schema;

/** Over `artifacts` as `a`: a file at all, for an app. */
export const isFileSql = sql`workspace_app_is_file(a.org_id, a.id, a.kind::text, a.in_drive, a.thread_id, a.deleted_at)`;

/** Over `messages` as `m`: its thread is a confidential one. */
export const isSealedSql = sql<boolean>`exists (select 1 from ${confidentialThreads} ct
  where ct.org_id = m.org_id and ct.root_message_id = coalesce(m.thread_id, m.id))`;
/** Over `messages` as `m`: a message at all, for an app. */
export const isMessageSql = sql`(workspace_app_reads_message(m.body, m.meta, m.deleted_at) and not ${isSealedSql})`;

/** Over `channels` by this name: a channel, and no direct conversation nor a room of the platform's own. */
export const isRoomSql = (name: "c" | "tc") => {
  const c = sql.raw(name);
  return sql`(${c}.kind = 'channel' and ${c}.dm_key is null and ${c}.deleted_at is null)`;
};
/** Whether something lives in no direct conversation, by the channel it is of. Of none: it does. */
export const inRoomSql = (channelId: ReturnType<typeof sql>) => sql`(${channelId} is null or exists (
  select 1 from ${channels} tc where tc.id = ${channelId} and ${isRoomSql("tc")}))`;
