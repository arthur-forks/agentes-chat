/**
 * What a plain call of an app's tool leaves for whoever builds the app (ADR 0412 §7): which tool, how it went and what its
 * code logged, never who called nor what was asked or answered. It is written beside the call, some at a time, and never
 * holds it up. An app keeps `APP_CALL_RECORD_BYTES` of it, the newest.
 */
import {
  APP_CALL_RECORD_BYTES,
  APP_CALL_RECORD_DAYS,
  APP_CALL_RECORDS_WRITTEN_MS,
  APP_TEST_RECORD_DAYS,
  type AppAnswer,
} from "@agenteschat/adapters";
import { type Database, inArray, rowsOf, schema, sql } from "@agenteschat/db";
import { pgSafeText } from "../format";
import type { AppRef } from "./database";
import { errorOf } from "./failure";
import { withoutAddresses } from "./webhooks/address";

const { workspaceAppCalls: calls, workspaceApps } = schema;
type Row = typeof calls.$inferInsert & { appId: string };

export interface AppCallRecords {
  note(call: {
    /** With `test`: the test's own row, and its run. */
    app: AppRef;
    versionId: string;
    name: string;
    kind: NonNullable<Row["kind"]>;
    via: NonNullable<Row["via"]>;
    at: Date;
    ms: number;
    /** With the app's secrets taken out of it (`AppAccounts.clean`). */
    answer: AppAnswer;
  }): void;
  /** Writes down what was noted so far. */
  flush(): Promise<void>;
}

/** A row of its own, and each line's level and time. */
const ROW_BYTES = 300;
const LINE_BYTES = 64;
/** What waits to be written at most, in this process. Past it a call leaves no record. */
const WAITING_BYTES = 32 * 1024 * 1024;
const ROWS_AT_ONCE = 500;
/** What this process writes of an app before it looks again whether the app has more than its share. */
const LOOK_AFTER_BYTES = APP_CALL_RECORD_BYTES / 16;

export function createAppCallRecords({
  db,
  log,
}: {
  db: Database;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}): AppCallRecords {
  let waiting: Row[] = [];
  let bytesWaiting = 0;
  let timer: Timer | undefined;
  let writing: Promise<void> = Promise.resolve();
  /** Of each app, what was written since the last look. One that isn't in it hasn't been looked at yet. */
  const written = new Map<string, number>();

  async function insert(rows: Row[]) {
    // An app may have been deleted meanwhile, and the others' calls are written all the same.
    const ids = [...new Set(rows.map(({ appId }) => appId))];
    await db.transaction(async (tx) => {
      const there = await tx
        .select({ id: workspaceApps.id })
        .from(workspaceApps)
        .where(inArray(workspaceApps.id, ids))
        .for("key share");
      const kept = rows.filter(({ appId }) => there.some(({ id }) => id === appId));
      if (kept.length > 0) await tx.insert(calls).values(kept);
    });
    for (const id of ids) {
      const bytes = rows.reduce((sum, row) => sum + (row.appId === id ? row.bytes : 0), 0);
      const since = written.get(id);
      if (since !== undefined && since + bytes < LOOK_AFTER_BYTES) {
        written.set(id, since + bytes);
        continue;
      }
      written.set(id, 0);
      await db.execute(sql`
        delete from ${calls} where ${calls.appId} = ${id} and id in (
          select id from (
            select c.id, sum(c.bytes) over (order by c.id desc) as bytes from ${calls} c where c.app_id = ${id}
          ) newest where newest.bytes > ${APP_CALL_RECORD_BYTES})`);
    }
  }
  async function write() {
    clearTimeout(timer);
    timer = undefined;
    const all = waiting;
    waiting = [];
    bytesWaiting = 0;
    for (let i = 0; i < all.length; i += ROWS_AT_ONCE)
      await insert(all.slice(i, i + ROWS_AT_ONCE)).catch((error: unknown) =>
        log?.warn("the record of some calls of apps wasn't written down", { error: String(error) }),
      );
  }
  const flush = () => {
    writing = writing.then(write);
    return writing;
  };

  return {
    note({ app, versionId, name, kind, via, at, ms, answer }) {
      const lines = answer.logs.map(({ level, text, at }) => ({
        level,
        text: pgSafeText(withoutAddresses(text)),
        at: new Date(at).toISOString(),
      }));
      const bytes = lines.reduce((sum, { text }) => sum + Buffer.byteLength(text) + LINE_BYTES, ROW_BYTES);
      if (bytesWaiting + bytes > WAITING_BYTES) return;
      bytesWaiting += bytes;
      waiting.push({
        ...{ orgId: app.orgId, appId: app.id, versionId, name, kind, via, at, ms, lines, bytes },
        testRunId: app.test?.run ?? null,
        error: answer.ok ? null : errorOf(answer.error, answer.logs, { id: versionId }),
      });
      timer ??= setTimeout(() => void flush(), APP_CALL_RECORDS_WRITTEN_MS);
      timer.unref?.();
    },
    flush,
  };
}

const ROWS_FORGOTTEN_AT_ONCE = 5000;
/** The workers' minute: what is older than 30 days goes, and of a test than 7. */
export async function forgetAppCalls(db: Database, now = new Date()): Promise<void> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  for (;;) {
    const gone = await db.execute(sql`
      delete from ${calls} where id in (
        select c.id from ${calls} c join ${workspaceApps} a on a.id = c.app_id
        where c.at < ${before(APP_TEST_RECORD_DAYS)}::timestamptz
          and (a.test_of is not null or c.at < ${before(APP_CALL_RECORD_DAYS)}::timestamptz)
        limit ${ROWS_FORGOTTEN_AT_ONCE}) returning id`);
    if (rowsOf(gone).length < ROWS_FORGOTTEN_AT_ONCE) return;
  }
}
