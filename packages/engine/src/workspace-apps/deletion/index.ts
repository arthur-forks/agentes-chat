/**
 * Deleting an app, at once and for good (ADR 0414 §6). It is marked first, in one transaction: from then on nobody finds
 * it, its handle is free, agents have nothing of it and none of its code starts. What runs of it is killed, its own code
 * logs out of the services it holds a session at, and then all of it goes, step by step (`erase.ts`).
 *
 * What stays is what it did among people: its posts and their files, what it made in the workspace, the audit log, and its
 * usage counts. `workspace-app-deletion.test.ts` finds every table by itself and asks of each which of the two it is.
 */
import { APP_LOG_OUT_MS, type PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, schema, sql, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { publishListChanged } from "../../events";
import { requireActiveMembership } from "../../organizations";
import { BusyJobError, enqueue } from "../../outbox";
import { closedRefusal, orgStanding, standingRefusal } from "../../standing";
import type { AppCallDeps } from "../call";
import { allOfAppChanged, enqueueAppChanged } from "../database/changes";
import type { AppRef } from "../database/records";
import { lockHandles } from "../handles";
import { dropAppGrants, forgetAppGrants } from "../offers";
import { type Asking, managedApp } from "../requests";
import { APP_DELETE_JOB, type AppErasureDeps, eraseApp, type MayErase } from "./erase";
import { logOutsOf, runLogOuts, servicesOf } from "./log-out";

export { APP_DELETE_JOB, type AppErasureDeps, enqueueLeftAppDeletions, eraseApp, runAppDeletion } from "./erase";
export { signedInAt } from "./log-out";

const { outbox, workspaceApps } = schema;

type App = typeof workspaceApps.$inferSelect;

/** Between the log-out's end and the first thing taken away, where the server that ran it said nothing. */
const AFTER_LOG_OUT_MS = 5000;

/** Its handle from then on, so that another app may have the one it had. */
const goneHandle = (id: string) => `deleted-${id}`;

async function markDeleted(tx: Transaction, app: App, logsOutMs: number): Promise<void> {
  const from = (at: typeof workspaceApps.archivedAt) => sql`coalesce(${at}, now())`;
  await dropAppGrants(tx, app);
  await tx
    .update(workspaceApps)
    .set({
      handle: goneHandle(app.id),
      archivedAt: from(workspaceApps.archivedAt),
      deletedAt: sql`now()`,
      eraseFrom: sql`now() + make_interval(secs => ${logsOutMs / 1000})`,
    })
    .where(eq(workspaceApps.id, app.id));
  await enqueueAppChanged(tx, app, { state: true });
}

export interface AppDeletionDeps extends Omit<AppCallDeps, "db" | "appSandbox"> {
  db: Database;
  pubsub?: PubSub;
  appSandbox?: (AppCallDeps["appSandbox"] & AppErasureDeps["appSandbox"]) | null;
}

/**
 * Deletes an app for its owner or whoever manages the workspace's apps, also under a hold. `notLoggedOut`: the services
 * that its own code should have logged out of and didn't, for there was no time, no App sandbox, or no work in the workspace.
 */
export async function deleteWorkspaceApp(
  deps: AppDeletionDeps,
  asking: Asking,
  { agentId }: { agentId?: string | null } = {},
): Promise<{ notLoggedOut: string[] }> {
  const { db, appSandbox } = deps;
  const { orgId, userId } = asking;
  const { app, leaving, isHeld } = await db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    const closed = closedRefusal(await orgStanding(tx, orgId));
    if (closed) throw closed;
    await lockHandles(tx, orgId);
    const app = await managedApp(tx, asking, membership, true);
    const leaving = await logOutsOf(tx, app);
    const isHeld = (await standingRefusal(tx, orgId)) !== null;
    await markDeleted(tx, app, leaving && appSandbox && !isHeld ? APP_LOG_OUT_MS + AFTER_LOG_OUT_MS : 0);
    await recordAudit(tx, {
      orgId,
      actor: agentId ? { type: "agent", id: agentId } : { type: "person", id: userId },
      onBehalfOfUserId: agentId ? userId : null,
      action: "workspace_app.deleted",
      target: { type: "workspace_app", id: app.id },
      details: { app: app.name, handle: app.handle },
    });
    await enqueue(tx, {
      orgId,
      kind: APP_DELETE_JOB,
      payload: { appId: app.id },
      dedupeKey: `${APP_DELETE_JOB}:${app.id}`,
    });
    return { app, leaving, isHeld };
  });
  await gone(deps, app);
  await appSandbox?.endApp(app.id);
  if (!leaving) return { notLoggedOut: [] };
  const { version, logOuts } = leaving;
  if (!appSandbox || isHeld) return { notLoggedOut: servicesOf(logOuts) };
  const left = await runLogOuts({ ...deps, appSandbox }, version, logOuts);
  await eraseNow(db, app);
  return { notLoggedOut: servicesOf(left) };
}

/** Its code is done, so what it was given time for begins. */
const eraseNow = (db: Database, { id }: AppRef) =>
  db.transaction(async (tx) => {
    const now = sql`now()`;
    await tx.update(workspaceApps).set({ eraseFrom: now }).where(eq(workspaceApps.id, id));
    await tx
      .update(outbox)
      .set({ nextAttemptAt: now })
      .where(and(eq(outbox.dedupeKey, `${APP_DELETE_JOB}:${id}`), eq(outbox.status, "pending")));
  });

/**
 * Its open pages hear it, every list of the workspace's apps, and what its agents were given of them. At once: the job that
 * tells of a change goes with the app, whose jobs are taken away too.
 */
async function gone({ db, pubsub }: Pick<AppErasureDeps, "db" | "pubsub">, { id, orgId }: AppRef) {
  forgetAppGrants(orgId);
  if (pubsub) await allOfAppChanged(db, pubsub, { id, orgId });
  await publishListChanged(pubsub, orgId, "workspace_apps");
}

/**
 * Deletes an app with its workspace, or with all that a reset erases: to the end, with none of its code run and nobody told.
 * False: `may` said no meanwhile, and it goes on from there when it is asked again.
 */
export async function removeWorkspaceApp(
  deps: AppErasureDeps,
  { id, orgId }: { id: string; orgId: string },
  may?: MayErase,
): Promise<boolean> {
  const goesOn = await deps.db.transaction(async (tx) => {
    if (may && !(await may(tx))) return false;
    const [app] = await tx
      .select()
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, id), eq(workspaceApps.orgId, orgId), isNull(workspaceApps.deletedAt)))
      .for("update");
    if (app) await markDeleted(tx, app, 0);
    return true;
  });
  if (!goesOn) return false;
  await gone(deps, { id, orgId });
  return eraseApp(deps, { id, orgId }, may);
}

/**
 * Every app of a workspace that is deleted or starts over, one after another, and so that the transaction that ends either
 * has none left to take: an app's tables hold more locks than one transaction may. False: `may` said no.
 */
export async function removeOrgApps(deps: AppErasureDeps, orgId: string, may: MayErase): Promise<boolean> {
  const all = await deps.db.select({ id: workspaceApps.id }).from(workspaceApps).where(eq(workspaceApps.orgId, orgId));
  for (const { id } of all) if (!(await removeWorkspaceApp(deps, { id, orgId }, may))) return false;
  return true;
}

/** Asked by that transaction, once it holds the workspace's row: hands the job back over an app made meanwhile. */
export async function requireNoApps(tx: Transaction, orgId: string): Promise<void> {
  if ((await tx.$count(workspaceApps, eq(workspaceApps.orgId, orgId))) > 0)
    throw new BusyJobError("an app was made as the others went", 1000);
}
