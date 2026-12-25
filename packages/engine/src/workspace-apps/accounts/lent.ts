/** What the workspace's apps hold of one person, for their own settings (ADR 0409 §8). Nobody else reads it. */
import { and, asc, type Database, eq, inArray, isNotNull, isNull, or, schema, sql } from "@agenteschat/db";
import { requirePermission } from "../../organizations";
import { areAppsOn } from "../../tools/scopes";
import { isThereSql, seesAppSql } from "../seen";
import { holdsSql } from "./own";

const {
  workspaceAppAccounts: accounts,
  workspaceAppNoticePeople: people,
  workspaceApps,
  workspaceAppViews: views,
} = schema;

export interface LentApp {
  app: { id: string; handle: string; name: string };
  archived: boolean;
  /** It isn't open to them any more, and is listed for what it read in their name until then. */
  closed: boolean;
  muted: boolean;
  /** Their own accounts it was lent. */
  accounts: { account: string; away: boolean; needsReconnect: boolean }[];
  /** What they see of the workspace, where they lend it. */
  view: { away: boolean } | null;
}

/** Every app that is open to them, and one that is Archived or closed to them for as long as it holds something of theirs. */
export async function listLentApps(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
): Promise<LentApp[]> {
  await requirePermission(db, userId, orgId, "read");
  if (!areAppsOn()) return [];
  const isTheirs = eq(accounts.personUserId, userId);
  const isOpen = seesAppSql(userId);
  const apps = await db
    .select({ app: workspaceApps, mutedAt: people.mutedAt, isOpen })
    .from(workspaceApps)
    .leftJoin(people, and(eq(people.appId, workspaceApps.id), eq(people.userId, userId), isNotNull(people.mutedAt)))
    .where(
      and(
        ...[eq(workspaceApps.orgId, orgId), isThereSql],
        or(and(isOpen, isNull(workspaceApps.archivedAt)), holdsSql(sql`${workspaceApps.id}`, userId)),
      ),
    )
    .orderBy(asc(sql`lower(${workspaceApps.name})`), asc(workspaceApps.id));
  const ids = apps.map(({ app }) => app.id);
  if (ids.length === 0) return [];
  const [lent, seen] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(inArray(accounts.appId, ids), isTheirs))
      .orderBy(asc(accounts.account)),
    db
      .select()
      .from(views)
      .where(and(inArray(views.appId, ids), eq(views.userId, userId))),
  ]);
  return apps.map(({ app: { id, handle, name, archivedAt }, mutedAt, isOpen }) => ({
    app: { id, handle, name },
    archived: archivedAt !== null,
    closed: !isOpen,
    muted: mutedAt !== null,
    accounts: lent.flatMap(({ appId, account, away, broken }) =>
      appId === id ? [{ account, away, needsReconnect: broken !== null }] : [],
    ),
    view: seen.flatMap(({ appId, away }) => (appId === id ? [{ away }] : []))[0] ?? null,
  }));
}
