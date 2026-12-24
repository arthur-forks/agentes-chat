/** The failed firings of apps' schedules, as the inbox tells of them (ADR 0406 §2), beside what is Halted. */
import { and, type Executor, eq, isNotNull, isNull } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { HaltedGroup } from "../executions/halted";
import { actsSql } from "../standing";
import { schedules, workspaceApps } from "./state";

/**
 * What failed since a firing went well, by schedule. Nobody has to decide on it: it goes with the next that does, and one
 * that was paused for it has a notice of its own.
 */
export async function failingSchedules(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const { appId, orgId, name, failedInARow: count, failedAt } = schedules;
  const rows = await db
    .select({ appId, orgId, name, count, failedAt, acts: actsSql() })
    .from(schedules)
    .innerJoin(workspaceApps, eq(workspaceApps.id, appId))
    .where(
      and(
        isNotNull(failedAt),
        isNotNull(schedules.timing),
        isNull(schedules.offAt),
        isNull(schedules.pausedAt),
        isNull(workspaceApps.archivedAt),
        app && and(eq(appId, app.id), eq(orgId, app.orgId)),
      ),
    );
  return rows.map(({ name, failedAt, ...group }) => ({
    ...group,
    // No Durable function has a name with a space in it.
    key: `schedule ${name}`,
    says: { schedule: name },
    newest: failedAt as Date,
    waits: false,
    unreminded: null,
    remindedNow: async () => {},
  }));
}
