/** The Workspace apps that may give an agent work (ADR 0409 §12): only the agent's own settings load this. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { ApiError } from "./http";
import { keys } from "./keys";
import type { AgentAppWork, AgentAppWorkChange } from "./types";
import { reachChanged } from "./workspace-app-requests";

export const useAgentAppWork = (orgId: string, agentId: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.agentAppWork(orgId, agentId),
    queryFn: async (): Promise<AgentAppWork> => {
      try {
        return await api.workspaceApps.agentWork(orgId, agentId);
      } catch (error) {
        // Whoever may not see how the agent works is told of no app, and so is a server of before apps gave work.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404))
          return { manages: false, onPlan: false, apps: [] };
        throw error;
      }
    },
    // What was spent and what is in line move on by themselves.
    refetchOnMount: "always",
  });
};

/** For whoever manages the agent. Refused, the card shows what it is now. */
export const useChangeAgentAppWork = (orgId: string, agentId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ app, ...change }: AgentAppWorkChange & { app: string }) =>
      api.workspaceApps.changeAgentWork(orgId, agentId, app, change),
    onSuccess: (work) => qc.setQueryData(keys.agentAppWork(orgId, agentId), work),
    onSettled: () => reachChanged(qc, orgId),
    meta: { silent: true },
  });
};
