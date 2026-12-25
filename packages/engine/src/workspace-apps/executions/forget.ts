/**
 * What is forgotten of the executions that ended (ADR 0405 §10): the detail after 30 days, and after a year the bare row,
 * and with it its start key. What an execution in flight started is kept with it: it may still wait for its end.
 */
import { APP_EXECUTION_DETAIL_DAYS, APP_EXECUTION_ROW_DAYS } from "@agenteschat/adapters";
import { and, type Database, inArray, isNotNull, lt, schema, sql } from "@agenteschat/db";
import { executions, steps } from "./state";

const { workspaceAppExecutionLogs: logs, workspaceAppVisits: visits } = schema;

/** Executions, and rows of theirs, that one statement takes on. */
const EXECUTIONS_AT_ONCE = 500;
const ROWS_AT_ONCE = 5000;

const parentRests = sql`not exists (select 1 from ${executions} p
  where p.id = ${executions.parentId} and p.ended_at is null)`;

/** Deletes in batches, each its own transaction. */
async function drain(once: () => Promise<number>): Promise<void> {
  while ((await once()) > 0);
}

export async function forgetExecutions(db: Database, now: Date): Promise<void> {
  const before = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);
  const its = (some: string[], table: typeof steps | typeof logs | typeof visits) => async () => {
    const batch = db.select({ id: table.id }).from(table).where(inArray(table.executionId, some)).limit(ROWS_AT_ONCE);
    return (await db.delete(table).where(inArray(table.id, batch)).returning({ id: table.id })).length;
  };
  await drain(async () => {
    const old = await db
      .select({ id: executions.id })
      .from(executions)
      .where(and(lt(executions.endedAt, before(APP_EXECUTION_DETAIL_DAYS)), isNotNull(executions.input), parentRests))
      .orderBy(executions.endedAt)
      .limit(EXECUTIONS_AT_ONCE);
    const ids = old.map(({ id }) => id);
    if (ids.length === 0) return 0;
    await drain(its(ids, logs));
    await drain(its(ids, visits));
    await drain(its(ids, steps));
    // Last, for it says that the rest is gone.
    await db
      .update(executions)
      .set({ input: null, result: null, halt: sql`${executions.halt} - 'error' - 'step'` })
      .where(inArray(executions.id, ids));
    return ids.length;
  });
  await drain(async () => {
    const old = db
      .select({ id: executions.id })
      .from(executions)
      .where(and(lt(executions.endedAt, before(APP_EXECUTION_ROW_DAYS)), parentRests))
      .orderBy(executions.endedAt)
      .limit(EXECUTIONS_AT_ONCE);
    return (await db.delete(executions).where(inArray(executions.id, old)).returning({ id: executions.id })).length;
  });
}
