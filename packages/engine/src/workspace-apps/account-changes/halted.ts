/** The changes of accounts that an app's code never took, as the inbox tells of them: by the rules of Halted executions. */
import { APP_HALTED_MS, APP_HALTED_REMIND_MS } from "@agenteschat/adapters";
import { and, type Executor, eq, isNotNull, isNull, lte, sql } from "@agenteschat/db";
import type { AppRef } from "../database/records";
import type { HaltedGroup } from "../executions/halted";
import { holdApp } from "../executions/state";
import { isAppSql } from "../seen";
import { actsSql } from "../standing";
import { type AppAccountChangeDeps, changes, workspaceApps } from "./state";

/** What is Halted of one app, or of all of them, by account. Of an Archived app nothing waits for anybody. */
export async function haltedChangeGroups(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const { appId, orgId, account, haltedAt, remindedAt } = changes;
  const rows = await db
    .select({
      ...{ appId, orgId, account, acts: actsSql() },
      count: sql<number>`count(*)::int`,
      newest: sql<Date>`max(${haltedAt})`.mapWith(haltedAt),
      unreminded: sql<Date | null>`min(${haltedAt}) filter (where ${remindedAt} is null)`.mapWith(haltedAt),
    })
    .from(changes)
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(
        isNotNull(haltedAt),
        isAppSql,
        isNull(workspaceApps.archivedAt),
        app && and(eq(appId, app.id), eq(orgId, app.orgId)),
      ),
    )
    .groupBy(appId, orgId, account, workspaceApps.id);
  return rows.map(({ account: name, ...group }) => ({
    ...group,
    // No Durable function has a name with a space in it.
    key: `account ${name}`,
    says: { account: name },
    remindedNow: (now) =>
      db
        .update(changes)
        .set({ remindedAt: now })
        .where(and(eq(appId, group.appId), eq(account, name), isNotNull(haltedAt), isNull(remindedAt))),
  }));
}

/** Lets go of the ones that have been Halted for 30 days, a day after the reminder at the earliest. */
export async function dropForgottenChanges(
  { db }: AppAccountChangeDeps,
  now: Date,
  told: (tx: Executor, dropped: { app: AppRef; count: number; account: string | null }) => Promise<unknown>,
): Promise<void> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const forgotten = and(
    lte(changes.haltedAt, before(APP_HALTED_MS)),
    lte(changes.remindedAt, before(APP_HALTED_REMIND_MS)),
  );
  const apps = await db
    .selectDistinct({ id: changes.appId, orgId: changes.orgId })
    .from(changes)
    .innerJoin(workspaceApps, eq(workspaceApps.id, changes.appId))
    .where(and(forgotten, actsSql()));
  for (const app of apps)
    await db.transaction(async (tx) => {
      const held = await holdApp(tx, app);
      if (!held || held.pause) return;
      const gone = await tx
        .delete(changes)
        .where(and(eq(changes.appId, app.id), forgotten))
        .returning({ account: changes.account });
      if (gone.length === 0) return;
      const names = new Set(gone.map(({ account }) => account));
      await told(tx, { app, count: gone.length, account: names.size === 1 ? (gone[0]?.account ?? null) : null });
    });
}
