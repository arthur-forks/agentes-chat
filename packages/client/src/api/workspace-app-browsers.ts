/** Where apps' browsers run (ADR 0411): only who picks a computer for one, and a computer's own page, load this. */
import { useQuery } from "@tanstack/react-query";
import { useApi } from "./context";
import { ApiError } from "./http";
import { keys } from "./keys";
import type { AppOnComputer } from "./types";

/** The computers an app's browser may run on, for whoever manages the workspace's apps. */
export const useAppComputers = (orgId: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppComputers(orgId),
    queryFn: () => api.workspaceApps.computers(orgId),
    // Its owner may have let apps there a moment ago.
    refetchOnMount: "always",
  });
};

/** The apps whose browsers run on a computer. None for whoever may not know, and from a server of before there were any. */
export const useAppsOnComputer = (orgId: string, machineId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.appsOnComputer(orgId, machineId),
    queryFn: async (): Promise<AppOnComputer[]> => {
      try {
        return await api.workspaceApps.onComputer(orgId, machineId);
      } catch (error) {
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return [];
        throw error;
      }
    },
    enabled,
    refetchOnMount: "always",
  });
};
