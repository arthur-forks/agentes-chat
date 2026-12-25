/** What the workspace's apps hold of one person, for their own settings (ADR 0409 §8). Nobody else reads it. */
import { and, asc, type Database, eq, inArray, isNotNull, isNull, or, schema, sql } from "@agenteschat/db";
import { requirePermission } from "../../organizations";
import { areAppsOn } from "../../tools/scopes";
import { isThereSql, seesAppSql } from "../seen";

const { workspaceAppAccounts: accounts, workspaceAppNoticePeople: people, workspaceApps } = schema;

export interface LentApp {
  app: { id: string; handle: string; name: string };
  archived: boolean;
  muted: boolean;
  /** Their own accounts it was lent. */
  accounts: { account: string; away: boolean; needsReconnect: boolean }[];
}

/** Every app that is open to them, and an Archived one for as long as it holds something of theirs. */
export async function listLentApps(
  db: Database,
  { orgId, userId }: { orgId: string; userId: string },
): Promise<LentApp[]> {
  await requirePermission(db, userId, orgId, "read");
  if (!areAppsOn()) return [];
  const isTheirs = eq(accounts.personUserId, userId);
  const holds = sql`exists (${db
    .select({ one: sql`1` })
    .from(accounts)
    .where(and(eq(accounts.appId, workspaceApps.id), isTheirs))})`;
  const apps = await db
    .select({ app: workspaceApps, mutedAt: people.mutedAt })
    .from(workspaceApps)
    .leftJoin(people, and(eq(people.appId, workspaceApps.id), eq(people.userId, userId), isNotNull(people.mutedAt)))
    .where(
      and(eq(workspaceApps.orgId, orgId), isThereSql, seesAppSql(userId), or(isNull(workspaceApps.archivedAt), holds)),
    )
    .orderBy(asc(sql`lower(${workspaceApps.name})`), asc(workspaceApps.id));
  const ids = apps.map(({ app }) => app.id);
  const lent =
    ids.length > 0
      ? await db
          .select()
          .from(accounts)
          .where(and(inArray(accounts.appId, ids), isTheirs))
          .orderBy(asc(accounts.account))
      : [];
  return apps.map(({ app: { id, handle, name, archivedAt }, mutedAt }) => ({
    app: { id, handle, name },
    archived: archivedAt !== null,
    muted: mutedAt !== null,
    accounts: lent.flatMap(({ appId, account, away, broken }) =>
      appId === id ? [{ account, away, needsReconnect: broken !== null }] : [],
    ),
  }));
}
