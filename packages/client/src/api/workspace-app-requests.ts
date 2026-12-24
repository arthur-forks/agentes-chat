/**
 * What an app asks to reach, and the answer (ADR 0401 §4). Apart from the rest of an app's management, for the request
 * stands in the chat too, under the reply that asked.
 */
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import type { WorkspaceAppReachApproval } from "./types";

/** What an app asks to reach. It isn't there for whoever neither owns the app nor manages the workspace's apps. */
export const useWorkspaceAppRequest = (orgId: string, id: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppRequest(orgId, id),
    queryFn: () => api.workspaceApps.request(orgId, id),
    retry: false,
  });
};

/** What agents read of an App skill that comes with a request's tools. */
export const useWorkspaceAppRequestSkill = (orgId: string, id: string, name: string) => {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.workspaceAppRequest(orgId, id), "skill", name],
    queryFn: () => api.workspaceApps.requestSkill(orgId, id, name),
  });
};

/** What agents can be given, which apps I have and which Versions wait may have changed with an app's Reach. */
export const reachChanged = (qc: QueryClient, orgId: string) => {
  for (const queryKey of [
    keys.workspaceAppReach(orgId),
    keys.managedApps(orgId),
    keys.workspaceAppList(orgId),
    keys.workspaceAppVersions(orgId),
    keys.agentAccesses(orgId),
  ])
    void qc.invalidateQueries({ queryKey });
};

/** Decides a request, sends it to who decides, or takes it back. Refused, the card shows what it is now. */
export const useAnswerAppRequest = (orgId: string, id: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answer: "send" | "withdraw" | WorkspaceAppReachApproval[]) => {
      if (answer === "send") return api.workspaceApps.sendRequest(orgId, id);
      if (answer === "withdraw") return api.workspaceApps.withdrawRequest(orgId, id);
      return api.workspaceApps.decideRequest(orgId, id, answer);
    },
    onSuccess: (request) => qc.setQueryData(keys.workspaceAppRequest(orgId, id), request),
    onSettled: () => reachChanged(qc, orgId),
  });
};
