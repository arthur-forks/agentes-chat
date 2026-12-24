import { useQuery } from "@tanstack/react-query";
import type { MadeHere } from "../lib/workspace-app-states";
import { useApi } from "./context";
import { keys } from "./keys";
import { useManagedApps } from "./workspace-app-manage";

/** The Connectors made here that are open to me and somebody else looks after (ADR 0408 §11). */
export const useAppConnectors = (orgId: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.appConnectors(orgId), queryFn: () => api.workspaceApps.connectors(orgId) });
};

/** "Made in this workspace": the apps I look after, then the Connectors I may only use (`madeHereList` orders them). */
export const useMadeHere = (orgId: string): MadeHere[] => [
  ...(useManagedApps(orgId).data ?? []),
  ...(useAppConnectors(orgId).data ?? []),
];

/** What a new agent could be given of the apps made here, for whoever gives it (`enabled`). */
export const useAppOffers = (orgId: string, enabled: boolean) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.appOffers(orgId),
    queryFn: () => api.workspaceApps.offers(orgId),
    enabled,
  });
};
