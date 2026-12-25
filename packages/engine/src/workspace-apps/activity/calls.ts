/** The plain calls of an app's tools, as whoever builds the app reads them (ADR 0412 §7): written by `call-records.ts`. */
import { APP_CALL_RECORDS_SHOWN } from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNotNull, lt, type SQL, schema } from "@agenteschat/db";
import { UUID } from "../../authority";
import { type AppBuiltLine, linesBuiltAs } from "../in-source";
import type { Asking } from "../requests";
import { testsOf } from "../tests/end";
import { type AppFailureShown, activityReader, failureShown, testReader } from "./reader";

const { workspaceAppCalls: calls, workspaceApps, workspaceAppVersions: versions } = schema;

export interface AppCallLine {
  id: string;
  tool: string;
  /** `approval`: its code was asked whether an agent's call asks a person first. */
  kind: "read" | "change" | "approval";
  via: "page" | "agent";
  version: number;
  at: Date;
  ms: number;
  failure: AppFailureShown | null;
  /** Null: for the reader to be let in first. */
  lines: AppBuiltLine[] | null;
}

/** The newest first. `version`: those of the test of that one, and none of the app's own. `tool`: of that one alone. */
export async function appCalls(
  db: Database,
  asking: Asking,
  { version, tool, failed, before }: { version?: number; tool?: string; failed?: boolean; before?: string } = {},
): Promise<{ calls: AppCallLine[]; next: string | null }> {
  const { app, readsAll } = await (version === undefined ? activityReader : testReader)(db, asking);
  const its: SQL | undefined =
    version === undefined ? eq(calls.appId, app.id) : and(testsOf(app.id), eq(versions.number, version));
  const rows = await db
    .select({ call: calls, version: versions.number })
    .from(calls)
    .innerJoin(workspaceApps, eq(workspaceApps.id, calls.appId))
    .innerJoin(versions, eq(versions.id, calls.versionId))
    .where(
      and(
        its,
        tool === undefined ? undefined : eq(calls.name, tool),
        failed ? isNotNull(calls.error) : undefined,
        before && UUID.test(before) ? lt(calls.id, before) : undefined,
      ),
    )
    .orderBy(desc(calls.id))
    .limit(APP_CALL_RECORDS_SHOWN + 1);
  const page = rows.slice(0, APP_CALL_RECORDS_SHOWN);
  return {
    calls: page.map(({ call, version }) => ({
      ...{ id: call.id, tool: call.name, kind: call.kind, via: call.via, version, at: call.at, ms: call.ms },
      failure: call.error && failureShown(call.error, readsAll),
      lines: readsAll ? linesBuiltAs(call) : null,
    })),
    next: rows.length > page.length ? (page.at(-1)?.call.id ?? null) : null,
  };
}
