/**
 * An App conversation (ADR 0412 §12): one for each app, where whoever may have it changed asks for that and the agent that
 * builds it answers. It is a file's conversation (ADR 0199) for an app: a channel of kind `app` in no list, read by the
 * app's edit level alone (`appConversationReaderSql`), whose one root is never shown and whose replies are the conversation.
 */
import { and, type Database, type Executor, eq, notInArray, type SQL, schema, sql } from "@agenteschat/db";
import { caches } from "../../cache";
import { NotFoundError } from "../../errors";
import { agentsThatBuild } from "../guide";
import { appArchived } from "../requests";

const { channelMembers, channels, messages, users, workspaceApps } = schema;

/**
 * The agent that builds the app of the conversation `channelId`, while it is in it (`seatAppAgents`): what names nobody
 * there is for it, as in a task's conversation. An id, or null.
 */
export const appBuilderSql = (channelId: SQL) => sql`(select ba.id from ${workspaceApps} bw
    join ${schema.agents} ba on ba.id = bw.builder_agent_id and ba.archived_at is null
    join ${channelMembers} bm on bm.channel_id = bw.conversation_channel_id and bm.agent_id = ba.id
  where bw.conversation_channel_id = ${channelId})`;

export interface AppConversationRef {
  channelId: string;
  rootId: string;
}

/** Made on first use, under the app's row lock, so that two first uses make one. */
export async function ensureAppConversation(db: Database, appId: string): Promise<AppConversationRef> {
  return db.transaction(async (tx) => {
    const [app] = await tx.select().from(workspaceApps).where(eq(workspaceApps.id, appId)).for("update");
    if (!app || app.deletedAt || app.testOf)
      throw new NotFoundError("This workspace has no such app", "workspace_app.not_found");
    if (app.conversationChannelId && app.conversationRootId)
      return { channelId: app.conversationChannelId, rootId: app.conversationRootId };
    const [owner] = app.ownerUserId
      ? await tx.select({ id: users.id }).from(users).where(eq(users.id, app.ownerUserId))
      : [];
    const [channel] = await tx
      .insert(channels)
      .values({
        orgId: app.orgId,
        // Internal, never shown: unique in the workspace.
        name: `app-${app.id}`,
        kind: "app",
        visibility: "private",
        createdByUserId: owner?.id ?? null,
      })
      .returning({ id: channels.id });
    if (!channel) throw new Error("the conversation's channel was not kept");
    // Written directly: the root is never shown, indexed, routed or notified.
    const [root] = await tx
      .insert(messages)
      .values({
        orgId: app.orgId,
        channelId: channel.id,
        authorType: "person",
        authorUserId: owner?.id ?? null,
        body: `App: ${app.name}`.slice(0, 2_000),
        origin: "system",
        meta: { appConversation: { appId: app.id, name: app.name } },
      })
      .returning({ id: messages.id });
    if (!root) throw new Error("the conversation's root was not kept");
    await tx
      .update(workspaceApps)
      .set({ conversationChannelId: channel.id, conversationRootId: root.id })
      .where(eq(workspaceApps.id, app.id));
    await seatAppAgents(tx, app.orgId, channel.id);
    return { channelId: channel.id, rootId: root.id };
  });
}

/** An archived app's conversation stays to be read (ADR 0412 §12): what is asked for there, nobody could do. */
export async function requireAppToChange(db: Executor, channelId: string): Promise<void> {
  const [app] = await db
    .select({ archivedAt: workspaceApps.archivedAt })
    .from(workspaceApps)
    .where(eq(workspaceApps.conversationChannelId, channelId));
  if (app?.archivedAt) throw appArchived();
}

/**
 * Who of the agents is in an App conversation, before anything is said there: the one that built the app last, and with
 * `handles` those it names that may build apps. One that may no longer build leaves. Nothing in any other channel.
 */
export async function seatAppAgents(
  db: Executor,
  orgId: string,
  channelId: string,
  { handles = [] }: { handles?: readonly string[] } = {},
): Promise<void> {
  const [app] = await db
    .select({ builder: workspaceApps.builderAgentId })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.conversationChannelId, channelId)));
  if (!app) return;
  const building = await agentsThatBuild(db, orgId, "read_app");
  const ids = building.map(({ id }) => id);
  const left = await db
    .delete(channelMembers)
    .where(
      and(
        eq(channelMembers.channelId, channelId),
        ids.length > 0 ? notInArray(channelMembers.agentId, ids) : sql`${channelMembers.agentId} is not null`,
      ),
    )
    .returning({ agentId: channelMembers.agentId });
  const joining = building.filter(({ id, handle }) => id === app.builder || handles.includes(handle));
  const joined = joining.length
    ? await db
        .insert(channelMembers)
        .values(joining.map(({ id }) => ({ orgId, channelId, agentId: id })))
        .onConflictDoNothing()
        .returning({ agentId: channelMembers.agentId })
    : [];
  if (left.length + joined.length > 0) caches.channelMembers.delete(`${orgId}:${channelId}`);
  // Its search reaches the conversations it is in now.
  for (const { agentId } of [...left, ...joined]) caches.scopes.deletePrefix(`${orgId}:${agentId}:visible`);
}
