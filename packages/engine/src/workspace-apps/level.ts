/** The one rule for what a person may do with an app (`seen.ts`). It imports none of ours, so that whatever says who reads a thing may ask it. */
import { type SQL, type schema, sql } from "@agenteschat/db";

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
