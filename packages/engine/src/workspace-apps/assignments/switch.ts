/**
 * What whoever manages an agent says of the apps that may give it work (ADR 0409 §12): whether each does, how much of the
 * agent's month it may spend, and how far the agent may go, never further than was approved. Each arrives switched off.
 */
import { APP_AGENT_SHARE, APP_AGENT_SHARES } from "@agenteschat/adapters";
import { and, asc, type Database, type Executor, eq, isNull, schema, sql } from "@agenteschat/db";
import { agentRights, listsAgentTo, managesAgent, REACH_COLUMNS, requireAgentDetails } from "../../audience";
import { recordAudit } from "../../audit";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import { publishListChanged } from "../../events";
import type { Membership } from "../../organizations";
import { requireActiveMembership } from "../../organizations";
import { budgetPercent, budgetPeriodOf, canViewCost, effectiveAgentBudget } from "../../usage";
import type { AppRef } from "../database";
import { areAppsOn } from "../on";
import type { ReachDeps } from "../requests";
import { assertAppCanWork } from "../standing";
import { type AppAgentLevel, stricter } from "./approved";
import { spentOf } from "./share";
import { assignments, endAssignments, given, isOpen, shares } from "./state";

const { agents, workspaceApps } = schema;

/** What its manager said, or what holds until they do. `isOn` null: they said nothing yet, and it waits for them. */
export interface AgentShare {
  isOn: boolean | null;
  share: number;
  level: AppAgentLevel;
}
type ShareRow = Pick<typeof shares.$inferSelect, "isOn" | "share" | "level">;
const shareOf = (row: ShareRow | null | undefined, most: AppAgentLevel): AgentShare => ({
  isOn: row?.isOn ?? null,
  share: row?.share ?? APP_AGENT_SHARE,
  level: stricter(row?.level ?? most, most),
});

/** An agent an app may give work to, as whoever looks after the app reads it. */
export interface GivenWork extends AgentShare {
  need: string;
  /** `manages`: the reader decides whether it takes the app's work. A private agent's name is not said to everyone. */
  agent: { id: string; name: string | null; manages: boolean };
  /** How far it was approved to go. `level` is that, or less where its manager says so. */
  approved: AppAgentLevel;
  approvedAt: Date;
}

export async function givenWork(
  db: Executor,
  { id: appId }: AppRef,
  { userId, membership }: { userId: string; membership: Membership },
): Promise<GivenWork[]> {
  const rows = await db
    .select({ given, agent: agents, share: shares })
    .from(given)
    .innerJoin(agents, and(eq(agents.id, given.agentId), eq(agents.orgId, given.orgId), isNull(agents.deletedAt)))
    .leftJoin(shares, and(eq(shares.appId, given.appId), eq(shares.agentId, given.agentId)))
    .where(eq(given.appId, appId))
    .orderBy(asc(given.need));
  return rows.map(({ given: { need, level, approvedAt }, agent, share }) => ({
    need,
    agent: {
      id: agent.id,
      name: listsAgentTo(agent, userId, membership) ? agent.name : null,
      manages: managesAgent(agent, userId, membership),
    },
    approved: level,
    approvedAt,
    ...shareOf(share, level),
  }));
}

/** An app that may give an agent work, as the agent's Work tab shows it. */
export interface AgentAppWork extends AgentShare {
  app: { id: string; handle: string; name: string };
  /** How far it was approved to go, over all it asks of the agent. */
  approved: AppAgentLevel;
  /** Of what it may spend of the agent's month, how much it did: of a hundred. */
  used: number;
  /** The same as money, for whoever sees what the workspace spends. */
  cost: { spentNanoUsd: number; limitNanoUsd: number } | null;
  /** What the agent works on for it, and what stands in line. */
  working: number;
  waiting: number;
}
export interface AgentAppWorks {
  /** Whether the reader decides. */
  manages: boolean;
  /** The agent thinks on a plan: the app's work costs none of its budget, but for what the plan doesn't pay. */
  onPlan: boolean;
  apps: AgentAppWork[];
}

interface AskingAgent {
  orgId: string;
  userId: string;
  agentId: string;
}

/** For whoever sees how the agent works. */
export async function agentAppWorks(db: Database, asking: AskingAgent, now = new Date()): Promise<AgentAppWorks> {
  const { orgId, userId, agentId } = asking;
  const agent = await requireAgentDetails(db, userId, orgId, agentId);
  const membership = await requireActiveMembership(db, userId, orgId);
  const rows = areAppsOn()
    ? await db
        .select({
          app: { id: workspaceApps.id, handle: workspaceApps.handle, name: workspaceApps.name },
          approved: sql<AppAgentLevel>`case when bool_or(${given.level} = 'act') then 'act' else 'look' end`,
          isOn: shares.isOn,
          share: shares.share,
          level: shares.level,
        })
        .from(given)
        .innerJoin(workspaceApps, and(eq(workspaceApps.id, given.appId), isNull(workspaceApps.deletedAt)))
        .leftJoin(shares, and(eq(shares.appId, given.appId), eq(shares.agentId, given.agentId)))
        .where(and(eq(given.orgId, orgId), eq(given.agentId, agentId)))
        .groupBy(workspaceApps.id, shares.appId, shares.agentId)
        .orderBy(asc(workspaceApps.name), asc(workspaceApps.id))
    : [];
  const [budget, seesCost, spent, open] = await Promise.all([
    effectiveAgentBudget(db, agent),
    canViewCost(db, userId, orgId),
    spentOf(db, orgId, agentId, budgetPeriodOf(now)),
    db
      .select({ appId: assignments.appId, state: assignments.state, count: sql<number>`count(*)::int` })
      .from(assignments)
      .where(and(eq(assignments.agentId, agentId), isOpen))
      .groupBy(assignments.appId, assignments.state),
  ]);
  const inState = (appId: string, state: "running" | "waiting") =>
    open.find((one) => one.appId === appId && one.state === state)?.count ?? 0;
  return {
    manages: agentRights(agent, userId, membership).canManage,
    onPlan: (agent.brain || "model") !== "model",
    apps: rows.map(({ app, approved, isOn, share, level }) => {
      const its = shareOf(isOn === null || share === null || level === null ? null : { isOn, share, level }, approved);
      const spentNanoUsd = spent.find((one) => one.appId === app.id)?.spent ?? 0;
      const limitNanoUsd = Math.floor((budget * its.share) / 100);
      return {
        app,
        approved,
        ...its,
        used: budgetPercent(spentNanoUsd, limitNanoUsd),
        cost: seesCost ? { spentNanoUsd, limitNanoUsd } : null,
        working: inState(app.id, "running"),
        waiting: inState(app.id, "waiting"),
      };
    }),
  };
}

const noWork = () => new NotFoundError("No such app may give this agent work", "workspace_app.not_found");

/** For whoever manages the agent. Switched off, what the agent works on for the app ends (ADR 0409 §13). */
export async function changeAgentAppWork(
  deps: ReachDeps,
  { orgId, userId, agentId, appId }: AskingAgent & { appId: string },
  change: { isOn?: boolean; share?: number; level?: AppAgentLevel },
): Promise<AgentAppWorks> {
  if (change.share !== undefined && !(APP_AGENT_SHARES as readonly number[]).includes(change.share))
    throw new ValidationError(`A share is one of ${APP_AGENT_SHARES.join(", ")}`, "workspace_app.no_such_share");
  if (!areAppsOn()) throw noWork();
  await deps.db.transaction(async (tx) => {
    const membership = await requireActiveMembership(tx, userId, orgId);
    // The app first, as everything takes them.
    const [app] = await tx
      .select()
      .from(workspaceApps)
      .where(and(eq(workspaceApps.id, appId), eq(workspaceApps.orgId, orgId), isNull(workspaceApps.deletedAt)))
      .for("key share");
    const [agent] = await tx
      .select({ id: agents.id, name: agents.name, ...REACH_COLUMNS })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), isNull(agents.deletedAt)));
    if (!agent || !managesAgent(agent, userId, membership)) throw new ForbiddenError();
    // Held, so that no Need of it is taken back or bound anew meanwhile.
    const its = app
      ? await tx
          .select({ level: given.level })
          .from(given)
          .where(and(eq(given.appId, app.id), eq(given.agentId, agentId)))
          .for("share")
      : [];
    if (!app || its.length === 0) throw noWork();
    const most: AppAgentLevel = its.some(({ level }) => level === "act") ? "act" : "look";
    if (change.level === "act" && most === "look")
      throw new ValidationError(
        "Whoever manages the workspace's apps let it only look and tell",
        "workspace_app.level",
      );
    const which = and(eq(shares.appId, app.id), eq(shares.agentId, agentId));
    const [had] = await tx.select().from(shares).where(which).for("update");
    const before = shareOf(had, most);
    const next = {
      isOn: change.isOn ?? before.isOn ?? false,
      share: change.share ?? before.share,
      level: change.level ?? before.level,
    };
    // People take away under a hold and do not add (ADR 0414 §2).
    const adds =
      (next.isOn && !before.isOn) || next.share > before.share || (next.level === "act" && before.level === "look");
    if (adds) await assertAppCanWork(tx, app);
    const set = { ...next, changedByUserId: userId, changedAt: new Date() };
    await tx
      .insert(shares)
      .values({ orgId, appId: app.id, agentId, ...set })
      .onConflictDoUpdate({ target: [shares.appId, shares.agentId], set });
    if (before.isOn && !next.isOn)
      await endAssignments(
        tx,
        and(eq(assignments.appId, app.id), eq(assignments.agentId, agentId)),
        { state: "unavailable" },
        new Date(),
      );
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: "workspace_app.agent_work_changed",
      target: { type: "agent", id: agentId },
      appId: app.id,
      details: { app: app.name, handle: app.handle, agent: agent.name, ...next },
    });
  });
  await publishListChanged(deps.pubsub, orgId, "workspace_apps");
  return agentAppWorks(deps.db, { orgId, userId, agentId });
}

/** What an agent may do in what an app gives it now. Null: it takes none of it. Read at each thing it does. */
export async function levelNow(
  db: Executor,
  { appId, agentId, need }: { appId: string; agentId: string; need: string },
): Promise<AppAgentLevel | null> {
  const [row] = await db
    .select({ approved: given.level, isOn: shares.isOn, level: shares.level })
    .from(given)
    .innerJoin(shares, and(eq(shares.appId, given.appId), eq(shares.agentId, given.agentId)))
    .where(and(eq(given.appId, appId), eq(given.agentId, agentId), eq(given.need, need)));
  return row?.isOn ? stricter(row.approved, row.level) : null;
}
