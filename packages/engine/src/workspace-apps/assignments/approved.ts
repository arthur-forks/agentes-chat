/** The agents an app may give work to (ADR 0409 §12): what its source asks for, and whom a person chose for each Need. */
import { and, asc, type Executor, eq, isNull, schema } from "@agenteschat/db";
import type { AppVersion } from "../versions";

const { agents, workspaceAppAgents: given } = schema;

export type AppAgentLevel = schema.WorkspaceAppAgentLevel;
export const APP_AGENT_LEVELS: readonly AppAgentLevel[] = ["look", "act"];
/** The one that lets it do less. */
export const stricter = (one: AppAgentLevel, other: AppAgentLevel): AppAgentLevel =>
  one === "act" && other === "act" ? "act" : "look";

/** An agent as the app's source asks for it. */
export interface AgentToApprove {
  need: string;
  label: string;
}
export const declaredAgents = ({ needs }: Pick<AppVersion["declaration"], "needs">): AgentToApprove[] =>
  Object.entries(needs).flatMap(([need, { need: is, label }]) => (is === "agent" ? [{ need, label }] : []));

export interface ApprovedAgent {
  need: string;
  agentId: string;
  level: AppAgentLevel;
}
/** A Need whose agent was deleted stands for nobody: it is asked for again. */
export const approvedAgents = (db: Executor, appId: string): Promise<ApprovedAgent[]> =>
  db
    .select({ need: given.need, agentId: given.agentId, level: given.level })
    .from(given)
    .innerJoin(agents, and(eq(agents.id, given.agentId), eq(agents.orgId, given.orgId), isNull(agents.deletedAt)))
    .where(eq(given.appId, appId))
    .orderBy(asc(given.need));

export const agentsToApprove = (declared: readonly AgentToApprove[], approved: readonly ApprovedAgent[]) =>
  declared.filter(({ need }) => !approved.some((one) => one.need === need));
