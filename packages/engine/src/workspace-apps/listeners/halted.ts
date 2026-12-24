/** The Halted keys of apps' Listeners, as the inbox tells of them (ADR 0407 §6): by the same rules as Halted executions. */
import { and, type Executor, eq, isNotNull, isNull, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { HaltedGroup } from "../executions/halted";
import { actsSql } from "../standing";
import { listeners, workspaceApps } from "./state";

/**
 * By Listener where its copies kept ending, and all of the app's together where its process kept being killed. Of an Archived
 * app nothing waits for anybody.
 */
export async function haltedKeys(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const { appId, orgId, haltedAt, haltedFor, remindedAt } = listeners;
  // Empty where they Halted together.
  const name = sql<string>`case when ${haltedFor} = 'endings' then ${listeners.name} else '' end`;
  const rows = await db
    .select({
      ...{ appId, orgId, haltedFor, acts: actsSql() },
      name: sql<string>`${name} as listener`,
      count: sql<number>`count(*)::int`,
      newest: sql<Date>`max(${haltedAt})`.mapWith(haltedAt),
      unreminded: sql<Date | null>`min(${haltedAt}) filter (where ${remindedAt} is null)`.mapWith(haltedAt),
    })
    .from(listeners)
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(
        isNotNull(haltedAt),
        isNull(listeners.stoppedAt),
        listeners.declared,
        isNull(workspaceApps.archivedAt),
        app && and(eq(appId, app.id), eq(orgId, app.orgId)),
      ),
    )
    .groupBy(appId, orgId, haltedFor, sql`listener`, workspaceApps.id);
  return rows.map(({ name, haltedFor, ...group }) => ({
    ...group,
    // No Durable function has a name with a space in it.
    key: `listener ${name}:${haltedFor}`,
    says: { ...(name ? { listener: name } : {}), reason: haltedFor ?? "endings" },
    remindedNow: (now) =>
      db
        .update(listeners)
        .set({ remindedAt: now })
        .where(
          and(
            eq(listeners.appId, group.appId),
            eq(listeners.haltedFor, haltedFor ?? "endings"),
            isNotNull(listeners.haltedAt),
            isNull(listeners.remindedAt),
            name ? eq(listeners.name, name) : undefined,
          ),
        ),
  }));
}
