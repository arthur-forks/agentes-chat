/** Watching an app's browser, view only (ADR 0411 §10): its owner, and who manages the workspace's apps and drives browsers. */
import { and, type Executor, eq, isNotNull, isNull, schema } from "@agenteschat/db";
import { UUID } from "../../authority";
import { ConflictError, NotFoundError } from "../../errors";
import { can, type Membership, requireActiveMembership } from "../../organizations";
import { assignments, isOpen } from "../assignments/state";
import { managedApp } from "../requests";
import { assertActs, lookThere, type Seen } from "./control";
import type { HandOffDeps } from "./index";
import { handOffs, workspaceAppVisits as visits } from "./state";

const { agents, machines, users } = schema;

export interface Watching {
  orgId: string;
  userId: string;
  /** The app's id or handle. */
  app: string;
  visit: string;
}

/** Whether this member, who looks after the app, may see what its browser shows too. */
export const mayWatch = (membership: Membership, userId: string, ownerUserId: string | null) =>
  ownerUserId === userId || (can(membership, "manage_apps") && can(membership, "control_browsers"));

/** Each picture is asked for by itself, and whether they may see it with it. */
export async function watchVisit(deps: HandOffDeps, asking: Watching, not?: string): Promise<Seen> {
  const { db } = deps;
  const membership = await requireActiveMembership(db, asking.userId, asking.orgId);
  const app = await managedApp(db, asking, membership);
  if (!mayWatch(membership, asking.userId, app.ownerUserId))
    throw new NotFoundError("The app has no such browser open", "workspace_app.no_visit");
  await assertActs(db, app.id);
  const its = and(eq(visits.id, asking.visit), eq(visits.appId, app.id), isNotNull(visits.openedAt));
  const [visit] = UUID.test(asking.visit) ? await db.select().from(visits).where(its) : [];
  if (!visit) throw new NotFoundError("The app has no such browser open", "workspace_app.no_visit");
  if (visit.endedAt) throw new ConflictError("This browser is closed", "workspace_app.hand_off_over");
  // Whoever has control may type what is theirs alone.
  if (visit.held === "person") return { hidden: true };
  return lookThere(deps, visit.id, not);
}

export interface OpenVisit {
  id: string;
  computer: string;
  openedAt: Date;
  /** Who has it in place of the app's code, and since when. */
  held: "waiting" | "person" | "agent" | null;
  /** Whom it waits for, while it does. */
  waitsFor: "person" | "agent" | null;
  /** The name of who has it. Null too where whoever asks may not know of that agent. */
  heldBy: string | null;
  heldAt: Date | null;
}
type Agent = typeof agents.$inferSelect;
/** The browsers an execution has open. `knows`: whether whoever asks may know of this agent. */
export async function openVisitsOf(
  db: Executor,
  executionId: string,
  knows: (agent: Agent) => boolean,
): Promise<OpenVisit[]> {
  const rows = await db
    .select({
      ...{ id: visits.id, openedAt: visits.openedAt, held: visits.held, heldAt: visits.heldAt },
      ...{ computer: machines.name, person: users.name, agent: agents, work: assignments.id },
    })
    .from(visits)
    .innerJoin(machines, eq(machines.id, visits.machineId))
    .leftJoin(handOffs, and(eq(handOffs.visitId, visits.id), eq(handOffs.state, "held")))
    .leftJoin(users, eq(users.id, handOffs.controllerUserId))
    .leftJoin(assignments, and(eq(assignments.visitId, visits.id), isOpen))
    .leftJoin(agents, eq(agents.id, assignments.agentId))
    .where(and(eq(visits.executionId, executionId), isNull(visits.endedAt)))
    .orderBy(visits.id);
  return rows.flatMap(({ openedAt, person, agent, work, ...one }) => {
    if (!openedAt) return [];
    const heldBy = one.held === "person" ? person : one.held === "agent" && agent && knows(agent) ? agent.name : null;
    return [{ ...one, openedAt, heldBy, waitsFor: one.held === "waiting" ? (work ? "agent" : "person") : null }];
  });
}
