/**
 * The platform's rebuild of apps that were built for a protocol number or an App kit there is a newer one of (ADR 0403 §10,
 * ADR 0410 §9). Each app's live Version is built once more from the same source, and what comes of it is a Version that
 * waits for the app's owner: nothing here makes one live. One app of the whole installation at a time, and in the App
 * sandbox behind whatever people ask it to build.
 */
import { APP_REBUILD_AGAIN_MS, APP_REBUILD_TRIES, type AppBuildProblem } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, ne, type SQL, schema, sql } from "@agenteschat/db";
import { ConflictError, ForbiddenError, NotFoundError, UnavailableError } from "../../errors";
import { publishListChanged } from "../../events";
import { BusyJobError, enqueue } from "../../outbox";
import { appsPauseSql } from "../../standing";
import type { AppRef } from "../database/records";
import { isAppSql } from "../seen";
import { heldSql } from "../standing";
import { type AppVersion, type AppVersionDeps, appVersionFiles, submitAppVersion, versionOf } from "../versions";
import { isBehindSql, isOfNow, target } from "./outcome";
import { tellOfRebuild } from "./tell";

const { organizations, outbox, workspaceAppRebuilds, workspaceApps, workspaceAppVersions } = schema;

export const APP_REBUILD_JOB = "workspace_app.rebuild";
/** One look at the queue at a time, on every server: two would begin two apps. */
const QUEUE_LOCK = "workspace_app.rebuild";

/** Apps to build again, with the Version each has live: none that was put away, or that nobody may add to now. */
const due = (db: Executor, more: SQL | undefined) =>
  db
    .select({ version: workspaceAppVersions, tries: workspaceAppRebuilds.tries })
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .leftJoin(workspaceAppRebuilds, and(eq(workspaceAppRebuilds.appId, workspaceApps.id), isOfNow()))
    .where(
      and(
        isAppSql,
        sql`${workspaceApps.archivedAt} is null and not ${heldSql} and ${appsPauseSql} is null`,
        isBehindSql(),
        sql`(${workspaceAppRebuilds.appId} is null or ${workspaceAppRebuilds.retryAt} is not null)`,
        more,
      ),
    )
    .orderBy(workspaceApps.id)
    .limit(1);

/**
 * Queues the next app to build again, unless one is queued or being built. Asked each minute, and as one is done (`after`),
 * so what a server left as it ended goes on with the next that runs. Answers whether it queued one.
 */
export async function queueRebuild(db: Database, after?: AppRef): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${QUEUE_LOCK}, 0))`);
    const [going] = await tx
      .select({ id: outbox.id })
      .from(outbox)
      .where(
        and(
          eq(outbox.kind, APP_REBUILD_JOB),
          sql`${outbox.status} in ('pending', 'processing')`,
          after && sql`${outbox.payload}->>'appId' <> ${after.id}`,
        ),
      )
      .limit(1);
    if (going) return false;
    const [next] = await due(
      tx,
      and(
        sql`(${workspaceAppRebuilds.retryAt} is null or ${workspaceAppRebuilds.retryAt} <= now())`,
        after && ne(workspaceApps.id, after.id),
      ),
    );
    if (!next) return false;
    const { orgId, appId } = next.version;
    await enqueue(tx, { orgId, kind: APP_REBUILD_JOB, payload: { appId } });
    return true;
  });
}

export interface AppRebuildDeps extends AppVersionDeps {
  pubsub: NonNullable<AppVersionDeps["pubsub"]>;
}

/** Until the App sandbox has room again, or is there. */
const AWAY_MS = 10 * 60_000;

/** Job `APP_REBUILD_JOB`: builds one app again, writes down how that came out, tells its owner and queues the next. */
export async function rebuildApp(deps: AppRebuildDeps, app: AppRef): Promise<void> {
  const { db, log } = deps;
  // Asked anew: since it was queued it may have been deleted, put away, or another Version of it gone live.
  const [found] = await due(db, and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId)));
  if (found) {
    const live = versionOf(found.version);
    const tries = (found.tries ?? 0) + 1;
    // Before anything runs: an app whose rebuild ends the worker each time isn't the first of the queue for ever.
    await writeDown(db, live, { retryAt: new Date(Date.now() + APP_REBUILD_AGAIN_MS), tries: found.tries ?? 0 });
    try {
      const answer = await buildAgain(deps, live);
      if (answer.ok) await writeDown(db, live, { madeId: answer.version.id });
      else if (isSpent(answer.problems) && tries < APP_REBUILD_TRIES)
        await writeDown(db, live, { retryAt: new Date(Date.now() + APP_REBUILD_AGAIN_MS), tries });
      else await writeDown(db, live, { problems: answer.problems });
      await publishListChanged(deps.pubsub, app.orgId, "workspace_apps");
      await tellOfRebuild(deps, app);
    } catch (error) {
      if (error instanceof UnavailableError) throw new BusyJobError(error.message, AWAY_MS);
      const isOfApp = [ConflictError, ForbiddenError, NotFoundError].some((one) => error instanceof one);
      // Its storage is full, its source isn't there, somebody changed it meanwhile: looked at again in a day.
      if (!isOfApp) throw error;
      log?.warn("an app couldn't be built again for now", { appId: app.id, error: String(error) });
    }
  }
  await queueRebuild(db, app);
}

async function buildAgain(deps: AppRebuildDeps, live: AppVersion) {
  const { orgId, appId, number, message } = live;
  return submitAppVersion(deps, {
    ...{ orgId, appId, message, base: number, rebuilds: live },
    files: await appVersionFiles(deps, live, "source"),
    by: { userId: null },
  });
}

/** A build that ran out of time or memory may have a busy server to thank for it, and not its source. */
const isSpent = (problems: readonly AppBuildProblem[]) =>
  problems.every(({ kind, limit }) => kind === "limit" && (limit === "time" || limit === "memory"));

type Outcome = { retryAt: Date; tries: number } | { madeId: string } | { problems: AppBuildProblem[] };
async function writeDown(db: Database, { id: versionId, appId, orgId }: AppVersion, outcome: Outcome) {
  const row = { versionId, ...target(), retryAt: null, madeId: null, problems: null, tries: 0, ...outcome };
  const its = { ...row, updatedAt: new Date() };
  await db
    .insert(workspaceAppRebuilds)
    .values({ appId, orgId, ...its })
    .onConflictDoUpdate({ target: workspaceAppRebuilds.appId, set: its });
}
