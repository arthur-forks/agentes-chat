/**
 * What of the workspace an app reads through a Lent view (ADR 0409 §7), as SQL: what the person who lent it sees themselves,
 * by the workspace's own rules (ADR 0151), and what never reaches an app left out. It covers the channels they are in, and
 * the files, wiki pages and tasks they may see: never as an administrator, who may open every channel, and never a direct
 * conversation nor what lives in one. Whether the view still stands is asked in every statement, and not once before.
 */
import type { AppCaller } from "@agenteschat/adapters";
import { type Executor, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { fileSeenSql, fileSharedSql, taskSeenSql } from "../../task-access";
import { wikiPageVisibleSql } from "../../wiki-links";
import { presentIn } from "../accounts/own";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { lendsNowSql } from "../seen";
import { inRoomSql, isFileSql, isMessageSql, isRoomSql } from "./never";

const { artifacts, channelMembers, channels, issues, wikiPages, workspaceAppViews: views } = schema;

/** A person's view, as one call reads through it. */
export interface LentView {
  id: string;
  person: string;
  /** Nobody is behind the call: it is read only while they lend it for that too. */
  isAway: boolean;
}
/** All that a view covers, or one of its channels. */
export interface ViewPlace {
  kind: "view";
  view: LentView;
  channelId: string | null;
}

const who = ({ person }: LentView) => sql`${person}::text`;

/** Over a row `lv` of the views: its person lends it now. */
export const viewLentSql = lendsNowSql({ orgId: sql`lv.org_id`, person: sql`lv.user_id`, appId: sql`lv.app_id` });
const standing = ({ id, isAway }: LentView) =>
  sql`exists (select 1 from ${views} lv where lv.id = ${id}::uuid ${isAway ? sql`and lv.away` : sql``} and ${viewLentSql})`;
/** Whether something made at `at` is within what was lent: from then on, or whenever. */
const inTime = (
  { id }: LentView,
  at: SQL,
) => sql`(${at} >= (select case when lv.with_history then '-infinity'::timestamptz
  else lv.reads_from end from ${views} lv where lv.id = ${id}::uuid))`;

/** Over `channels` as `c`: one the person is in. */
const isInSql = (view: LentView) => sql`(${isRoomSql("c")} and c.archived_at is null and exists (
  select 1 from ${channelMembers} cm where cm.channel_id = c.id and cm.user_id = ${who(view)}))`;

/** Over `messages` as `m`. */
export const messageSeenSql = (app: AppRef, { view, channelId }: ViewPlace) => sql`(m.org_id = ${app.orgId}::uuid
  ${channelId ? sql`and m.channel_id = ${channelId}::uuid` : sql``}
  and exists (select 1 from ${channels} c where c.id = m.channel_id and c.org_id = m.org_id and ${isInSql(view)})
  and ${inTime(view, sql`m.created_at`)} and ${standing(view)} and ${isMessageSql})`;

/** Over `issues` as `t`. */
export const taskOfViewSql = (app: AppRef, { view }: ViewPlace) => sql`(t.org_id = ${app.orgId}::uuid
  and ${taskSeenSql("t", who(view), false)} and ${inRoomSql(sql`t.channel_id`)}
  and ${inTime(view, sql`t.created_at`)} and ${standing(view)})`;

/** Over `wiki_pages` as `w`. */
export const pageOfViewSql = (app: AppRef, { view }: ViewPlace) => sql`(w.org_id = ${app.orgId}::uuid
  and w.deleted_at is null and ${inTime(view, sql`w.created_at`)} and ${standing(view)}
  and exists (select 1 from ${wikiPages} where ${wikiPages.id} = w.id and ${wikiPageVisibleSql(who(view), false)}))`;

/**
 * Over `artifacts`: it lives in no direct conversation, nor in what was said about a task or a file of one. A file that was
 * shared past it, with everyone or with the person, is theirs to see wherever it lives.
 */
const isOutOfDirectSql = sql`(${artifacts.channelId} is null or exists (
  select 1 from ${channels} c where c.id = ${artifacts.channelId} and (${isRoomSql("c")}
    or (c.kind = 'task' and exists (select 1 from ${issues} ti
      where ti.conversation_channel_id = c.id and ${inRoomSql(sql`ti.channel_id`)}))
    or (c.kind = 'file' and exists (select 1 from ${artifacts} af
      where af.conversation_channel_id = c.id and ${inRoomSql(sql`af.channel_id`)})))))`;
/** Over `artifacts` as `a`. */
export const fileOfViewSql = (app: AppRef, { view }: ViewPlace) => sql`(a.org_id = ${app.orgId}::uuid and ${isFileSql}
  and ${inTime(view, sql`a.created_at`)} and ${standing(view)}
  and exists (select 1 from ${artifacts} where ${artifacts.id} = a.id and ${fileSeenSql(who(view), undefined, false)}
    and (${fileSharedSql(who(view), false)} or ${isOutOfDirectSql})))`;

/** What a read in a person's name was of, for whoever is told that they didn't lend it. */
export type ViewAsked = "channels" | "files" | "wiki" | "tasks" | "workspace";
export const viewNotLent = (what: ViewAsked) => refusal("not_lent", { what, reason: "view" });

/**
 * A person's view for this call, or null where they lend none that it may use. "While I use it": in a call that person is
 * behind. "Also when I'm away": also in what nobody is behind. Never in a call that somebody else is behind.
 */
export async function viewOf(db: Executor, app: AppRef, caller: AppCaller, person: string): Promise<LentView | null> {
  const present = presentIn(caller);
  if (present && present !== person) return null;
  const isAway = present === null;
  const [row] = rowsOf<{ id: string }>(
    await db.execute(sql`select lv.id from ${views} lv where lv.app_id = ${app.id}::uuid and lv.org_id = ${app.orgId}::uuid
      and lv.user_id = ${person} ${isAway ? sql`and lv.away` : sql``} and ${viewLentSql}`),
  );
  return row ? { id: row.id, person, isAway } : null;
}

export interface ViewChannel {
  id: string;
  name: string;
  private: boolean;
}
/** The channels a view covers, by their ids, those after `after`. */
export async function channelsOfView(
  db: Executor,
  app: AppRef,
  view: LentView,
  { after, limit }: { after?: string; limit: number },
): Promise<ViewChannel[]> {
  return rowsOf<ViewChannel>(
    await db.execute(sql`select c.id, c.name, c.visibility = 'private' as private from ${channels} c
      where ${channelOfViewSql(app, { view })}
        ${after ? sql`and c.id > ${after}::uuid` : sql``} order by c.id limit ${limit}`),
  );
}
/** Over `channels` as `c`: one that a view covers. */
export const channelOfViewSql = (app: AppRef, { view }: Pick<ViewPlace, "view">) =>
  sql`(c.org_id = ${app.orgId}::uuid and ${isInSql(view)} and ${standing(view)})`;
/** Whether it is one of them. */
export async function isOfView(db: Executor, app: AppRef, { view, channelId }: ViewPlace): Promise<boolean> {
  const [found] = rowsOf(
    await db.execute(sql`select 1 from ${channels} c where c.id = ${channelId}::uuid
      and ${channelOfViewSql(app, { view })}`),
  );
  return found !== undefined;
}
