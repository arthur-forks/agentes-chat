/**
 * A Visit as the server keeps it (ADR 0411 §1, §6): a row from before its browser opens, which one try of a Step holds, or
 * that rests, kept for a later Step. `endVisits` is the one way one ends. The browser itself is closed after that, by whoever
 * ended it or by the tick, for as long as `isThere` says the computer may still have it.
 */
import { APP_VISIT_IDLE_MS, APP_VISIT_MS } from "@agenteschat/adapters";
import { and, type Executor, eq, inArray, isNull, lt, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import type { AppRef } from "../database";
import { addUse, dayOf } from "../usage/store";

export const { workspaceAppBrowsers: browsers, workspaceAppVisits: visits } = schema;
const { machines, workspaceAppExecutions: executions, workspaceApps } = schema;

export type VisitRow = typeof visits.$inferSelect;
export type VisitEnding = schema.WorkspaceAppVisitEnd;

/** No try of a Step holds it: that one ended, or its server did. */
export const isRestingSql = sql`not exists (select 1 from workspace_app_execution_work w
  where w.claim = ${visits.claim} and w.app_id = ${visits.appId})`;
/** The app whose approval a Visit has: of one that a test opened, the app it is a test of. */
const itselfSql = sql`coalesce((select a.test_of from workspace_apps a where a.id = ${visits.appId}), ${visits.appId})`;
/** A person's word for it stands: its Need is on that computer still. */
export const isApprovedSql = sql`exists (select 1 from workspace_app_browsers b
  join machines m on m.id = b.machine_id and m.deleted_at is null
  where b.app_id = ${itselfSql} and b.need = ${visits.need} and b.machine_id = ${visits.machineId})`;
export const outOfTime = (now: Date) => lt(visits.openedAt, new Date(now.getTime() - APP_VISIT_MS));
export const isIdle = (now: Date) => lt(visits.usedAt, new Date(now.getTime() - APP_VISIT_IDLE_MS));

/**
 * Ends the ones of these that are open: an audit entry (§13) and its minutes for each that had a browser. Answers with all
 * of them.
 */
export async function endVisits(tx: Executor, which: SQL | undefined, ending: VisitEnding, now: Date) {
  const ended = await tx
    .update(visits)
    .set({ endedAt: now, ending, kept: false })
    .where(and(isNull(visits.endedAt), which))
    .returning();
  const had = ended.flatMap((one) => (one.openedAt ? [{ ...one, ms: now.getTime() - one.openedAt.getTime() }] : []));
  if (had.length === 0) return ended;
  const ids = (of: (row: VisitRow) => string) => [...new Set(had.map(of))];
  const [apps, computers, starts] = await Promise.all([
    tx
      .select({
        ...{ id: workspaceApps.id, name: workspaceApps.name, handle: workspaceApps.handle },
        testOf: workspaceApps.testOf,
      })
      .from(workspaceApps)
      .where(
        inArray(
          workspaceApps.id,
          ids(({ appId }) => appId),
        ),
      ),
    tx
      .select({ id: machines.id, name: machines.name })
      .from(machines)
      .where(
        inArray(
          machines.id,
          ids(({ machineId }) => machineId),
        ),
      ),
    tx
      .select({ id: executions.id, startedBy: executions.startedBy })
      .from(executions)
      .where(
        inArray(
          executions.id,
          ids(({ executionId }) => executionId),
        ),
      ),
  ]);
  for (const one of had) {
    const app = apps.find(({ id }) => id === one.appId);
    // A test's is the app's own to answer for, long after the test went.
    const appId = app?.testOf ?? one.appId;
    await recordAudit(tx, {
      orgId: one.orgId,
      actor: { type: "app", id: appId },
      onBehalfOfUserId: starts.find(({ id }) => id === one.executionId)?.startedBy.person?.id ?? null,
      action: "workspace_app.visit",
      target: { type: "workspace_app", id: appId },
      details: {
        ...{ app: app?.name, handle: app?.handle, sites: one.sites, ms: one.ms, commands: one.commands, ending },
        ...{ computer: computers.find(({ id }) => id === one.machineId)?.name, machineId: one.machineId },
        ...(app?.testOf ? { test: true } : {}),
      },
    });
  }
  await addUse(
    tx,
    had.map(({ orgId, appId, ms: amount }) => ({
      ...{ orgId, appId, day: dayOf(now), measure: "browser_ms" as const, word: "", amount },
    })),
  );
  return ended;
}

/** The ones of an app's that these Needs opened, whichever Step has them. */
export const visitsOf = ({ id }: AppRef, needs: readonly string[]) =>
  and(eq(visits.appId, id), inArray(visits.need, [...needs]));
