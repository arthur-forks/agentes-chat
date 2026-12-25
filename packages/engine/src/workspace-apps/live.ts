/** How a Version goes live (ADR 0403 §6), with the App migrations it brings (ADR 0404 §7). */
import {
  APP_MIGRATION_LOCK_MS,
  APP_MIGRATION_STATEMENT_MS,
  APP_UPDATING_LOOK_MS,
  type AppBuildProblem,
} from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, schema } from "@agenteschat/db";
import { STANDING_COLUMNS, workRefusal } from "../standing";
import type { AppRef } from "./database";
import { away } from "./database/answers";
import type { MigrationFailure } from "./database/service";
import {
  type AppShape,
  appliedMigrations,
  holdShape,
  pendingMigrations,
  settleShape,
  versionMigrations,
} from "./migrations";
import { appHeld, heldSql } from "./standing";
import {
  type AppVersion,
  type AppVersionDeps,
  type AppVersionWaits,
  type GoesLive,
  type GoLive,
  putLive,
  standsAgainst,
} from "./versions";

const { organizations, workspaceApps, workspaceAppVersions } = schema;

/** Why a Version isn't live though that was begun. */
export interface AppHeldBack extends Pick<AppBuildProblem, "text" | "file" | "line"> {
  /**
   * `source`: whoever wrote it has to mend it. `server`: the same may work later. `full`: its data has no room to grow.
   * `archived`: the app was put away meanwhile. `overtaken`: nothing failed, and another Version went live first. The
   * rest: somebody's word is needed after all.
   */
  why: "source" | "server" | "full" | "overtaken" | "archived" | AppVersionWaits;
}
export const OVERTAKEN: AppHeldBack = { why: "overtaken", text: "Another Version went live first." };

/** How often a change that others got ahead of looks again: for as long as one waits for a lock. */
const LOOKS = APP_MIGRATION_LOCK_MS / APP_UPDATING_LOOK_MS;

/** Throws while the workspace may not work or the operator holds the app, as it is now: either may have come since the click. */
async function assertWorks(db: Executor, { id, orgId }: AppRef) {
  const [found] = await db
    .select({ ...STANDING_COLUMNS, isHeld: heldSql })
    .from(organizations)
    .innerJoin(workspaceApps, and(eq(workspaceApps.orgId, organizations.id), eq(workspaceApps.id, id)))
    .where(eq(organizations.id, orgId));
  const refused = workRefusal(found) ?? (found?.isHeld ? appHeld() : null);
  if (refused) throw refused;
}

/**
 * Makes a Version live once its App migrations that weren't applied yet have run, all of them or none. Null: it is
 * live, and the caller goes on with `wentLive`. What stops it leaves the live Version and the app's tables as they were.
 * An older Version may be from before some migrations: those stay, and none runs backwards.
 */
export async function makeLive(
  deps: Pick<AppVersionDeps, "db" | "blobs" | "appDatabases">,
  version: AppVersion,
  how: "built" | GoLive,
  { until, signal }: { until?: number; signal?: AbortSignal } = {},
): Promise<AppHeldBack | null> {
  const { db, appDatabases } = deps;
  const app = { id: version.appId, orgId: version.orgId };
  const by = how === "built" ? version.by : how.by;
  const migrations = await versionMigrations(deps, version);
  // Written down before anything runs: a server that ends once the migrations are kept leaves the rest to another.
  await db
    .update(workspaceAppVersions)
    .set({ moving: how === "built" ? null : (how.moving ?? null) })
    .where(eq(workspaceAppVersions.id, version.id));
  let failed: AppHeldBack | null = null;
  for (let looks = 0; looks < LOOKS; ) {
    signal?.throwIfAborted();
    const shape = await settleShape(db, app, { versionId: version.id, by });
    const { against, liveVersionId } = await standsAgainst(db, version, how);
    if (against === "live") return null;
    if (against === "overtaken") return OVERTAKEN;
    if (against === "archived") return { why: against, text: "The app was archived before it went live." };
    if (against) return { why: against, text: "The app came to need somebody's word for this meanwhile." };
    // A connection lost as they were kept leaves only their mark to say that they were.
    if (failed && shape.versionId !== version.id) return failed;
    await assertWorks(db, app);
    const { pending, problems } = pendingMigrations(
      migrations,
      await appliedMigrations(db, app.orgId, shape.versionId),
      { older: how !== "built" },
    );
    const [problem] = problems;
    if (problem) return { ...problem, why: "source" };
    if (pending.length === 0) {
      if (await goLive(db, version, how, shape)) return null;
    } else {
      if (!appDatabases) return heldBack({ failure: away().failure });
      const change = { mark: shape.mark, versionId: version.id, over: liveVersionId, until, signal };
      const answer = await appDatabases.migrate(app, pending, change);
      if (answer !== "moved") {
        failed = answer && heldBack(answer);
        continue;
      }
    }
    // Another Version's migrations are running, or something changed since this looked.
    looks++;
    await Bun.sleep(APP_UPDATING_LOOK_MS);
  }
  return heldBack({ failure: { code: "updating", retryable: true } });
}

/** Puts a Version live whose migrations were all applied, if the tables still stand as in `shape` and nothing else changed. */
const goLive = (db: Database, version: AppVersion, how: GoesLive, shape: AppShape): Promise<boolean> =>
  db.transaction(async (tx) => {
    const app = { id: version.appId, orgId: version.orgId };
    await tx
      .select({ id: workspaceApps.id })
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)))
      .for("no key update");
    await assertWorks(tx, app);
    return (await holdShape(tx, app, shape)) && (await putLive(tx, version, how)) === null;
  });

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
