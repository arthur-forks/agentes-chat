/**
 * The accounts of outside services that Workspace apps use, signing in at one, and the workspace's Sign-in clients
 * (ADR 0408 §6, §7).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import type { WorkspaceAppAccountConnect, WorkspaceAppAccountLends, WorkspaceAppSignInClientGiven } from "./types";
import { reachChanged } from "./workspace-app-requests";

/** The accounts of outside services an app uses, for whoever it is open to and whoever looks after it. */
export const useWorkspaceAppAccounts = (orgId: string, app: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppAccounts(orgId, app),
    queryFn: () => api.workspaceApps.accounts(orgId, app),
    enabled,
    retry: false,
  });
};

/** The Vault items I may have an account use. */
export const useWorkspaceAppAccountItems = (orgId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppAccountItems(orgId),
    queryFn: () => api.workspaceApps.accountItems(orgId),
    enabled,
  });
};

/** Connects an account. What the person typed is in no cache, and forgotten once nobody looks. */
export const useConnectAppAccount = (orgId: string, app: string, account: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (given: WorkspaceAppAccountConnect) => api.workspaceApps.connectAccount(orgId, app, account, given),
    // The dialog says it, beside what was typed.
    meta: { silent: true },
    gcTime: 0,
    onSuccess: ({ accounts }) => qc.setQueryData(keys.workspaceAppAccounts(orgId, app), accounts),
    onSettled: () => reachChanged(qc, orgId),
  });
};

/** Sends the person to an account's service. A refusal is said where they pressed. */
export const useStartAppSignIn = (orgId: string, app: string, account: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: (input: { over: string | null; returnTo?: string; lends?: WorkspaceAppAccountLends }) =>
      api.workspaceApps.startSignIn(orgId, app, account, input),
    meta: { silent: true },
  });
};

/** How a sign-in of mine at an account's service ended. */
export const useAppSignInOutcome = (orgId: string, id: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppSignIn(orgId, id),
    queryFn: () => api.workspaceApps.signInOutcome(orgId, id),
    enabled,
    retry: false,
    // It ended once: nothing of it changes under the dialog that says so.
    staleTime: Number.POSITIVE_INFINITY,
    meta: { quiet: true },
  });
};

/** A sign-in that came back to the phone's or the desktop app: what is still to be finished, or the id of one that is over. */
export type AppSignInBack = { finish: { state: string; code: string } } | { id: string };
/** Finishes, in that app, a sign-in that came back to it, or reads how it ended. */
export const useCompleteAppSignIn = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (back: AppSignInBack) =>
      "id" in back
        ? api.workspaceApps.signInOutcome(orgId, back.id)
        : api.workspaceApps.completeSignIn(orgId, back.finish),
    meta: { silent: true },
    gcTime: 0,
    onSuccess: (outcome) => qc.setQueryData(keys.workspaceAppSignIn(orgId, outcome.id), outcome),
    onSettled: () => reachChanged(qc, orgId),
  });
};

/** The workspace's Sign-in clients, for whoever manages its apps (ADR 0408 §6). */
export const useSignInClients = (orgId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppSignInClients(orgId),
    queryFn: () => api.workspaceApps.signInClients(orgId),
    enabled,
  });
};

/** Saves one or changes it. Its secret is in no cache. */
export const useSaveSignInClient = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...given }: WorkspaceAppSignInClientGiven & { id: string }) =>
      api.workspaceApps.saveSignInClient(orgId, id, given),
    meta: { silent: true },
    gcTime: 0,
    onSuccess: (clients) => qc.setQueryData(keys.workspaceAppSignInClients(orgId), clients),
    onSettled: () => reachChanged(qc, orgId),
  });
};

export const useRemoveSignInClient = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, accounts }: { id: string; accounts: number }) =>
      api.workspaceApps.removeSignInClient(orgId, id, accounts),
    onSuccess: (clients) => qc.setQueryData(keys.workspaceAppSignInClients(orgId), clients),
    onSettled: () => reachChanged(qc, orgId),
  });
};

export const useDisconnectAppAccount = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (account: string) => api.workspaceApps.disconnectAccount(orgId, app, account),
    onSuccess: (accounts) => qc.setQueryData(keys.workspaceAppAccounts(orgId, app), accounts),
    onSettled: () => reachChanged(qc, orgId),
  });
};
