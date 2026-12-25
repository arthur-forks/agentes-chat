/**
 * What a key's copies wrote to the console (ADR 0407 §10). It is written beside the work and never holds a copy up or ends
 * it. An app keeps `APP_LISTENER_LOG_BYTES` of it, the newest.
 */
import { APP_LISTENER_LOG_BYTES, type AppLogLine } from "@agenteschat/adapters";
import { type Database, eq, sql } from "@agenteschat/db";
import { pgSafeText } from "../../format";
import type { AppRef } from "../database";
import { withoutAddresses } from "../webhooks/address";
import type { CopyRef } from "./holds";
import { logs } from "./state";

const ROW_BYTES = 200;
const LINE_BYTES = 64;
/** What this process writes of an app before it looks again whether the app has more than its share. */
const LOOK_AFTER_BYTES = APP_LISTENER_LOG_BYTES / 16;

export interface ListenerLogs {
  /** `lines`: with their secrets taken out (`AppAccounts.clean`). */
  note(app: AppRef, copy: Pick<CopyRef, "id" | "versionId">, at: Date, lines: AppLogLine[]): void;
  /** Once everything so far is written down. */
  settled(): Promise<void>;
}

export function createListenerLogs({
  db,
  log,
}: {
  db: Database;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}): ListenerLogs {
  const writing = new Set<Promise<void>>();
  /** Of each app, what was written since the last look. One that isn't in it hasn't been looked at yet. */
  const written = new Map<string, number>();

  async function write(app: AppRef, copy: Pick<CopyRef, "id" | "versionId">, at: Date, given: AppLogLine[]) {
    const lines = given.map(({ level, text, at }) => ({
      level,
      text: pgSafeText(withoutAddresses(text)),
      at: new Date(at).toISOString(),
    }));
    const bytes = lines.reduce((sum, { text }) => sum + Buffer.byteLength(text) + LINE_BYTES, ROW_BYTES);
    await db
      .insert(logs)
      .values({ orgId: app.orgId, appId: app.id, listenerId: copy.id, versionId: copy.versionId, at, lines, bytes });
    const since = written.get(app.id);
    if (since !== undefined && since + bytes < LOOK_AFTER_BYTES) return void written.set(app.id, since + bytes);
    written.set(app.id, 0);
    await db.execute(sql`
      delete from ${logs} where ${eq(logs.appId, app.id)} and id in (
        select id from (
          select l.id, sum(l.bytes) over (order by l.id desc) as bytes from ${logs} l where l.app_id = ${app.id}
        ) newest where newest.bytes > ${APP_LISTENER_LOG_BYTES})`);
  }

  return {
    note(app, copy, at, lines) {
      if (lines.length === 0) return;
      const done = write(app, copy, at, lines)
        // The app may have been deleted meanwhile, and the copy is no worse for a line that is missing.
        .catch((error: unknown) =>
          log?.warn("what a Listener logged wasn't written down", { listenerId: copy.id, error: String(error) }),
        )
        .finally(() => writing.delete(done));
      writing.add(done);
    },
    async settled() {
      while (writing.size > 0) await Promise.all(writing);
    },
  };
}
