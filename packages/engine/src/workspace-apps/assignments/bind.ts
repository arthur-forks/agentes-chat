/**
 * How an app comes to give an agent work, and no more does (ADR 0409 §12, §13): whoever manages the workspace's apps chooses
 * the agent a Need stands for and how far it may go. The agent's own manager then switches the app on (`switch.ts`).
 */
import { and, type Executor, eq, inArray, isNull, schema, sql } from "@agenteschat/db";
import { listsAgentTo } from "../../audience";
import { UUID } from "../../authority";
import { ValidationError } from "../../errors";
import { requireActiveMembership } from "../../organizations";
import type { AppRef } from "../database";
import type { AppAgentLevel } from "./approved";
import { assignments, endAssignments, given, shares } from "./state";

const { agents } = schema;

/** What a person chose for a Need as they approved it. */
export interface AgentChoice {
  /** The agent's id. */
  id: string;
  /** Left out: it only looks and tells. */
  level?: AppAgentLevel;
}

const noAgent = () => new ValidationError("Choose the agent the app gives work to", "workspace_app.no_such_agent");

/** Binds a Need, in a transaction that holds the app's row. Answers with the agent. */
export async function bindAgent(
  tx: Executor,
  app: AppRef,
  need: string,
  choice: AgentChoice | undefined,
  by: string,
): Promise<{ id: string; name: string; level: AppAgentLevel }> {
  const membership = await requireActiveMembership(tx, by, app.orgId);
  const [agent] =
    choice && UUID.test(choice.id)
      ? await tx
          .select()
          .from(agents)
          .where(and(eq(agents.id, choice.id), eq(agents.orgId, app.orgId), isNull(agents.deletedAt)))
          .for("share")
      : [];
  // The right hand works for the people of the workspace, each as they are (ADR 0137): never for an app.
  if (!agent || agent.archivedAt || agent.builtin || !listsAgentTo(agent, by, membership)) throw noAgent();
  const level = choice?.level ?? "look";
  const values = { agentId: agent.id, level, approvedByUserId: by, approvedAt: new Date() };
  await takeAgentsBack(tx, app, [need]);
  await tx.insert(given).values({ orgId: app.orgId, appId: app.id, need, ...values });
  return { id: agent.id, name: agent.name, level };
}

export type GivenAgent = typeof given.$inferSelect;

/**
 * Takes these Needs' agents back, whatever Version runs, and answers with them. What they work on for them ends, and what an
 * agent's manager had said of the app is forgotten once no Need stands for that agent: given again, it starts off.
 */
export async function takeAgentsBack(
  tx: Executor,
  app: AppRef,
  needs: readonly string[],
): Promise<(GivenAgent & { agentName?: string })[]> {
  if (needs.length === 0) return [];
  const gone = await tx
    .delete(given)
    .where(and(eq(given.appId, app.id), inArray(given.need, [...needs])))
    .returning();
  if (gone.length === 0) return [];
  const its = gone.map(({ need }) => need);
  await endAssignments(
    tx,
    and(eq(assignments.appId, app.id), inArray(assignments.need, its)),
    { state: "unavailable" },
    new Date(),
  );
  const still = tx
    .select({ id: given.id })
    .from(given)
    .where(and(eq(given.appId, shares.appId), eq(given.agentId, shares.agentId)));
  await tx.delete(shares).where(and(eq(shares.appId, app.id), sql`not exists ${still}`));
  const names = await tx
    .select({ id: agents.id, name: agents.name })
    .from(agents)
    .where(
      and(
        eq(agents.orgId, app.orgId),
        inArray(
          agents.id,
          gone.map(({ agentId }) => agentId),
        ),
      ),
    );
  return gone.map((one) => ({ ...one, agentName: names.find(({ id }) => id === one.agentId)?.name }));
}
