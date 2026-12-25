/**
 * Taking away all of an app that was deleted (ADR 0414 §6), step by step, each in a transaction of its own: its code is ended,
 * then its tables and its role, everything the server keeps of it, and last its row. A step that didn't come to its end
 * is done again, and two servers that do it at once take turns at the app's row. Its files' bytes are the workers'
 * minute's to take (`app-files/sweep.ts`), however long their store can't be reached.
 */
import type { AppSandbox, PubSub } from "@agenteschat/adapters";
import type { Transaction } from "@agenteschat/db";
import { and, type Database, eq, isNotNull, lt, schema, sql, untimedTransaction } from "@agenteschat/db";
import { BusyJobError, enqueueBatch } from "../../outbox";
import { leaveAgents, leaveTestWork } from "../assignments/leave";
import { type AppRef, appDatabaseOf } from "../database/records";
import { APP_DELETE_JOB, endTests, testsOf } from "../tests/end";
import { leaveComputers } from "../visits/profiles";
import { dropJobs, dropLateGrants, dropNotices } from "./loose";
import { eraseRows, type Step } from "./rows";
import { dropNextTables } from "./tables";

const { organizations, workspaceApps } = schema;

export interface AppErasureDeps {
  db: Database;
  pubsub?: PubSub;
  /** Null: this server runs no apps, and what another one has running lets go of the app by itself. */
  appSandbox?: Pick<AppSandbox, "endApp"> | null;
}

/** Asked in every step, before the app's row is held: whether it may still go on. */
export type MayErase = (tx: Transaction) => Promise<boolean>;

/** The app's row is gone: another server came to the end of it. */
class Gone extends Error {}
class Stopped extends Error {}

/** False: `may` said no, and what is left of the app stays until it is asked again. */
export async function eraseApp(deps: AppErasureDeps, app: AppRef, may?: MayErase): Promise<boolean> {
  const { db } = deps;
  const step: Step = (work) =>
    untimedTransaction(db, async (tx) => {
      if (may && !(await may(tx))) throw new Stopped();
      const [there] = await tx
        .select({ id: workspaceApps.id })
        .from(workspaceApps)
        .where(
          and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId), isNotNull(workspaceApps.deletedAt)),
        )
        .for("update");
      if (!there) throw new Gone();
      return work(tx);
    });
  await deps.appSandbox?.endApp(app.id);
  try {
    // Its tests' data first (ADR 0404 §8), each as an app's own, also of one that ended just before.
    await step((tx) => endTests(tx, testsOf(app.id)));
    const { id, orgId, testOf } = workspaceApps;
    for (const test of await db.select({ id, orgId }).from(workspaceApps).where(eq(testOf, app.id)))
      if (!(await eraseApp(deps, test, may))) return false;
    const dropTables = () =>
      step(async (tx) => {
        const record = await appDatabaseOf(tx, app);
        return record !== null && dropNextTables(tx, app, record);
      });
    await leaveAgents(deps, step, app);
    await leaveTestWork(deps, step, app);
    while (await dropTables());
    // Again, for a browser that was opening as it was deleted.
    await step((tx) => leaveComputers(tx, app));
    await eraseRows(db, step, app);
    await dropLateGrants(step, app);
    await dropNotices(deps, step, app);
    await step(async (tx) => {
      await dropJobs(tx, app);
      await tx.delete(workspaceApps).where(eq(workspaceApps.id, app.id));
    });
    return true;
  } catch (error) {
    if (error instanceof Gone) return true;
    if (error instanceof Stopped) return false;
    throw error;
  }
}

export async function runAppDeletion(deps: AppErasureDeps, app: AppRef): Promise<void> {
  const [row] = await deps.db
    .select({ waits: sql<number>`extract(epoch from ${workspaceApps.eraseFrom} - now())::float8 * 1000` })
    .from(workspaceApps)
    .where(and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId), isNotNull(workspaceApps.deletedAt)));
  if (row && row.waits > 0) throw new BusyJobError("the app is logging out", Math.ceil(row.waits));
  // Without its row too: the end may have been another try's, whose worker went before it said so.
  if (row) await eraseApp(deps, app);
}

/** How long after its time a deletion that nobody is at is taken up again. */
const LEFT_MS = 10 * 60_000;

/**
 * Every hour: deletions whose job is gone or gave up. One of a workspace that is being deleted is its purge's, which may be
 * held. Answers how many are taken up again.
 */
export async function enqueueLeftAppDeletions(db: Database, now = new Date()): Promise<number> {
  const left = await db
    .select({ id: workspaceApps.id, orgId: workspaceApps.orgId })
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(
      and(
        isNotNull(workspaceApps.deletedAt),
        lt(workspaceApps.eraseFrom, new Date(now.getTime() - LEFT_MS)),
        sql`${organizations.deletionDueAt} is null`,
        sql`not exists (select 1 from outbox o where o.kind = ${APP_DELETE_JOB} and o.status in ('pending', 'processing')
          and o.payload->>'appId' = ${workspaceApps.id}::text)`,
      ),
    );
  const hour = Math.floor(now.getTime() / 3_600_000);
  return enqueueBatch(
    db,
    left.map((app) => ({
      orgId: app.orgId,
      kind: APP_DELETE_JOB,
      payload: { appId: app.id },
      dedupeKey: `${APP_DELETE_JOB}:${app.id}:${hour}`,
    })),
  );
}
