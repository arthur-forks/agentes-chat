/**
 * Whose a post of a Workspace app is, as whoever reads it is told (ADR 0409 §10): the app's name now, or its last one once
 * it was deleted, and whether there is still an app to open. Read by every list of messages, so it imports nothing of the
 * apps' own.
 */
import { and, type Executor, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";
import { isThereSql } from "../seen";

const { workspaceAppPostedFiles: postedFiles, workspaceAppPosts: posts, workspaceApps } = schema;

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
  meta: Record<string, unknown>;
}
/** `meta.app` of a message that a Workspace app posted. */
export function workspaceAppOf({ authorType, meta }: Omit<Posted, "id">): PostedBy | null {
  const app = authorType === "app" ? (meta.app as Partial<PostedBy> | undefined) : undefined;
  return app?.workspace === true && typeof app.id === "string" ? (app as PostedBy) : null;
}

/** The name of the app that posted this message, over the message's id. Null: none did. */
export const postedNameSql = (id: SQL): SQL =>
  sql`(select coalesce(wa.name, wp.app_name) from ${posts} wp left join ${workspaceApps} wa on wa.id = wp.app_id
    where wp.message_id = ${id})`;

/** By the messages' ids: none for one that no Workspace app posted. */
export async function postedBy(db: Executor, orgId: string, list: readonly Posted[]): Promise<Map<string, PostedBy>> {
  const its = list.flatMap((message) => {
    const app = workspaceAppOf(message);
    return app ? [{ id: message.id, app }] : [];
  });
  if (its.length === 0) return new Map();
  const rows = await db
    .select({
      id: posts.messageId,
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
    its.map(({ id, app: { id: appId, name, link } }) => {
      const row = now.get(id);
      return [
        id,
        {
          ...{ id: appId, name: row?.name ?? row?.kept ?? name, workspace: true as const },
          // With no app to open, its page is nowhere.
          ...(row?.handle ? { handle: row.handle, ...(link ? { link } : {}) } : {}),
          ...(row?.archived ? { archived: true as const } : {}),
        },
      ];
    }),
  );
}

/** The app each of these files was posted by, by its name: a file's own row knows only an id, of an app that may be gone. */
export async function postedFileApps(
  db: Executor,
  orgId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: postedFiles.artifactId, kept: posts.appName, name: workspaceApps.name })
    .from(postedFiles)
    .innerJoin(posts, eq(posts.messageId, postedFiles.messageId))
    .leftJoin(workspaceApps, eq(workspaceApps.id, posts.appId))
    .where(and(eq(postedFiles.orgId, orgId), inArray(postedFiles.artifactId, [...ids])));
  return new Map(rows.map(({ id, kept, name }) => [id, name ?? kept]));
}
