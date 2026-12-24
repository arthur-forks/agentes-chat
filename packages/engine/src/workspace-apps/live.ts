/** How a Version goes live (ADR 0403 §6), with the App migrations it brings (ADR 0404 §7). */
import {
  APP_MIGRATION_LOCK_MS,
  APP_MIGRATION_STATEMENT_MS,
  APP_UPDATING_LOOK_MS,
  type AppBuildProblem,
} from "@agenteschat/adapters";
import { and, type Database, eq, schema, sql } from "@agenteschat/db";
import { away } from "./database/answers";
import type { AppRef } from "./database/records";
import type { MigrationFailure } from "./database/service";
import {
  type AppShape,
  appliedMigrations,
  holdShape,
  pendingMigrations,
  settleShape,
  versionMigrations,
} from "./migrations";
import { forgetAppGrants } from "./offers";
import { type AppVersion, type AppVersionDeps, putLive } from "./versions";

const { workspaceApps, workspaceAppVersions } = schema;

/** Why a Version that waits for nobody isn't live. */
export interface AppHeldBack extends Pick<AppBuildProblem, "text" | "file" | "line"> {
  /**
   * `source`: whoever wrote it has to mend it. `server`: the same may work later. `full`: its data has no room to grow.
   * `archived`: the app was put away meanwhile. `overtaken`: nothing failed, and a Version made after it went live
   * first.
   */
  why: "source" | "server" | "full" | "archived" | "overtaken";
}

/** How often a change that others got ahead of looks again: for as long as one waits for a lock. */
const LOOKS = APP_MIGRATION_LOCK_MS / APP_UPDATING_LOOK_MS;

/**
 * Makes a Version live once its App migrations that weren't applied yet have run, all of them or none. Null: it is
 * live. What stops it leaves the live Version and the app's tables as they were.
 */
export async function makeLive(
  deps: Pick<AppVersionDeps, "db" | "blobs" | "appDatabases">,
  version: AppVersion,
  { until, signal }: { until?: number; signal?: AbortSignal } = {},
): Promise<AppHeldBack | null> {
  const { db, appDatabases } = deps;
  const app = { id: version.appId, orgId: version.orgId };
  const migrations = await versionMigrations(deps, version);
  let failed: AppHeldBack | null = null;
  for (let looks = 0; looks < LOOKS; ) {
    signal?.throwIfAborted();
    const shape = await settleShape(db, app);
    if (await isOvertaken(db, version)) return { why: "overtaken", text: "A Version made after it went live first." };
    // A connection lost as they were kept leaves only their mark to say that they were.
    if (failed && shape.versionId !== version.id) return failed;
    const { pending, problems } = pendingMigrations(
      migrations,
      await appliedMigrations(db, app.orgId, shape.versionId),
    );
    const [against] = problems;
    if (against) return { ...against, why: "source" };
    if (pending.length === 0) {
      if (await goLive(db, version, shape)) return null;
    } else {
      if (!appDatabases) return heldBack({ failure: away().failure });
      if (await isArchived(db, app)) return { why: "archived", text: "The app was archived before they ran." };
      const change = { mark: shape.mark, versionId: version.id, until, signal };
      const answer = await appDatabases.migrate(app, pending, change);
      if (answer !== "moved") {
        failed = answer && heldBack(answer);
        continue;
      }
    }
    // Another Version's migrations are running, or did since this looked.
    looks++;
    await Bun.sleep(APP_UPDATING_LOOK_MS);
  }
  return heldBack({ failure: { code: "updating", retryable: true } });
}

async function isArchived(db: Database, app: AppRef): Promise<boolean> {
  const [found] = await db
    .select({ at: workspaceApps.archivedAt })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)));
  return Boolean(found?.at);
}

/** Whether a Version made after this one is live. */
async function isOvertaken(db: Database, { orgId, appId, number }: AppVersion): Promise<boolean> {
  const [newer] = await db
    .select({ id: workspaceApps.id })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(
      and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), sql`${workspaceAppVersions.number} > ${number}`),
    );
  return newer !== undefined;
}

/** Puts a Version live whose migrations were all applied, if the tables still stand as in `shape`. */
async function goLive(db: Database, version: AppVersion, shape: AppShape): Promise<boolean> {
  const live = await db.transaction(async (tx) => {
    const app = { id: version.appId, orgId: version.orgId };
    await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)))
      .for("no key update");
    if (!(await holdShape(tx, app, shape))) return false;
    const [row] = await tx.select().from(workspaceAppVersions).where(eq(workspaceAppVersions.id, version.id));
    return row !== undefined && (await putLive(tx, row));
  });
  if (live) forgetAppGrants(version.orgId);
  return live;
}

/** What the database said to a migration, for whoever wrote it. */
export function migrationProblem({ failure, file, line }: MigrationFailure): AppBuildProblem {
  const { code, what, reason } = failure;
  const where = file ? `${file}${line === undefined ? "" : `, line ${line}`}` : "The App migrations";
  const text = {
    sql_error: `${where}: the database refused it: ${what} (${reason})`,
    sql_refused: `${where}: an App migration can't have ${what}`,
    timed_out: `${where} took too long: a statement has ${APP_MIGRATION_STATEMENT_MS / 1000} seconds, and waits ${APP_MIGRATION_LOCK_MS / 1000} for rows and tables that calls are using. If it happens again, have it do less at once`,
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
  return { text, file, line, why: WHY[failed.failure.code] ?? "server" };
};
const WHY: Record<string, AppHeldBack["why"]> = { sql_error: "source", sql_refused: "source", store_full: "full" };
