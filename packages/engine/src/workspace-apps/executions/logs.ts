/**
 * What an app's executions logged and changed (ADR 0405 §10). It is written beside the work and never holds it up or
 * fails it. An app keeps `APP_EXECUTION_LOG_BYTES` of it, the newest.
 */
import { APP_EXECUTION_LOG_BYTES, type AppAnswer } from "@agenteschat/adapters";
import { type Database, eq, schema, sql } from "@agenteschat/db";
import { pgSafeText } from "../../format";
import type { AppRef, TableChanges } from "../database";
import { withoutAddresses } from "../webhooks/address";

const { workspaceAppExecutionLogs: logs } = schema;

/** One call of an execution. `stepId` null: a pass of its body. */
export interface ExecutionCall {
  app: AppRef;
  /** The one that ran. */
  versionId: string;
  executionId: string;
  stepId: string | null;
  at: Date;
  /** Of an answer whose secrets were taken out (`AppAccounts.clean`). */
  lines: AppAnswer["logs"];
  changes: TableChanges;
  /** What it did in a browser (ADR 0411 §13). */
  visits?: schema.WorkspaceAppVisitLine[];
}

export interface ExecutionLogs {
  note(call: ExecutionCall): void;
  /** Once everything so far is written down. */
  settled(): Promise<void>;
}

/** A row of its own, and each line's level and time. */
const ROW_BYTES = 200;
const LINE_BYTES = 64;
/** What this process writes of an app before it looks again whether the app has more than its share. */
const LOOK_AFTER_BYTES = APP_EXECUTION_LOG_BYTES / 16;

export function createExecutionLogs({
  db,
  log,
}: {
  db: Database;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}): ExecutionLogs {
  const writing = new Set<Promise<void>>();
  /** Of each app, what was written since the last look. One that isn't in it hasn't been looked at yet. */
  const written = new Map<string, number>();

  async function write({ app, versionId, executionId, stepId, at, lines, changes, visits = [] }: ExecutionCall) {
    const kept = lines.map((line) => ({
      level: line.level,
      text: pgSafeText(withoutAddresses(line.text)),
      at: new Date(line.at).toISOString(),
    }));
    const ofVisits = visits.reduce((sum, { target = "" }) => sum + Buffer.byteLength(target) + LINE_BYTES, 0);
    const bytes = kept.reduce((sum, { text }) => sum + Buffer.byteLength(text) + LINE_BYTES, ROW_BYTES + ofVisits);
    const row = {
      orgId: app.orgId,
      appId: app.id,
      versionId,
      executionId,
      stepId,
      at,
      lines: kept,
      changes,
      visits,
      bytes,
    };
    if (stepId) await db.insert(logs).values(row);
    else
      await db
        .insert(logs)
        .values({ ...row, id: executionId })
        .onConflictDoUpdate({
          target: logs.id,
          set: { at, versionId, lines: kept, bytes },
          setWhere: sql`${logs.at} < excluded.at`,
        });

    const since = written.get(app.id);
    if (since !== undefined && since + bytes < LOOK_AFTER_BYTES) return void written.set(app.id, since + bytes);
    written.set(app.id, 0);
    await db.execute(sql`
      delete from ${logs} where ${eq(logs.appId, app.id)} and id in (
        select id from (
          select l.id, sum(l.bytes) over (order by l.at desc, l.id desc) as bytes from ${logs} l where l.app_id = ${app.id}
        ) newest where newest.bytes > ${APP_EXECUTION_LOG_BYTES})`);
  }

  return {
    note(call) {
      if (call.lines.length === 0 && Object.keys(call.changes).length === 0 && !call.visits?.length) return;
      const done = write(call)
        // The app may have been deleted meanwhile, and the work is no worse for a line that is missing.
        .catch((error: unknown) =>
          log?.warn("what an execution logged wasn't written down", {
            executionId: call.executionId,
            error: String(error),
          }),
        )
        .finally(() => writing.delete(done));
      writing.add(done);
    },
    async settled() {
      while (writing.size > 0) await Promise.all(writing);
    },
  };
}
