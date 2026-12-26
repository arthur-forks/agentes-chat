/** What people see of an App conversation beside its app (ADR 0412 §12), and what each of them has yet to read there. */
import { type Database, type Executor, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { ForbiddenError } from "../../errors";
import { quietNoticeSql } from "../../notices";
import { closedRefusal, orgStanding } from "../../standing";
import { appConversationReaders } from "../../task-access";
import { unreadOfThread } from "../../threads";
import { agentsThatBuild } from "../guide";
import { type AppPageAsking, openAppTo } from "../page";
import { appHeld, isAppHeld } from "../standing";
import { type AppConversationRef, ensureAppConversation } from "./place";

export * from "./brief";
export * from "./place";
export * from "./ref";

const { agentRuns, messages, workspaceApps } = schema;

/** What stands around the conversation, beside the app. */
export interface AppConversation {
  app: { id: string; handle: string; name: string };
  /** Null: nobody has said anything yet. */
  conversation: AppConversationRef | null;
  count: number;
  unread: number;
  mentions: number;
  /** An agent is at work in it now. */
  working: boolean;
  /** Who reads it: the app's owner and whoever may have it changed. */
  readerIds: string[];
  /** The agent that what names nobody goes to. Null: none builds this app now. */
  builder: { id: string; name: string; handle: string } | null;
  /** The app is archived: what was said is there to read, and nothing more is written (`requireAppToChange`). */
  isArchived: boolean;
}

/** The app, for a person who may have it changed: whoever manages the workspace's apps alone reads nothing said there. */
export async function talkingOf(db: Database, asking: Pick<AppPageAsking, "orgId" | "userId" | "app">) {
  const { app, viewer, standing } = await openAppTo(db, asking);
  if (viewer.level !== "edit" || app.test)
    throw new ForbiddenError("Only whoever may change the app reads its conversation", "workspace_app.not_editor");
  if (isAppHeld(standing)) throw appHeld();
  return { ...app, isArchived: standing.state === "archived" };
}

export async function appConversation(
  db: Database,
  asking: Pick<AppPageAsking, "orgId" | "userId" | "app">,
): Promise<AppConversation> {
  const { id, orgId, handle, name, isArchived } = await talkingOf(db, asking);
  const [row] = await db
    .select({
      builder: workspaceApps.builderAgentId,
      channelId: workspaceApps.conversationChannelId,
      rootId: workspaceApps.conversationRootId,
    })
    .from(workspaceApps)
    .where(eq(workspaceApps.id, id));
  const conversation = row?.channelId && row.rootId ? { channelId: row.channelId, rootId: row.rootId } : null;
  const [building, said, unread, readerIds] = await Promise.all([
    row?.builder ? agentsThatBuild(db, orgId, "read_app", eq(schema.agents.id, row.builder)) : [],
    conversation ? saidIn(db, orgId, conversation) : { count: 0, working: false },
    conversation ? unreadOfThread(db, asking.userId, orgId, conversation.rootId) : { unread: 0, mentions: 0 },
    appConversationReaders(db, { appId: id }),
  ]);
  const [builder] = building;
  return {
    app: { id, handle, name },
    conversation,
    ...said,
    ...unread,
    readerIds,
    builder: builder ? { id: builder.id, name: builder.name, handle: builder.handle } : null,
    isArchived,
  };
}

/** The same, made when there is none yet: the person is about to say something. */
export async function openAppConversation(
  db: Database,
  asking: Pick<AppPageAsking, "orgId" | "userId" | "app">,
): Promise<AppConversation> {
  const closed = closedRefusal(await orgStanding(db, asking.orgId));
  if (closed) throw closed;
  const { id } = await talkingOf(db, asking);
  await ensureAppConversation(db, id);
  return appConversation(db, asking);
}

async function saidIn(db: Executor, orgId: string, { channelId, rootId }: AppConversationRef) {
  const [found] = rowsOf<{ count: number | string; working: boolean }>(
    await db.execute(sql`select
        (select count(*) from ${messages} m where m.org_id = ${orgId}::uuid and m.channel_id = ${channelId}::uuid
          and m.thread_id = ${rootId}::uuid and m.deleted_at is null and not ${quietNoticeSql(sql`m.meta`)}) as count,
        exists (select 1 from ${agentRuns} r where r.org_id = ${orgId}::uuid and r.channel_id = ${channelId}::uuid
          and r.status in ('queued', 'running', 'waiting_approval', 'waiting_input')) as working`),
  );
  return { count: Number(found?.count ?? 0), working: found?.working === true };
}
