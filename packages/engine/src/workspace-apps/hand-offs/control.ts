/**
 * What a person does with a page that waits for one (ADR 0411 §10): takes control, one at a time, sees it and uses it, and
 * says that they are done or give up. Whether they still may is asked with each of these. What the computer lets them do on the
 * page, and what it keeps out of the picture, is its own to hold (`apps/server/runner/visits.ts`).
 *
 * Whatever takes both takes the Visit before the row of what waits there, as `endVisits` does.
 */
import { type BrowserInputEvent, VISIT_ENDS, type VisitHolder, type VisitLook } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, isNull, schema, type Transaction } from "@agenteschat/db";
import { recordAudit } from "../../audit";
import { UUID } from "../../authority";
import { ConflictError, NotFoundError } from "../../errors";
import { MachineRequestError } from "../../machine-hub";
import { MachineOfflineError, MachinePausedError } from "../../machines";
import { requireActiveMembership } from "../../organizations";
import { appHeld, assertAppCanWork, isAppHeld, stateColumns, stateOf } from "../standing";
import { endVisits, type VisitEnding } from "../visits/state";
import { type HandOffShown, handOffsShown } from "./card";
import type { HandOffDeps } from "./index";
import {
  backToCode,
  byHandOff,
  type HandOff,
  handOffs,
  letWait,
  mayComeSql,
  moved,
  workspaceAppVisits as visits,
} from "./state";

const { organizations, workspaceApps } = schema;

export interface HandOffAsking {
  orgId: string;
  userId: string;
  handOff: string;
}

const none = () => new NotFoundError("Nothing waits for you here", "workspace_app.no_hand_off");
const over = () => new ConflictError("This page doesn't wait for anybody any more", "workspace_app.hand_off_over");
const taken = () => new ConflictError("You don't have control of this page", "workspace_app.hand_off_taken");
const away = () => new ConflictError("The computer this browser is on is away", "workspace_app.computer_away");

/** One that asks this person, whatever became of it. Throws what one that isn't there does for anybody else. */
export async function askedOf(db: Executor, { orgId, userId, handOff }: HandOffAsking): Promise<HandOff> {
  await requireActiveMembership(db, userId, orgId);
  const its = and(byHandOff(handOff), eq(handOffs.orgId, orgId), mayComeSql(userId));
  const [row] = UUID.test(handOff) ? await db.select().from(handOffs).where(its) : [];
  if (!row) throw none();
  return row;
}

export interface HandOffPage extends HandOffShown {
  /** Whether the reader has control now. */
  mine: boolean;
}
export async function readHandOff(db: Database, asking: HandOffAsking): Promise<HandOffPage> {
  const [shown] = await handOffsShown(db, [await askedOf(db, asking)]);
  if (!shown) throw none();
  return { ...shown, mine: shown.state === "held" && shown.controller?.id === asking.userId };
}

/** Nothing of a browser is shown or pressed whose app doesn't act: it is about to close (`service.ts`). */
export async function assertActs(db: Executor, appId: string): Promise<void> {
  const [found] = await db
    .select(stateColumns())
    .from(workspaceApps)
    .innerJoin(organizations, eq(organizations.id, workspaceApps.orgId))
    .where(eq(workspaceApps.id, appId));
  const standing = found && stateOf(found);
  if (standing && isAppHeld(standing)) throw appHeld();
  if (standing?.state !== "live") throw new ConflictError("This app is paused", "workspace_app.paused");
}

/** Runs `change` on one that is open, its Visit and then its row held. `first`: what is asked of one that is over too. */
async function onOpen<T>(
  db: Database,
  asking: HandOffAsking,
  change: (tx: Transaction, row: HandOff) => Promise<T>,
  first?: (tx: Transaction, row: HandOff) => Promise<void>,
): Promise<T> {
  const { visitId } = await askedOf(db, asking);
  return db.transaction(async (tx) => {
    const [visit] = await tx
      .select({ id: visits.id })
      .from(visits)
      .where(and(eq(visits.id, visitId), isNull(visits.endedAt)))
      .for("update");
    const [row] = await tx
      .select()
      .from(handOffs)
      .where(and(byHandOff(asking.handOff), mayComeSql(asking.userId)))
      .for("update");
    if (!row) throw none();
    await first?.(tx, row);
    if (!visit || row.endedAt) throw over();
    return change(tx, row);
  });
}

const machineOf = async (db: Database, visitId: string) =>
  (await db.select({ id: visits.machineId }).from(visits).where(eq(visits.id, visitId)))[0]?.id;

/** Whoever asked hears that the computer is away. What else it says of a Visit that isn't there ends it. */
async function atComputer<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    const isAway =
      error instanceof MachineOfflineError ||
      error instanceof MachinePausedError ||
      error instanceof MachineRequestError;
    throw isAway ? away() : error;
  }
}
const endOf = (reason: string | undefined): VisitEnding => VISIT_ENDS.find((one) => one === reason) ?? "browser_gone";
/** Its browser isn't there any more. */
export async function gone({ db, now }: Pick<HandOffDeps, "db" | "now">, visitId: string, reason?: string) {
  await db.transaction((tx) => endVisits(tx, eq(visits.id, visitId), endOf(reason), now?.() ?? new Date()));
}

/** Has the computer keep the browser for whoever has it now. Answers whether it is there still. */
export async function holdThere(
  { machines }: Pick<HandOffDeps, "machines">,
  machineId: string,
  visit: string,
  by: VisitHolder,
) {
  return machines.call(machineId, { op: "visit.hold", visit, by });
}

/** Takes control. Nobody else can until they are done, give up or go away. */
export async function takeControl(deps: HandOffDeps, asking: HandOffAsking): Promise<HandOffPage> {
  const { db } = deps;
  const { orgId, userId } = asking;
  const mayWork = async (tx: Transaction, { appId }: HandOff) => {
    await assertAppCanWork(tx, { id: appId, orgId });
    await assertActs(tx, appId);
  };
  const take = async (tx: Transaction, row: HandOff) => {
    const now = deps.now?.() ?? new Date();
    if (row.state === "held") {
      if (row.controllerUserId !== userId) throw taken();
      await tx.update(handOffs).set({ seenAt: now }).where(byHandOff(row.id));
      return row;
    }
    if (row.dueAt <= now) throw over();
    const [held] = await tx
      .update(handOffs)
      .set({ state: "held", controllerUserId: userId, takenAt: now, seenAt: now })
      .where(byHandOff(row.id))
      .returning();
    await tx.update(visits).set({ held: "person", usedAt: now }).where(eq(visits.id, row.visitId));
    await moved(tx, [held as HandOff]);
    const [shown] = await handOffsShown(tx, [row]);
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      ...(row.channelId ? { channelId: row.channelId } : {}),
      action: "workspace_app.hand_off_taken",
      target: { type: "workspace_app", id: row.appId },
      details: {
        app: shown?.app.name,
        handle: shown?.app.handle,
        computer: shown?.computer,
        execution: row.executionId,
      },
    });
    return held as HandOff;
  };
  const row = await onOpen(db, asking, take, mayWork);
  deps.wake?.();
  const machineId = await machineOf(db, row.visitId);
  if (machineId) {
    // Away, it is told with the first press: they see that it is.
    const held = await holdThere(deps, machineId, row.visitId, "person").catch(() => null);
    if (held && !held.held) {
      await gone(deps, row.visitId, held.reason);
      throw over();
    }
  }
  return readHandOff(db, asking);
}

/** They have control now. */
const requireTheirs = (row: HandOff, userId: string) => {
  if (row.endedAt) throw over();
  if (row.state !== "held" || row.controllerUserId !== userId) throw taken();
};

/** They did what they could: the browser goes back to the app's code, which hears how it went. */
export async function endControl(
  deps: HandOffDeps,
  asking: HandOffAsking,
  how: "done" | "given_up",
): Promise<HandOffPage> {
  await onOpen(deps.db, asking, async (tx, row) => {
    requireTheirs(row, asking.userId);
    const now = deps.now?.() ?? new Date();
    const [ended] = await tx.update(handOffs).set({ state: how, endedAt: now }).where(byHandOff(row.id)).returning();
    await backToCode(tx, row.visitId, now);
    await moved(tx, [ended as HandOff]);
  });
  deps.wake?.();
  return readHandOff(deps.db, asking);
}

/** They go, and it waits for somebody again. One that is over by then stays as it is. */
export async function leaveControl(deps: HandOffDeps, asking: HandOffAsking): Promise<HandOffPage> {
  if ((await askedOf(deps.db, asking)).endedAt) return readHandOff(deps.db, asking);
  await onOpen(deps.db, asking, async (tx, row) => {
    requireTheirs(row, asking.userId);
    await letWait(tx, [row]);
  });
  deps.wake?.();
  const { visitId } = await askedOf(deps.db, asking);
  const machineId = await machineOf(deps.db, visitId);
  if (machineId) await holdThere(deps, machineId, visitId, "nobody").catch(() => null);
  return readHandOff(deps.db, asking);
}

export type Seen = { look: VisitLook } | { same: true } | { hidden: true };

/** What the page shows, for the person who has control, once it is another picture than `not`. */
export async function lookAt(deps: HandOffDeps, asking: HandOffAsking, not?: string): Promise<Seen> {
  const row = await askedOf(deps.db, asking);
  await assertActs(deps.db, row.appId);
  requireTheirs(row, asking.userId);
  await deps.db
    .update(handOffs)
    .set({ seenAt: deps.now?.() ?? new Date() })
    .where(and(byHandOff(row.id), eq(handOffs.controllerUserId, asking.userId), eq(handOffs.state, "held")));
  return lookThere(deps, row.visitId, not);
}

export async function lookThere(deps: HandOffDeps, visit: string, not?: string): Promise<Seen> {
  const machineId = await machineOf(deps.db, visit);
  if (!machineId) throw over();
  const seen = await atComputer(() =>
    deps.machines.call(machineId, { op: "visit.look", visit, ...(not ? { not } : {}) }),
  );
  if (!("gone" in seen)) return seen;
  await gone(deps, visit);
  throw over();
}

/** What they press and type there. `kept`: some of it would have changed what the platform typed, and did nothing. */
export async function useControl(
  deps: HandOffDeps,
  asking: HandOffAsking,
  { events, back }: { events: BrowserInputEvent[]; back?: true },
): Promise<{ kept: boolean }> {
  const { db } = deps;
  const row = await askedOf(db, asking);
  await assertAppCanWork(db, { id: row.appId, orgId: row.orgId });
  await assertActs(db, row.appId);
  requireTheirs(row, asking.userId);
  const now = deps.now?.() ?? new Date();
  const [visit] = await db
    .update(visits)
    .set({ usedAt: now })
    .where(and(eq(visits.id, row.visitId), isNull(visits.endedAt), eq(visits.held, "person")))
    .returning({ machineId: visits.machineId });
  if (!visit) throw over();
  const asked = { op: "visit.hand" as const, visit: row.visitId, events, ...(back ? { back } : {}) };
  const did = await atComputer(() => deps.machines.call(visit.machineId, asked));
  if ("did" in did) return { kept: did.kept === true };
  await gone(deps, row.visitId);
  throw over();
}
