/** What of an app's messages its owner is told (ADR 0406 §6): the ones skipped of late, and that they are paused. */
import { and, type Executor, eq, isNotNull, isNull, sql } from "@agenteschat/db";
import type { AppRef } from "../database";
import type { HaltedGroup } from "../executions/halted";
import { actsSql } from "../standing";
import { hearing, workspaceApps, workspaceAppVersions } from "./state";

/** How an app hears, of the ones whose live Version listens and that aren't Archived. */
const ofThose = (db: Executor) =>
  db
    .select({
      ...{ appId: hearing.appId, orgId: hearing.orgId, skipped: hearing.skipped, error: hearing.error },
      ...{ count: hearing.failedInARow, failedAt: hearing.failedAt, pausedAt: hearing.pausedAt, acts: actsSql() },
    })
    .from(hearing)
    .innerJoin(workspaceApps, eq(workspaceApps.id, hearing.appId))
    .innerJoin(
      workspaceAppVersions,
      and(
        eq(workspaceAppVersions.id, workspaceApps.liveVersionId),
        sql`jsonb_array_length(${workspaceAppVersions.declaration}->'messages') > 0`,
      ),
    )
    .$dynamic();

/** Nobody has to decide on those that were skipped: it goes with the next that goes well. Paused, that has its own notice. */
export async function failingMessages(db: Executor, app?: AppRef): Promise<HaltedGroup[]> {
  const rows = await ofThose(db).where(
    and(
      isNotNull(hearing.failedAt),
      isNull(hearing.pausedAt),
      isNull(workspaceApps.archivedAt),
      app && and(eq(hearing.appId, app.id), eq(hearing.orgId, app.orgId)),
    ),
  );
  return rows.map(({ appId, orgId, count, failedAt, acts }) => ({
    ...{ appId, orgId, count, acts },
    // As a schedule's: no Durable function has a name with a space in it.
    key: "its messages",
    says: { messages: true },
    newest: failedAt as Date,
    waits: false,
    unreminded: null,
    remindedNow: async () => {},
  }));
}

export async function pausedMessages(db: Executor, appId: string) {
  const [row] = await ofThose(db).where(and(eq(hearing.appId, appId), isNotNull(hearing.pausedAt)));
  return row?.pausedAt ? { ...row, pausedAt: row.pausedAt } : null;
}
