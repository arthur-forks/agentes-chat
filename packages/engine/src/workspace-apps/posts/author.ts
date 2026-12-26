/**
 * Whose a post of a Workspace app is, as whoever reads it is told (ADR 0409 §10): the app's name now, or its last one once
 * it was deleted, and whether there is still an app to open. Read by every list of messages, so it imports nothing of the
 * apps' own.
 */
import { and, type Executor, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { isThereSql } from "../seen";

const { workspaceAppPosts: posts, workspaceApps } = schema;

/** `meta.app` of a post, as it is shown. */
export interface PostedBy {
  id: string;
  name: string;
  /** Apart from an Integration app's (ADR 0251). */
  workspace: true;
  /** A path inside the app that the post links to. */
  link?: string;
  /** What its address is made of. Left out: the app was deleted. */
  handle?: string;
  archived?: true;
}

interface Posted {
  id: string;
  authorType: string;
  deletedAt?: Date | null;
  meta: Record<string, unknown>;
}
/** `meta.app` of a message that a Workspace app posted. */
export function workspaceAppOf({ authorType, meta }: Pick<Posted, "authorType" | "meta">): PostedBy | null {
  const app = authorType === "app" ? (meta.app as Partial<PostedBy> | undefined) : undefined;
  return app?.workspace === true && typeof app.id === "string" ? (app as PostedBy) : null;
}

/** The name of the app that posted this message, over the message's id. Null: none did. */
export const postedNameSql = (id: SQL): SQL =>
  sql`(select coalesce(wa.name, wp.app_name) from ${posts} wp left join ${workspaceApps} wa on wa.id = wp.app_id
    where wp.message_id = ${id})`;

/** By the messages' ids: none for one that no Workspace app posted. */
export async function postedBy(db: Executor, orgId: string, list: readonly Posted[]): Promise<Map<string, PostedBy>> {
  // A deleted one keeps nothing of its own (ADR 0336): what the app is called is kept apart.
  const its = list.filter((m) => m.authorType === "app" && (m.deletedAt || workspaceAppOf(m)));
  if (its.length === 0) return new Map();
  const rows = await db
    .select({
      id: posts.messageId,
      appId: posts.appId,
      kept: posts.appName,
      name: workspaceApps.name,
      // Of one that is there: a deleted app may still be on its way out.
      handle: sql<string | null>`case when ${isThereSql} then ${workspaceApps.handle} end`,
      archived: sql<boolean>`${workspaceApps.archivedAt} is not null and ${isThereSql}`,
    })
    .from(posts)
    .leftJoin(workspaceApps, eq(workspaceApps.id, posts.appId))
    .where(
      and(
        eq(posts.orgId, orgId),
        inArray(
          posts.messageId,
          its.map(({ id }) => id),
        ),
      ),
    );
  const now = new Map(rows.map((row) => [row.id, row]));
  return new Map(
    its.flatMap((message): [string, PostedBy][] => {
      const [app, row] = [workspaceAppOf(message), now.get(message.id)];
      const name = row?.name ?? row?.kept ?? app?.name;
      if (name === undefined) return [];
      const link = app?.link;
      const posted: PostedBy = {
        ...{ id: app?.id ?? row?.appId ?? "", name, workspace: true as const },
        // With no app to open, its page is nowhere.
        ...(row?.handle ? { handle: row.handle, ...(link ? { link } : {}) } : {}),
        ...(row?.archived ? { archived: true as const } : {}),
      };
      return [[message.id, posted]];
    }),
  );
}
