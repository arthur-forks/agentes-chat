/** What people read of a page that waits for one of them (ADR 0411 §10): on its card in the channel, and on its own page. */
import { type Executor, eq, inArray, schema } from "@agenteschat/db";
import { type HandOff, type HandOffState, handOffs, workspaceAppVisits as visits } from "./state";

const { machines, users, workspaceApps } = schema;

export interface HandOffShown {
  id: string;
  state: HandOffState;
  /** What the browser waits for, in the app's own words. */
  doing: string;
  /** The computer the browser is on. Null: it was removed. */
  computer: string | null;
  app: { id: string; handle: string; name: string; ownerUserId: string | null };
  executionId: string;
  visitId: string;
  createdAt: string;
  /** Until when somebody may still come. */
  dueAt: string;
  /** Who has control, or had it as it ended. */
  controller: { id: string; name: string } | null;
  takenAt: string | null;
  endedAt: string | null;
}

export async function handOffsShown(db: Executor, rows: readonly HandOff[]): Promise<HandOffShown[]> {
  if (rows.length === 0) return [];
  const found = await db
    .select({
      id: handOffs.id,
      computer: machines.name,
      app: {
        ...{ id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name },
        ownerUserId: workspaceApps.ownerUserId,
      },
      controller: users.name,
    })
    .from(handOffs)
    .innerJoin(workspaceApps, eq(workspaceApps.id, handOffs.appId))
    .innerJoin(visits, eq(visits.id, handOffs.visitId))
    .leftJoin(machines, eq(machines.id, visits.machineId))
    .leftJoin(users, eq(users.id, handOffs.controllerUserId))
    .where(
      inArray(
        handOffs.id,
        rows.map(({ id }) => id),
      ),
    );
  return rows.flatMap((row) => {
    const its = found.find(({ id }) => id === row.id);
    if (!its) return [];
    const { id, state, doing, executionId, visitId, controllerUserId } = row;
    return {
      ...{ id, state, doing, executionId, visitId, app: its.app, computer: its.computer },
      createdAt: row.createdAt.toISOString(),
      dueAt: row.dueAt.toISOString(),
      controller: controllerUserId ? { id: controllerUserId, name: its.controller ?? "" } : null,
      takenAt: row.takenAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
    };
  });
}

/** Where a message keeps it, for the apps to draw. */
export const cardOf = (shown: HandOffShown) => ({ handOff: shown });
