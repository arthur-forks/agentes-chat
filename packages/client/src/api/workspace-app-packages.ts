/** Apps that arrive as App packages (ADR 0403 §11): only the dialog that imports one loads this. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";

/** Builds the app of a file to show what it declares. Nothing is kept. */
export const useLookAtPackage = (orgId: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: ({ file, signal }: { file: File; signal: AbortSignal }) =>
      api.workspaceApps.lookAtPackage(orgId, file, signal),
    meta: { silent: true },
  });
};

/** Brings it in: as an app of its own by `handle`, or as the next Version of the app `into`. */
export const useImportPackage = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, to, signal }: { file: File; to: { into?: string; handle?: string }; signal: AbortSignal }) =>
      api.workspaceApps.importPackage(orgId, file, to, signal),
    meta: { silent: true },
    // One that was canceled as it was being kept may be there all the same.
    onSettled: () => {
      for (const queryKey of [keys.managedApps(orgId), keys.workspaceAppList(orgId), keys.workspaceAppReach(orgId)])
        void qc.invalidateQueries({ queryKey });
    },
  });
};
