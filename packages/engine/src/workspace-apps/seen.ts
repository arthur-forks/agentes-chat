/**
 * Whom a Workspace app is open to (ADR 0401 §5, §7): the one rule for every list of apps, for opening a page, for having
 * one changed and for what a call is told of its caller.
 */
import { and, type Executor, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { UUID } from "../authority";
import { can, type Membership } from "../organizations";

const { workspaceApps } = schema;

export type AppLevel = schema.WorkspaceAppLevel;

/**
 * What the person may do with the app, over a row of `workspace_apps`: its owner edits, and anyone else has the most that
 * the audience gives them by name, by a role or as everyone. Null: the app isn't open to them. `userId` may be a column,
 * to ask it of many people at once.
 */
export const appLevelSql = (userId: string | SQL): SQL<AppLevel | null> => sql<AppLevel | null>`case
  when workspace_apps.owner_user_id = ${userId} then 'edit'
  else (select case when bool_or(aud.level = 'edit') then 'edit' when count(*) > 0 then 'use' end
    from workspace_app_audience aud
    where aud.app_id = workspace_apps.id
      and (aud.user_id = ${userId}
        or (aud.user_id is null and aud.role_id is null)
        or exists (select 1 from organization_member_roles held
          where held.org_id = aud.org_id and held.role_id = aud.role_id and held.user_id = ${userId})))
  end`;

/**
 * Whether a person may lend an app something of theirs now, over the columns of whatever row says that they did: a member
 * whose account is in use (ADR 0414 §5), and whom the app is open to. What isn't so now may be so again.
 */
export const lendsNowSql = ({ orgId, person, appId }: Record<"orgId" | "person" | "appId", SQL>): SQL<boolean> =>
  sql<boolean>`(exists (
  select 1 from organization_members mine join users u on u.id = mine.user_id
    where mine.org_id = ${orgId} and mine.user_id = ${person} and u.blocked_at is null and u.deletion_due_at is null)
  and (select ${appLevelSql(person)} from workspace_apps where workspace_apps.id = ${appId}) is not null)`;

/** Whether the workspace has the app. */
export const isAppOfOrg = async (db: Executor, orgId: string, id: string): Promise<boolean> => {
  const its = and(eq(workspaceApps.orgId, orgId), eq(workspaceApps.id, id), isThereSql);
  return (await db.select({ id: workspaceApps.id }).from(workspaceApps).where(its)).length > 0;
};

/** Over a row of `workspace_apps`: whether the app is there at all for the person. */
export const seesAppSql = (userId: string): SQL<boolean> => sql<boolean>`(${appLevelSql(userId)}) is not null`;
export const editsAppSql = (userId: string): SQL<boolean> => sql<boolean>`(${appLevelSql(userId)}) = 'edit'`;

/** Over a row of `workspace_apps`: a Draft is an app nobody but its owner may use (ADR 0401 §7). */
export const isDraftSql: SQL<boolean> = sql<boolean>`not exists (
  select 1 from workspace_app_audience aud where aud.app_id = workspace_apps.id)`;

/** Over a row of `workspace_apps`: whether it has a request that nobody decided yet. */
export const asksSql: SQL<boolean> = sql<boolean>`exists (
  select 1 from workspace_app_requests asked where asked.app_id = workspace_apps.id and asked.status = 'pending')`;

/** Who looks after an app, whatever its audience: its owner, and whoever manages the workspace's apps. */
export const managesApp = (membership: Membership, userId: string, ownerUserId: string | null): boolean =>
  can(membership, "manage_apps") || ownerUserId === userId;

/** Over a row of `workspace_apps`: it wasn't deleted. The row of one that was stays until all of it is gone (ADR 0414 §6). */
export const isKeptSql: SQL = isNull(workspaceApps.deletedAt);
/** Over one: it is an app, and not the row that a test of a Version keeps its data by (`tests/state.ts`). */
export const isAppSql: SQL = isNull(workspaceApps.testOf);
/** Over one: the workspace has the app. Whatever lists apps or finds one asks this, or `isAppSql` and that it isn't Archived. */
export const isThereSql: SQL = sql`(${isKeptSql} and ${isAppSql})`;

/** The workspace's app by its handle or its id. */
export const appNamed = (orgId: string, app: string) =>
  and(
    eq(workspaceApps.orgId, orgId),
    UUID.test(app) ? eq(workspaceApps.id, app) : eq(workspaceApps.handle, app),
    isThereSql,
  );
