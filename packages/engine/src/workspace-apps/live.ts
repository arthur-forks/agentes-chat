/** How a Version goes live (ADR 0403 §6), with the App migrations it brings (ADR 0404 §7). */
import { APP_MIGRATION_LOCK_MS, APP_MIGRATION_STATEMENT_MS, type AppBuildProblem } from "@agenteschat/adapters";
import { and, eq, isNull, or, schema, sql, type Transaction } from "@agenteschat/db";
import type { MigrationFailure } from "./database/service";
import { appliedMigrations, pendingMigrations, settleShape, versionMigrations } from "./migrations";
import { type AppVersion, type AppVersionDeps, waitsFor } from "./versions";

const { workspaceApps, workspaceAppVersions } = schema;

/**
 * Makes a Version live, unless a person has to approve something in it first or one made after it is live. Its App
 * migrations have run.
 */
export async function putLive(
  tx: Transaction,
  { id, appId, orgId, number, declaration }: typeof workspaceAppVersions.$inferSelect,
): Promise<boolean> {
  const of = declaration as unknown as AppVersion["declaration"];
  if (waitsFor(of).length > 0) return false;
  const [live] = await tx
    .update(workspaceApps)
    .set({ liveVersionId: id, name: of.name, updatedAt: new Date() })
    .where(
      and(
        eq(workspaceApps.id, appId),
        eq(workspaceApps.orgId, orgId),
        or(
          isNull(workspaceApps.liveVersionId),
          sql`(select v.number from ${workspaceAppVersions} v where v.id = ${workspaceApps.liveVersionId}) <= ${number}`,
        ),
      ),
    )
    .returning({ id: workspaceApps.id });
  return live !== undefined;
}

/** Why a Version that waits for nobody isn't live: what of its App migrations failed, or one made after it is live. */
export interface AppHeldBack extends Pick<AppBuildProblem, "text" | "file" | "line"> {
  /** Nothing is wrong with its source: the same may work later. */
  again: boolean;
  /** Nothing failed: a Version made after it went live first. */
  overtaken?: true;
}

/** How often a change that another one got ahead of starts over. */
const TRIES = 3;

/**
 * Makes a Version live once its App migrations that weren't applied yet have run, all of them or none. Null: it is
 * live. What stops it leaves the live Version and the app's tables as they were.
 */
export async function makeLive(
  deps: AppVersionDeps,
  version: AppVersion,
  { until, signal }: { until?: number; signal?: AbortSignal } = {},
): Promise<AppHeldBack | null> {
  const { db, appDatabases } = deps;
  const app = { id: version.appId, orgId: version.orgId };
  const migrations = await versionMigrations(deps, version);
  for (let tries = 0; tries < TRIES; tries++) {
    const { mark, versionId } = await settleShape(db, app);
    const { pending, problems } = pendingMigrations(migrations, await appliedMigrations(db, versionId), {
      whole: false,
    });
    const [against] = problems;
    if (against) return { ...against, again: false };
    if (pending.length === 0) break;
    if (!appDatabases) return heldBack({ failure: { code: "unreachable", retryable: true } });
    const change = { mark, versionId: version.id, until, signal };
    const answer = await appDatabases.migrate(app, pending, change);
    if (answer === "moved") continue;
    // Also where it failed: a connection lost as they were kept leaves only their mark to say that they were.
    const now = await settleShape(db, app);
    if (now.versionId !== version.id) return heldBack(answer ?? { failure: { code: "unreachable", retryable: true } });
    break;
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, version.id));
    if (row && (await putLive(tx, row))) return null;
    return { text: "A Version made after it went live first.", again: false, overtaken: true };
  });
}

/** What the database said to a migration, for whoever wrote it. */
export function migrationProblem({ failure, file, line }: MigrationFailure): AppBuildProblem {
  const { code, what, reason } = failure;
  const where = file ? `${file}${line === undefined ? "" : `, line ${line}`}` : "The App migrations";
  const text = {
    sql_error: `${where}: the database refused it: ${what} (${reason})`,
    sql_refused: `${where}: an App migration can't have ${what}`,
    timed_out: `${where} took too long: a statement has ${APP_MIGRATION_STATEMENT_MS / 1000} seconds, and waits ${APP_MIGRATION_LOCK_MS / 1000} for rows and tables that calls are using`,
    updating: "Another Version of the app is going live right now",
    store_full: `The ${what === "app" ? "app's data" : "workspace's storage"} is full, so nothing more goes into the app's database`,
  }[code];
  return {
    kind: "migration",
    text: text ?? "The server's database isn't taking changes to this app's tables right now",
    ...(file && { file }),
    ...(line !== undefined && { line }),
  };
}

const heldBack = (failed: MigrationFailure): AppHeldBack => {
  const { text, file, line } = migrationProblem(failed);
  return { text, file, line, again: failed.failure.retryable };
};
