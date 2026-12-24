import { useQuery } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";

/** The Connectors made here that are open to me and somebody else looks after (ADR 0408 §11). */
export const useAppConnectors = (orgId: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.appConnectors(orgId), queryFn: () => api.workspaceApps.connectors(orgId) });
};

/** What a new agent could be given of the apps made here, for whoever gives it (`enabled`). */
export const useAppOffers = (orgId: string, enabled: boolean) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.appOffers(orgId),
    queryFn: () => api.workspaceApps.offers(orgId),
    enabled,
  });
};
