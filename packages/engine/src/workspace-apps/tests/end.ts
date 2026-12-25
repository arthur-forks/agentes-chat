/**
 * How a test ends (ADR 0412 §5): its row is marked as a deleted app's is, from which moment none of its code runs, and all
 * that hangs on it goes by the deletion's own steps (`deletion/erase.ts`), in a backup's turn as an app's tables do. Asking
 * is all there is to it: whatever ends tests says which, in its own transaction.
 */
import { and, asc, eq, inArray, isNotNull, isNull, type SQL, schema, sql, type Transaction } from "@agenteschat/db";
import { enqueueBatch } from "../../outbox";
import { assignments, endAssignments } from "../assignments/state";
import { enqueueAppsChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { leaveComputers } from "../visits/profiles";

const { workspaceApps, workspaceAppExecutions: executions } = schema;

/** Job: takes away an app that was deleted, once its own code had its time to log out, or a test that ended. */
export const APP_DELETE_JOB = "workspace_app.delete";

/** Over a row of `workspace_apps`: a test somebody may go on with. */
export const isTestSql = and(isNotNull(workspaceApps.testOf), isNull(workspaceApps.deletedAt)) as SQL;
export const testsOf = (appId: string) => and(isTestSql, eq(workspaceApps.testOf, appId)) as SQL;

/** For as long as what its last calls used is still being counted, by a server and by the App sandbox. */
const COUNTED_MS = 30_000;

/** Ends the tests that `which` picks. Whoever holds an app's row too took that first. */
export async function endTests(tx: Transaction, which: SQL): Promise<AppRef[]> {
  const its = await tx
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .where(and(isTestSql, which))
    .orderBy(asc(workspaceApps.id))
    .for("update");
  if (its.length === 0) return [];
  const ids = its.map(({ id }) => id);
  await tx
    .update(workspaceApps)
    .set({
      archivedAt: sql`now()`,
      deletedAt: sql`now()`,
      eraseFrom: sql`now() + make_interval(secs => ${COUNTED_MS / 1000})`,
    })
    .where(inArray(workspaceApps.id, ids));
  // An agent that works for one stops, for its answer has nobody to go to.
  const theirs = tx.select({ id: executions.id }).from(executions).where(inArray(executions.appId, ids));
  const over = { state: "stopped", why: "ended" } as const;
  await endAssignments(tx, inArray(assignments.executionId, theirs), over, new Date());
  // What it signed in to on a computer goes with it.
  for (const one of its) await leaveComputers(tx, one);
  // A page that is open on one hears that it is over.
  await enqueueAppsChanged(tx, its);
  await enqueueBatch(
    tx,
    its.map(({ id, orgId }) => ({
      orgId,
      kind: APP_DELETE_JOB,
      payload: { appId: id },
      dedupeKey: `${APP_DELETE_JOB}:${id}`,
    })),
  );
  return its;
}
