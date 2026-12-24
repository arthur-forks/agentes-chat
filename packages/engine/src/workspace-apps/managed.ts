/** Every app a person looks after, whatever its state (ADR 0401 §5): their own, and all of them for `manage_apps`. */
import { and, asc, type Database, eq, schema, sql } from "@agenteschat/db";
import { can, requireActiveMembership } from "../organizations";
import { areAppsOn } from "../tools/scopes";
import { appOfferings } from "./offers";
import { type AppLevel, appLevelSql, asksSql, isDraftSql } from "./seen";
import { type AppState, stateColumns, stateOf } from "./standing";

const { users, workspaceApps, workspaceAppVersions } = schema;

export interface ManagedApp {
  id: string;
  handle: string;
  name: string;
  draft: boolean;
  /** Null: nobody's, once their account is gone. */
  owner: { id: string; name: string } | null;
  standing: AppState;
  /** The number of its live Version. Null: none is live yet. */
  version: number | null;
  /** Whether it has a page, and what the person may do there. Null: it isn't open to them, who manage it. */
  hasPage: boolean;
  level: AppLevel | null;
  /** Whom it is open to beside its owner. */
  audience: { everyone: boolean; roles: number; people: number };
  /** How many tools its live Version has, and how many of them agents may be given. */
  tools: number;
  offered: number;
  /** Whether it asks to reach something now. */
  asks: boolean;
}

const inAudience = (which: string) =>
  sql<number>`(select count(*)::int from workspace_app_audience aud
    where aud.app_id = workspace_apps.id and ${sql.raw(which)})`;

/** By name, the Archived ones last. `app`: only that one, by its id. */
export async function managedApps(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
  app?: string,
): Promise<ManagedApp[]> {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!areAppsOn()) return [];
  const [rows, offerings] = await Promise.all([
    db
      .select({
        id: workspaceApps.id,
        handle: workspaceApps.handle,
        name: workspaceApps.name,
        draft: isDraftSql,
        ownerId: users.id,
        ownerName: users.name,
        version: workspaceAppVersions.number,
        kitMajor: workspaceAppVersions.kitMajor,
        level: appLevelSql(userId),
        everyone: inAudience("aud.user_id is null and aud.role_id is null"),
        roles: inAudience("aud.role_id is not null"),
        people: inAudience("aud.user_id is not null"),
        tools: sql<number>`coalesce(jsonb_array_length(${workspaceAppVersions.declaration} -> 'tools'), 0)`,
        asks: asksSql,
        ...stateColumns(),
      })
      .from(workspaceApps)
      .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
      .leftJoin(users, eq(users.id, workspaceApps.ownerUserId))
      .where(
        and(
          eq(workspaceApps.orgId, orgId),
          app === undefined ? undefined : eq(workspaceApps.id, app),
          can(membership, "manage_apps") ? undefined : eq(workspaceApps.ownerUserId, userId),
        ),
      )
      .orderBy(
        sql`${workspaceApps.archivedAt} is not null`,
        sql`lower(${workspaceApps.name})`,
        asc(workspaceApps.handle),
      ),
    appOfferings(db, orgId, app === undefined ? undefined : [app]),
  ]);
  const offered = new Map(offerings.map(({ app, tools }) => [app.id, tools.length]));
  return rows.map(({ ownerId, ownerName, kitMajor, everyone, roles, people, ...row }) => {
    const { id, handle, name, draft, version, level, tools, asks } = row;
    return {
      ...{ id, handle, name, draft, version, level, tools, asks },
      owner: ownerId === null ? null : { id: ownerId, name: ownerName ?? "" },
      standing: stateOf(row),
      hasPage: kitMajor !== null,
      audience: { everyone: everyone > 0, roles, people },
      offered: offered.get(row.id) ?? 0,
    };
  });
}
