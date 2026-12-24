/**
 * Cancelling (ADR 0405 §7): the executions with what they started, the Steps that run, and the clean-up. A cancelled one is
 * over at once where nothing of it runs and its function declares no clean-up. Else a Step that runs is told and has its
 * grace (`run.ts`), then the clean-up runs, once, and with that it has ended.
 */
import { and, eq, inArray, isNull, ne, or, rowsOf, sql, type Transaction } from "@agenteschat/db";
import type { AppRef } from "../database";
import { versionOf } from "../versions";
import {
  type Execution,
  events,
  executions,
  inBatches,
  leaveAll,
  steps,
  work,
  workspaceApps,
  workspaceAppVersions,
} from "./state";

/** The name its Step goes by. */
const CLEANUP = "cleanup";

/** These of the app's and whatever they started that doesn't stand alone, for as long as it hasn't ended. */
async function withChildren(tx: Transaction, app: AppRef, ids: string[]): Promise<Execution[]> {
  const inFlight = sql`e.app_id = ${app.id} and e.ended_at is null and e.state <> 'cancelled'`;
  const tree = rowsOf<{ id: string }>(
    await tx.execute(sql`
      with recursive tree as (
        select e.id from workspace_app_executions e where ${inArray(sql`e.id`, ids)} and ${inFlight}
        union select e.id from workspace_app_executions e join tree on tree.id = e.parent_id where ${inFlight} and not e.alone
      ) select id from tree`),
  );
  const found: Execution[] = [];
  await inBatches(tree, async (some) => {
    found.push(
      ...(await tx
        .select()
        .from(executions)
        .where(
          and(
            inArray(
              executions.id,
              some.map(({ id }) => id),
            ),
            isNull(executions.endedAt),
            ne(executions.state, "cancelled"),
          ),
        )
        .orderBy(executions.id)
        .for("no key update")),
    );
  });
  return found;
}

/**
 * Cancels these and what they started. The caller holds the app and its starts, so that none of theirs is being started
 * meanwhile. Answers all that were cancelled by it.
 */
export async function cancelThese(tx: Transaction, app: AppRef, ids: string[], now: Date): Promise<Execution[]> {
  const found = await withChildren(tx, app, ids);
  const lost = found.some(({ halt, state }) => state === "halted" && halt?.why === "files_lost");
  const live = lost ? await liveVersionOf(tx, app) : null;
  await inBatches(found, async (some) => {
    const its = some.map(({ id }) => id);
    // A Step that a worker has goes on until it ends or is cut off.
    await tx.delete(work).where(and(inArray(work.executionId, its), or(isNull(work.stepId), isNull(work.claim))));
    await tx.delete(events).where(inArray(events.executionId, its));
    await tx
      .update(steps)
      .set({ state: "left", endedAt: now })
      .where(
        and(
          inArray(steps.executionId, its),
          eq(steps.state, "open"),
          sql`not exists (select 1 from ${work} runs where runs.id = ${steps.id})`,
        ),
      );
    await tx
      .update(executions)
      .set({
        state: "cancelled",
        haltedAt: null,
        movesToId: null,
        // The turn it held went to another as it was Halted.
        beganAt: sql`case when ${executions.state} = 'halted' then null else ${executions.beganAt} end`,
        // The code it was on is gone, so its clean-up is the live Version's.
        versionId: live
          ? sql`case when ${executions.halt}->>'why' = 'files_lost' then ${live.id}::uuid else ${executions.versionId} end`
          : undefined,
      })
      .where(inArray(executions.id, its));
  });
  for (const ex of found) {
    if (live && ex.halt?.why === "files_lost" && ex.state === "halted") ex.versionId = live.id;
    ex.state = "cancelled";
  }
  await windDown(tx, found, now);
  return found;
}

async function liveVersionOf(tx: Transaction, app: AppRef) {
  const [row] = await tx
    .select({ version: workspaceAppVersions })
    .from(workspaceApps)
    .innerJoin(workspaceAppVersions, eq(workspaceAppVersions.id, workspaceApps.liveVersionId))
    .where(eq(workspaceApps.id, app.id));
  return row?.version ?? null;
}

/**
 * Takes cancelled executions as far as they can go now: one with a Step that still runs stays, one whose clean-up is still
 * to be run gets it, and the rest have ended (`endedAt`). The caller holds them.
 */
export async function windDown(tx: Transaction, some: Execution[], now: Date): Promise<void> {
  await inBatches(some, async (batch) => {
    const ids = batch.map(({ id }) => id);
    const busy = await tx.selectDistinct({ id: work.executionId }).from(work).where(inArray(work.executionId, ids));
    const cleaned = await tx
      .select({ id: steps.executionId })
      .from(steps)
      .where(and(inArray(steps.executionId, ids), eq(steps.kind, "cleanup")));
    const versions = await tx
      .select()
      .from(workspaceAppVersions)
      .where(inArray(workspaceAppVersions.id, [...new Set(batch.map(({ versionId }) => versionId))]));
    const has = (list: { id: string }[]) => {
      const all = new Set(list.map(({ id }) => id));
      return ({ id }: Execution) => all.has(id);
    };
    const declared = new Map(versions.map((version) => [version.id, versionOf(version).declaration.durable]));
    const still = batch.filter((ex) => !has(busy)(ex));
    const toClean = still.filter((ex) => !has(cleaned)(ex) && declared.get(ex.versionId)?.[ex.name]?.cleanup);
    if (toClean.length > 0) {
      const made = await tx
        .insert(steps)
        .values(
          toClean.map(({ id, orgId }) => ({
            ...{ orgId, executionId: id, kind: "cleanup" as const, name: CLEANUP, nth: 0, createdAt: now },
          })),
        )
        .onConflictDoNothing()
        .returning({ id: steps.id, executionId: steps.executionId });
      const { appId, orgId } = toClean[0] as Execution;
      await tx.insert(work).values(
        made.map(({ id, executionId }) => ({ ...{ id, orgId, appId, executionId, stepId: id, dueAt: now } })),
      );
    }
    const cleaning = new Set(toClean.map(({ id }) => id));
    const over = still.filter(({ id }) => !cleaning.has(id));
    if (over.length > 0) await endCancelled(tx, over, now);
  });
}

/** They have ended, with whatever of them was still to be done. */
export async function endCancelled(tx: Transaction, some: Execution[], now: Date): Promise<void> {
  const ids = some.map(({ id }) => id);
  await leaveAll(tx, ids, now);
  await tx.update(executions).set({ endedAt: now }).where(inArray(executions.id, ids));
  for (const ex of some) ex.endedAt = now;
}
