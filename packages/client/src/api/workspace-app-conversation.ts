/** What the screens beside an app ask of its own conversation (ADR 0412 §12, §13). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import { newClientId } from "./queries";
import type { WorkspaceAppConversation, WorkspaceAppFixAsk } from "./types";

/**
 * An app's conversation, for whoever `reads` it. With `open` it is made on first use, so that there is somewhere to write.
 * `app`: the app's id.
 */
export function useAppConversation(orgId: string, app: string, { reads, open }: { reads: boolean; open: boolean }) {
  const api = useApi();
  const queryKey = keys.appConversation(orgId, app);
  const said = useQuery({
    queryKey,
    queryFn: () => api.workspaceApps.conversation(orgId, app),
    enabled: reads && Boolean(app),
    staleTime: 30_000,
  });
  const made = useQuery({
    queryKey: [...queryKey, "opened"],
    queryFn: () => api.workspaceApps.openConversation(orgId, app),
    enabled: reads && open && said.data?.conversation === null,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const talk: WorkspaceAppConversation | null =
    (said.data && { ...said.data, conversation: said.data.conversation ?? made.data?.conversation ?? null }) || null;
  return {
    talk: reads ? talk : null,
    error: said.error ?? made.error,
    retry: said.error ? said.refetch : made.refetch,
  };
}

/** "Ask the builder to fix it": its message is in the conversation by then. */
export function useAskBuilderToFix(orgId: string, app: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ask: WorkspaceAppFixAsk) =>
      api.workspaceApps.askToFix(orgId, app, { ...ask, clientId: newClientId() }),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.appConversation(orgId, app) }),
  });
}
