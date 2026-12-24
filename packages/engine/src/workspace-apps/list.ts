/**
 * A person's Workspace apps in their own order, for the sidebar, the page that lists them, search and "Go to…" (ADR 0401
 * §8, ADR 0260's addendum of 2026-12-21).
 */
import { and, asc, type Database, eq, isNotNull, isNull, schema, sql } from "@agenteschat/db";
import { audienceSql } from "../audience";
import { appNoticeCounts } from "../notifications";
import { requirePermission } from "../organizations";
import { areAppsOn } from "../tools/scopes";
import { appAskerRefusal } from "./apps";
import { agentsThatBuild } from "./guide";
import { type AppLevel, appLevelSql, isDraftSql, seesAppSql } from "./seen";
import { actsSql } from "./standing";

const { workspaceAppPlaces, workspaceApps, workspaceAppVersions } = schema;

export const APP_PLACES = ["shown", "more", "hidden"] as const satisfies readonly schema.WorkspaceAppPlace[];
/** How many apps start in sight: a new one goes to "More apps" once this many are. */
export const APPS_IN_SIGHT = 6;

export interface ListedApp {
  id: string;
  handle: string;
  name: string;
  draft: boolean;
  /** What the person may do with it. */
  level: AppLevel;
  state: "live" | "paused";
  place: schema.WorkspaceAppPlace;
  /** What of it waits on the person, and what only informs and they didn't read: none while they mute it. */
  waiting: number;
  unread: number;
  muted: boolean;
}
export interface AppList {
  /** Whether this server runs Workspace apps. */
  on: boolean;
  /** Null: this person may not ask for an app. `agentIds`: the agents they may ask, by name. */
  ask: { agentIds: string[] } | null;
  apps: ListedApp[];
}

/** The apps a person sees that have a page to open, in their order: the ones they never placed come last, oldest first. */
export async function listWorkspaceApps(db: Database, orgId: string, userId: string): Promise<AppList> {
  await requirePermission(db, userId, orgId, "read");
  if (!areAppsOn()) return { on: false, ask: null, apps: [] };
  const [rows, refusal, counts] = await Promise.all([
    db
      .select({
        id: workspaceApps.id,
        handle: workspaceApps.handle,
        name: workspaceApps.name,
        draft: isDraftSql,
        level: sql<AppLevel>`${appLevelSql(userId)}`,
        acts: actsSql(),
        place: workspaceAppPlaces.place,
      })
      .from(workspaceApps)
      .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
      .leftJoin(
        workspaceAppPlaces,
        and(eq(workspaceAppPlaces.appId, workspaceApps.id), eq(workspaceAppPlaces.userId, userId)),
      )
      .where(
        and(
          eq(workspaceApps.orgId, orgId),
          isNull(workspaceApps.archivedAt),
          seesAppSql(userId),
          isNotNull(workspaceAppVersions.kitMajor),
        ),
      )
      .orderBy(sql`${workspaceAppPlaces.position} asc nulls last`, asc(workspaceApps.createdAt), asc(workspaceApps.id)),
    appAskerRefusal(db, orgId, userId),
    appNoticeCounts({ db }, orgId, userId),
  ]);
  let inSight = rows.filter(({ place }) => place === "shown").length;
  const apps: ListedApp[] = [];
  for (const { place, acts, ...app } of rows) {
    apps.push({
      ...app,
      state: acts ? "live" : "paused",
      place: place ?? (inSight < APPS_IN_SIGHT ? "shown" : "more"),
      ...(counts?.[app.id] ?? { waiting: 0, unread: 0, muted: false }),
    });
    if (!place) inSight++;
  }
  if (refusal) return { on: true, ask: null, apps };
  const reach = audienceSql("agents", sql`${userId}::text`, { plan: false });
  const agents = await agentsThatBuild(db, orgId, "create_app", reach);
  return { on: true, ask: { agentIds: agents.map(({ id }) => id) }, apps };
}

/**
 * Keeps where the person put their apps, in this order. An app they don't see is left out, and one that isn't named (made
 * meanwhile) keeps its place.
 */
export async function arrangeWorkspaceApps(
  db: Database,
  orgId: string,
  userId: string,
  arrangement: readonly { id: string; place: schema.WorkspaceAppPlace }[],
): Promise<AppList> {
  await requirePermission(db, userId, orgId, "read");
  if (arrangement.length > 0) {
    const wanted = sql`(select distinct on (id) id::uuid, place, position from jsonb_to_recordset(${JSON.stringify(
      arrangement.map((one, position) => ({ ...one, position })),
    )}::jsonb) as t(id text, place text, position int) order by id, position) w`;
    // In the apps' order: two devices that arrange at once take the same rows in turn, and neither deadlocks.
    await db.execute(sql`
      insert into ${workspaceAppPlaces} (org_id, app_id, user_id, place, position)
      select ${workspaceApps.orgId}, ${workspaceApps.id}, ${userId}, w.place, w.position
      from ${workspaceApps} join ${wanted} on w.id = ${workspaceApps.id}
      where ${and(eq(workspaceApps.orgId, orgId), seesAppSql(userId))}
      order by ${workspaceApps.id}
      on conflict (app_id, user_id) do update set place = excluded.place, position = excluded.position`);
  }
  return listWorkspaceApps(db, orgId, userId);
}
