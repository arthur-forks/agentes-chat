/** A page of a Workspace app's browser that waits for a person (ADR 0411 §10): only the screens that show one load this. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";

/** Its row says how it stands, and nothing tells its page: asked for this often until it is over. */
const ASKED_EVERY_MS = 5_000;

export const useAppHandOff = (orgId: string, id: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppHandOff(orgId, id),
    queryFn: () => api.workspaceApps.handOff(orgId, id),
    refetchInterval: ({ state }) => (state.data?.endedAt ? false : ASKED_EVERY_MS),
    refetchOnMount: "always",
    retry: false,
  });
};

export type HandOffAct = "take" | "leave" | "done" | "given_up";
/** Taking control of it, going away from it, and saying how it went. */
export const useHandOffActs = (orgId: string, id: string) => {
  const api = useApi();
  const qc = useQueryClient();
  const queryKey = keys.workspaceAppHandOff(orgId, id);
  return useMutation({
    mutationFn: (act: HandOffAct) =>
      act === "take"
        ? api.workspaceApps.takeHandOff(orgId, id)
        : act === "leave"
          ? api.workspaceApps.leaveHandOff(orgId, id)
          : api.workspaceApps.endHandOff(orgId, id, act),
    meta: { silent: true },
    onSuccess: async (page) => {
      // An answer asked for before the press would say how it stood then.
      await qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, page);
    },
    onError: () => void qc.invalidateQueries({ queryKey }),
  });
};
