/**
 * Which app made a file, a wiki page or a task (ADR 0409 §9), as whoever reads it is told: by its name now, or its last one
 * once it was deleted. Read by the Drive, the wiki and the tasks, so it imports nothing of the apps' own.
 */
import { and, type Executor, eq, inArray, type SQL, schema, sql } from "@agenteschat/db";

const {
  workspaceAppMade: made,
  workspaceAppPosts: posts,
  workspaceAppPostedFiles: postedFiles,
  workspaceApps,
} = schema;

/** The app that made each of these, by the thing's id. None for what no app made. */
export async function appNamesOf(
  db: Executor,
  orgId: string,
  ids: readonly (string | false | null | undefined)[],
): Promise<Map<string, string>> {
  const its = [...new Set(ids.flatMap((id) => id || []))];
  if (its.length === 0) return new Map();
  const rows = await db
    .select({ id: made.id, kept: made.appName, name: workspaceApps.name })
    .from(made)
    .leftJoin(workspaceApps, eq(workspaceApps.id, made.appId))
    .where(and(eq(made.orgId, orgId), inArray(made.id, its)));
  return new Map(rows.map(({ id, kept, name }) => [id, name ?? kept]));
}

/** The app each of these files was posted by, by its name: a file's own row knows only an id, of an app that may be gone. */
async function postedFileApps(db: Executor, orgId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: postedFiles.artifactId, kept: posts.appName, name: workspaceApps.name })
    .from(postedFiles)
    .innerJoin(posts, eq(posts.messageId, postedFiles.messageId))
    .leftJoin(workspaceApps, eq(workspaceApps.id, posts.appId))
    .where(and(eq(postedFiles.orgId, orgId), inArray(postedFiles.artifactId, [...ids])));
  return new Map(rows.map(({ id, kept, name }) => [id, name ?? kept]));
}

/** The app that posted or made each of these files. */
export async function fileAppNames(db: Executor, orgId: string, ids: readonly string[]): Promise<Map<string, string>> {
  return new Map([...(await postedFileApps(db, orgId, ids)), ...(await appNamesOf(db, orgId, ids))]);
}

/** Over the id of a thing: whether this very app made it. Asked in the statement that writes. */
export const madeBySql = (thing: SQL, appId: string): SQL =>
  sql`exists (select 1 from ${made} mine where mine.id = ${thing} and mine.app_id = ${appId}::uuid)`;
