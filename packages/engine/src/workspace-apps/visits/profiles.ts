/**
 * The browser profiles an app keeps on its computer (ADR 0411 §7), as the server knows of them: by a digest of the key its
 * code gave. They are on the computer alone, and what the server writes down is only what has yet to go there.
 */
import { createHash } from "node:crypto";
import { and, type Database, type Executor, eq, inArray, isNull, lt, or, schema, sql } from "@agenteschat/db";
import { type MachineCaller, MachineRequestError } from "../../machine-hub";
import { MachineDroppedError, MachineOfflineError, machineOnline } from "../../machines";
import type { AppRef } from "../database";
import { browsers, visits } from "./state";

const { machines, workspaceApps, workspaceAppBrowserRemovals: removals } = schema;

/** What a computer is told in place of the key, which is often a client's name or number. */
export const profileDigest = ({ id }: Pick<AppRef, "id">, key: string) =>
  createHash("sha256").update(`${id}\n${key}`).digest("hex");

/** An app and the tests of its Versions, each of which keeps profiles of its own (ADR 0412 §6). */
export async function withTests(tx: Executor, { id, orgId }: AppRef): Promise<AppRef[]> {
  const its = and(eq(workspaceApps.testOf, id), isNull(workspaceApps.deletedAt));
  const tests = await tx.select({ id: workspaceApps.id, orgId: workspaceApps.orgId }).from(workspaceApps).where(its);
  return [{ id, orgId }, ...tests];
}

/** Writes down that a computer has to let go of a profile of an app's, or of all of it. */
export async function oweRemoval(tx: Executor, { id: appId, orgId }: AppRef, machineIds: string[], profile?: string) {
  if (machineIds.length === 0) return;
  // All of it says each of them too.
  if (!profile)
    await tx.delete(removals).where(and(eq(removals.appId, appId), inArray(removals.machineId, machineIds)));
  await tx
    .insert(removals)
    .values([...new Set(machineIds)].map((machineId) => ({ orgId, appId, machineId, profile: profile ?? null })))
    .onConflictDoNothing();
}
/**
 * The computers that an app has browsers on, for all it keeps there to go: it is deleted, or it is a test that ended, whose
 * profiles are its own and where it opened one.
 */
export async function leaveComputers(tx: Executor, app: AppRef) {
  const bound = tx.select({ id: browsers.machineId }).from(browsers).where(eq(browsers.appId, app.id));
  // A Visit's row outlives its computer's, to which nothing is owed any more.
  const opened = tx
    .select({ id: machines.id })
    .from(visits)
    .innerJoin(machines, eq(machines.id, visits.machineId))
    .where(eq(visits.appId, app.id));
  const has = await bound.union(opened);
  await oweRemoval(
    tx,
    app,
    has.map(({ id }) => id),
  );
}

/** A computer that was asked and said nothing is asked again after this. */
const AGAIN_AFTER_MS = 2 * 60_000;
const AT_ONCE = 50;

export function createProfileRemovals({
  db,
  machines: hub,
  log,
}: {
  db: Database;
  machines: Pick<MachineCaller, "call">;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
}) {
  type Removal = typeof removals.$inferSelect;
  /** Asks for one, unless another server just did: said twice, the second could take what the app kept since. */
  async function ask({ id, machineId, appId: app, profile }: Removal): Promise<boolean> {
    const free = or(isNull(removals.askedAt), lt(removals.askedAt, sql`now() - ${AGAIN_AFTER_MS} * interval '1 ms'`));
    const mine = await db
      .update(removals)
      .set({ askedAt: sql`now()` })
      .where(and(eq(removals.id, id), free))
      .returning({ id: removals.id });
    if (mine.length === 0) return false;
    try {
      if (profile) await hub.call(machineId, { op: "visit.profile.delete", app, key: profile });
      else await hub.call(machineId, { op: "visit.forget", app });
    } catch (error) {
      // An older runner knows of no profiles, and so has none.
      const hasNone = error instanceof MachineRequestError && ["bad_request", "unsupported"].includes(error.code);
      if (error instanceof MachineOfflineError && !(error instanceof MachineDroppedError)) {
        await db.update(removals).set({ askedAt: null }).where(eq(removals.id, id));
        return false;
      }
      if (!hasNone) {
        log?.warn("an app's browser profiles are on a computer still", { app, machineId, error: String(error) });
        return false;
      }
    }
    await db.delete(removals).where(eq(removals.id, id));
    return true;
  }

  return {
    /** Whether nothing an app opens there now could be taken by a removal from before. It has those done first. */
    async isClear({ id }: AppRef, machineId: string, profile?: string): Promise<boolean> {
      const its = [eq(removals.appId, id), eq(removals.machineId, machineId)];
      const which = profile ? or(isNull(removals.profile), eq(removals.profile, profile)) : isNull(removals.profile);
      const left = await db
        .select()
        .from(removals)
        .where(and(...its, which));
      return (await Promise.all(left.map(ask))).every(Boolean);
    },
    /** What is left for the computers that are there now. */
    async work(): Promise<void> {
      const due = await db.selectDistinct({ machineId: removals.machineId }).from(removals);
      if (due.length === 0) return;
      const ids = due.map(({ machineId }) => machineId);
      const all = await db.select().from(machines).where(inArray(machines.id, ids));
      const of = (some: typeof all) => some.map(({ id }) => id);
      const [gone, there] = [all.filter(({ deletedAt }) => deletedAt), all.filter((one) => machineOnline(one))];
      if (gone.length > 0) await db.delete(removals).where(inArray(removals.machineId, of(gone)));
      if (there.length === 0) return;
      const left = await db
        .select()
        .from(removals)
        .where(inArray(removals.machineId, of(there)))
        .orderBy(removals.id)
        .limit(AT_ONCE);
      await Promise.all(left.map(ask));
    },
  };
}
