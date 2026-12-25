/**
 * The apps made in a workspace, as its connectors screen lists them (ADR 0401 §5, ADR 0408 §11): every one a person looks
 * after, whatever its state (their own, and all of them for `manage_apps`), and those with only tools that they may use.
 */
import { APP_LINE_CHARS } from "@agenteschat/adapters";
import { and, asc, type Database, eq, isNotNull, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { listsAgentTo } from "../audience";
import { oneLine } from "../mail/text";
import { can, type Membership, requireActiveMembership } from "../organizations";
import { areAppsOn } from "../tools/scopes";
import type { DeclaredAccount } from "./accounts/approved";
import { signedInAt } from "./deletion/log-out";
import { agentsWithApps, appOfferings } from "./offers";
import { type AppLevel, appLevelSql, asksSql, isDraftSql, isThereSql, seesAppSql } from "./seen";
import { type AppState, isAppHeld, stateColumns, stateOf } from "./standing";

const { users, workspaceApps, workspaceAppVersions } = schema;

/** What anyone who has the app in the list reads of it. */
export interface MadeApp {
  id: string;
  handle: string;
  name: string;
  /** What it is for, in its live Version's own words. Null: none is live yet. */
  description: string | null;
  /** Null: nobody's, once their account is gone. */
  owner: { id: string; name: string } | null;
  /** How many tools its live Version has, how many of them agents may be given, and how many agents have any. */
  tools: number;
  offered: number;
  agents: number;
}

/** One that is a Connector to whoever may use it, and that somebody else looks after. */
export interface UsableApp extends MadeApp {
  paused: boolean;
}

export interface ManagedApp extends MadeApp {
  draft: boolean;
  standing: AppState;
  /** The number of its live Version. Null: none is live yet. */
  version: number | null;
  /** Whether it has a page, and what the person may do there. Null: it isn't open to them, who manage it. */
  hasPage: boolean;
  level: AppLevel | null;
  /** Whom it is open to beside its owner. */
  audience: { everyone: boolean; roles: number; people: number };
  /** Whether it asks to reach something now. */
  asks: boolean;
  /** The services where a sign-in it holds may stay listed once it is deleted. */
  signIns: string[];
}

type Asking = { orgId: string; userId: string };

const inAudience = (which: string) =>
  sql<number>`(select count(*)::int from workspace_app_audience aud
    where aud.app_id = workspace_apps.id and ${sql.raw(which)})`;

/**
 * The workspace's apps among `which`, by name with the Archived ones last. `app`: only that one, by its id. `counts`: the
 * agents its count is of.
 */
async function made(
  db: Database,
  { orgId, userId }: Asking,
  which: SQL | undefined,
  { app, counts }: { app?: string; counts?: Parameters<typeof agentsWithApps>[3] } = {},
): Promise<ManagedApp[]> {
  const [rows, offerings] = await Promise.all([
    db
      .select({
        id: workspaceApps.id,
        handle: workspaceApps.handle,
        name: workspaceApps.name,
        description: sql<string | null>`${workspaceAppVersions.declaration} ->> 'description'`,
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
        accounts: sql<Record<string, DeclaredAccount> | null>`${workspaceAppVersions.declaration} -> 'accounts'`,
        ...stateColumns(),
      })
      .from(workspaceApps)
      .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
      .leftJoin(users, eq(users.id, workspaceApps.ownerUserId))
      .where(
        and(
          eq(workspaceApps.orgId, orgId),
          app === undefined ? undefined : eq(workspaceApps.id, app),
          which,
          isThereSql,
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
  const [agents, signIns] = await Promise.all([agentsWithApps(db, orgId, offerings, counts), signedInAt(db, rows)]);
  return rows.map(({ ownerId, ownerName, kitMajor, everyone, roles, people, ...row }) => {
    const { id, handle, name, draft, version, level, tools, asks } = row;
    const standing = stateOf(row);
    return {
      ...{ id, handle, name, draft, version, level, tools, asks },
      // Nothing its maker wrote is shown of one the operator holds, but its name (ADR 0414 §10).
      description: row.description === null || isAppHeld(standing) ? null : oneLine(row.description, APP_LINE_CHARS),
      owner: ownerId === null ? null : { id: ownerId, name: ownerName ?? "" },
      standing,
      hasPage: kitMajor !== null,
      audience: { everyone: everyone > 0, roles, people },
      offered: offered.get(id) ?? 0,
      agents: agents.get(id) ?? 0,
      signIns: signIns.get(id) ?? [],
    };
  });
}

/** Which apps a person of this membership looks after. Undefined: every one. */
const looksAfter = (membership: Membership, userId: string): SQL | undefined =>
  can(membership, "manage_apps") ? undefined : eq(workspaceApps.ownerUserId, userId);

/** Those the person looks after. `app`: only that one, by its id. */
export async function managedApps(db: Database, asking: Asking, app?: string): Promise<ManagedApp[]> {
  const which = looksAfter(await requireActiveMembership(db, asking.userId, asking.orgId), asking.userId);
  return areAppsOn() ? made(db, asking, which, { app }) : [];
}

/**
 * The Connectors made here that the person may use and somebody else looks after: live, open to them, with tools and no
 * page. One with a page is in their sidebar, and of one that isn't open to them they learn nothing. Nor of an agent that
 * is unlisted to them: its count leaves it out.
 */
export async function usableConnectors(db: Database, asking: Asking): Promise<UsableApp[]> {
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const own = looksAfter(membership, asking.userId);
  if (!areAppsOn() || !own) return [];
  const which = and(
    sql`(${own}) is not true`,
    isNull(workspaceApps.archivedAt),
    isNotNull(workspaceApps.liveVersionId),
    isNull(workspaceAppVersions.kitMajor),
    seesAppSql(asking.userId),
  );
  const apps = await made(db, asking, which, { counts: (agent) => listsAgentTo(agent, asking.userId, membership) });
  return apps
    .filter(({ tools }) => tools > 0)
    .map(({ id, handle, name, description, owner, tools, offered, agents, standing }) => ({
      ...{ id, handle, name, description, owner, tools, offered, agents },
      paused: standing.state === "paused",
    }));
}
