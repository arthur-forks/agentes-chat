/**
 * Tells an app's code of one change of an account (ADR 0408 §7), by the rules of a webhook's kept call: what it came to is
 * written in one transaction, by the claim it was taken with, and a server that ends before leaves it to be told again.
 */
import { APP_HANDLER_WAITS_MS } from "@agenteschat/adapters";
import { and, eq, gt, isNotNull, isNull, type Transaction } from "@agenteschat/db";
import type { OutboxJob } from "../../outbox";
import { callAppAccountChanged } from "../call";
import type { AppRef } from "../database/records";
import { tellOfHalted } from "../executions/halted";
import { jobDone } from "../executions/line";
import { holdApp } from "../executions/state";
import { errorOf } from "../failure";
import { NO_PLACE, requireReady, tryHandler } from "../handlers";
import { isUpdating } from "../migrations";
import { pauseReason, stateColumns, stateOf } from "../standing";
import { testedAs, versionOf } from "../versions";
import { fillChanges } from "./line";
import {
  type AccountChange,
  type AppAccountChangeDeps,
  changes,
  hears,
  ofKey,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

type Taken = NonNullable<Awaited<ReturnType<typeof take>>>;

/** Null: there is nothing to do of it now, and it is back in the line if it is still to be done. */
async function take({ db, appDatabases }: AppAccountChangeDeps, app: AppRef, changeId: number, jobId: string) {
  const its = and(eq(changes.id, changeId), eq(changes.appId, app.id));
  const [found] = await db
    .select({ change: changes, updating: isUpdating, version: workspaceAppVersions, ...stateColumns() })
    .from(changes)
    .innerJoin(workspaceApps, eq(workspaceApps.id, changes.appId))
    .leftJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(its);
  const leave = (write?: (tx: Transaction) => Promise<unknown>) =>
    db.transaction(async (tx) => {
      await write?.(tx);
      await jobDone(tx, jobId);
      return null;
    });
  if (!found?.change.queuedAt) return leave();
  const standing = stateOf(found);
  if (pauseReason(standing)) return leave((tx) => tx.update(changes).set(NO_PLACE).where(its));
  const version = found.version && testedAs(versionOf(found.version), app.id);
  // Another Version is live, whose code asks for no word of it.
  if (!version || !hears(version.declaration, found.change.account))
    return leave((tx) => tx.delete(changes).where(its));
  requireReady(found.updating, appDatabases);
  const [mine] = await db
    .update(changes)
    .set({ claim: crypto.randomUUID() })
    .where(and(its, isNotNull(changes.queuedAt)))
    .returning();
  if (!mine?.claim) return null;
  return { change: { ...mine, claim: mine.claim }, version, standing, jobId };
}

/** The try that took the change still has it. */
const isTaken = ({ id, claim }: AccountChange & { claim: string }) =>
  and(eq(changes.id, id), eq(changes.claim, claim), isNull(changes.haltedAt));

/** One job of the outbox. Throws only to be tried again as it is, with nothing counted. */
export async function runChange(deps: AppAccountChangeDeps, job: OutboxJob): Promise<void> {
  const { changeId, appId } = job.payload as { changeId: number; appId: string };
  const app = { id: appId, orgId: job.orgId ?? "" };
  const taken = await take(deps, app, changeId, job.id);
  if (taken) await handle(deps, app, taken);
  await fillChanges(deps, app);
}

async function handle(deps: AppAccountChangeDeps, app: AppRef, { change, version, standing, jobId }: Taken) {
  const { db } = deps;
  const { id, account, key, state } = change;
  const tried = await tryHandler(deps, {
    names: { appId: app.id, account },
    isHeld: async () => (await db.select({ id: changes.id }).from(changes).where(isTaken(change))).length > 0,
    letGo: () => db.update(changes).set({ claim: null }).where(isTaken(change)),
    call: (signal, ask) => callAppAccountChanged(deps, version, standing, { ...{ account, key, state, signal, ask } }),
  });
  const halted = await db.transaction(async (tx) => {
    if (!(await holdApp(tx, app))) return false;
    const now = deps.now?.() ?? new Date();
    const its = eq(changes.id, id);
    const [held] = await tx.select().from(changes).where(isTaken(change)).for("update");
    await jobDone(tx, jobId);
    if (!held) return false;
    if (!tried || tried.isPaused) {
      await tx.update(changes).set(NO_PLACE).where(its);
      return false;
    }
    const { answer } = tried;
    // Something else became of the account since: the code hears of that, and what this was to do is over.
    const [later] = answer.ok
      ? []
      : await tx
          .select({ id: changes.id })
          .from(changes)
          .where(and(ofKey(app.id, change), gt(changes.id, id)))
          .limit(1);
    if (answer.ok || later) {
      await tx.delete(changes).where(its);
      return false;
    }
    const attempts = held.attempts + 1;
    const error = errorOf(answer.error, answer.logs, version);
    const wait = APP_HANDLER_WAITS_MS[attempts - 1];
    const next =
      wait === undefined ? { dueAt: null, haltedAt: now } : { dueAt: new Date(now.getTime() + wait), haltedAt: null };
    await tx
      .update(changes)
      .set({ ...NO_PLACE, ...next, attempts, error })
      .where(its);
    return wait === undefined;
  });
  if (halted) await tellOfHalted(deps, app);
}
