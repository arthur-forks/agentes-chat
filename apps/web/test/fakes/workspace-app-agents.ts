/** Test fake: the agents an app gives work to (ADR 0409 §12), same shapes as the server's. */
import {
  type AgentAppWork,
  type ApiClient,
  ApiError,
  type WorkspaceAppAccessChange,
  type WorkspaceAppAgentWork,
  type WorkspaceAppGivenAgent,
  type WorkspaceAppReachPiece,
} from "@agenteschat/client";
import type { FakeAppAccess } from "./workspace-apps";

/** The apps that may give each agent work, by the agent's id. */
export type FakeAgentAppWork = Record<string, AgentAppWork>;

type AgentPiece = Extract<WorkspaceAppReachPiece, { kind: "agent" }>;
export const fakeAgentPiece = (need: string, over: Partial<AgentPiece> = {}): AgentPiece => ({
  ...{ id: `agent:${need}`, kind: "agent", need, label: "Reading what people order" },
  ...over,
});
/** One agent an app was given, which nobody that manages it said a word of yet. */
export const fakeGivenAgent = (
  need: string,
  { agent, ...over }: Partial<Omit<WorkspaceAppGivenAgent, "agent">> & Pick<WorkspaceAppGivenAgent, "agent">,
): WorkspaceAppGivenAgent => ({
  ...{ need, label: "Reading what people order", agent, isOn: null, share: 10, level: "look", approved: "look" },
  ...{ approvedAt: "2026-12-23T12:00:00.000Z", used: true, ...over },
});
/** Work a Step gave. */
export const fakeAgentWork = (over: Partial<WorkspaceAppAgentWork> = {}): WorkspaceAppAgentWork => ({
  ...{ id: "work-1", need: "reader", agent: "Ada", state: "running", why: null, task: null, ...over },
});

type AppOfAgent = AgentAppWork["apps"][number];
/** One app that may give an agent work, as the agent's settings have it: it waits for its manager. */
export const fakeAppOfAgent = (over: Partial<AppOfAgent> = {}): AppOfAgent => ({
  app: { id: "app-orders", handle: "orders", name: "Orders" },
  ...{ isOn: null, share: 10, level: "look", approved: "look" },
  ...{ used: 0, cost: { spentNanoUsd: 0, limitNanoUsd: 4_000_000_000 }, working: 0, waiting: 0, ...over },
});
export const fakeAppWork = (apps: AppOfAgent[], over: Partial<AgentAppWork> = {}): AgentAppWork => ({
  ...{ manages: true, onPlan: false, apps, ...over },
});

/** What a change of an app's Reach does to its agents: the pieces it asks for again. */
export function changeAgents(access: FakeAppAccess, change: WorkspaceAppAccessChange): WorkspaceAppReachPiece[] {
  const out = access.agents?.filter(({ need }) => change.agentsOut?.includes(need)) ?? [];
  access.agents = access.agents?.filter((one) => !out.includes(one));
  const missing = access.agentsMissing ?? [];
  if (out.length > 0)
    access.agentsMissing = [
      ...missing,
      ...out.flatMap(({ need, label, used }) => (used ? [{ need, label: label ?? "", asked: false }] : [])),
    ];
  const again = missing.filter(({ need }) => change.agentsAgain?.includes(need));
  for (const one of again) one.asked = true;
  return again.map(({ need, label }) => fakeAgentPiece(need, { label }));
}

export const createFakeAgentAppWork = (
  log: (method: string, ...args: unknown[]) => void,
  work: () => FakeAgentAppWork,
  refusal: () => ApiError | undefined,
): Pick<ApiClient["workspaceApps"], "agentWork" | "changeAgentWork"> => ({
  agentWork: async (_orgId, agentId) => structuredClone(work()[agentId] ?? fakeAppWork([])),
  changeAgentWork: async (orgId, agentId, appId, change) => {
    log("workspaceApps.changeAgentWork", orgId, agentId, appId, change);
    const refused = refusal();
    if (refused) throw refused;
    const mine = work()[agentId];
    const one = mine?.apps.find(({ app }) => app.id === appId);
    if (!mine || !one) throw new ApiError(404, "workspace_app.no_such_agent", "Not one of this agent's apps");
    Object.assign(one, change);
    return structuredClone(mine);
  },
});
