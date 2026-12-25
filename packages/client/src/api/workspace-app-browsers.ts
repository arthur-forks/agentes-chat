/** Where apps' browsers run (ADR 0411): only who picks a computer for one, and a computer's own page, load this. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { ApiError } from "./http";
import { keys } from "./keys";
import type { AppBrowserProfiles, AppOnComputer } from "./types";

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

const orNone = async <T>(read: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) return [];
    throw error;
  }
};

/** The apps whose browsers run on a computer. None for whoever may not know, and from a server of before there were any. */
export const useAppsOnComputer = (orgId: string, machineId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.appsOnComputer(orgId, machineId),
    queryFn: (): Promise<AppOnComputer[]> => orNone(() => api.workspaceApps.onComputer(orgId, machineId)),
    enabled,
    refetchOnMount: "always",
  });
};

/** The browser profiles that apps keep on a computer. None for whoever may not know. */
export const useAppBrowserProfiles = (orgId: string, machineId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.appBrowserProfiles(orgId, machineId),
    queryFn: (): Promise<AppBrowserProfiles[]> => orNone(() => api.workspaceApps.browserProfiles(orgId, machineId)),
    enabled,
    refetchOnMount: "always",
  });
};
export const useDeleteAppProfiles = (orgId: string, machineId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const queryKey = keys.appBrowserProfiles(orgId, machineId);
  return useMutation({
    mutationFn: (which: { app: string; profile?: string }) =>
      api.workspaceApps.deleteBrowserProfiles(orgId, machineId, which),
    meta: { silent: true },
    onSuccess: (_, { app, profile }) =>
      qc.setQueryData<AppBrowserProfiles[]>(queryKey, (all) =>
        all?.flatMap((one) => {
          if (one.app.id !== app) return [one];
          const profiles = profile === undefined ? [] : (one.profiles ?? []).filter(({ id }) => id !== profile);
          return profiles.length > 0 ? [{ ...one, profiles }] : [];
        }),
      ),
    onError: () => void qc.invalidateQueries({ queryKey }),
  });
};
