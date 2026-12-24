/**
 * Where people are, the Workspace apps that read there (ADR 0409 §6): a channel's, and those a file is shared with. Loaded
 * by the channel's details and the file's access dialog alone.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";

/** The apps that read a channel I am in. */
export const useChannelApps = (orgId: string, channelId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.channelApps(orgId, channelId),
    queryFn: () => api.workspaceApps.inChannel(orgId, channelId),
    enabled,
    retry: false,
  });
};

/** The apps a file is shared with, and those I could share it with. */
export const useFileApps = (orgId: string, artifactId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.fileApps(orgId, artifactId),
    queryFn: () => api.workspaceApps.ofFile(orgId, artifactId),
    enabled,
    retry: false,
  });
};

/** Shares a file with these apps, and with no other. */
export const useShareFileWithApps = (orgId: string, artifactId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (apps: string[]) => api.workspaceApps.shareFile(orgId, artifactId, apps),
    // The dialog that saves says how it went.
    meta: { silent: true },
    onSuccess: (apps) => qc.setQueryData(keys.fileApps(orgId, artifactId), apps),
  });
};
