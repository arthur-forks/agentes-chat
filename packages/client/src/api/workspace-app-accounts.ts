/**
 * The accounts of outside services that Workspace apps use, signing in at one, and the workspace's Sign-in clients
 * (ADR 0408 §6, §7).
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiClient } from "./client";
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

/** The accounts of one kind that an app keeps by keys of its own (ADR 0408 §8), those that need reconnecting first. */
export const useAppAccountKeys = (orgId: string, app: string, account: string, search: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.workspaceAppAccountKeys(orgId, app, account, search),
    queryFn: ({ pageParam }) =>
      api.workspaceApps.accountKeys(orgId, app, account, { search: search || undefined, after: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    // What was found stays until what is looked for now is there.
    placeholderData: keepPreviousData,
    retry: false,
  });
};

const accountKeyQuery = (api: ApiClient, orgId: string, app: string, account: string, key: string) => ({
  queryKey: keys.workspaceAppAccountKey(orgId, app, account, key),
  queryFn: () => api.workspaceApps.accountKey(orgId, app, account, key),
  retry: false,
});
/** One of them, with what fills it in anew. No `key`: it is no collection's. */
export const useAppAccountKey = (orgId: string, app: string, account: string, key: string | undefined) => {
  const api = useApi();
  return useQuery({ ...accountKeyQuery(api, orgId, app, account, key ?? ""), enabled: key !== undefined });
};
/** Reads one as it is now. */
export const useReadAppAccountKey = (orgId: string, app: string, account: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return (key: string) => qc.fetchQuery({ ...accountKeyQuery(api, orgId, app, account, key), staleTime: 0 });
};

/** Has an app told again what became of an account and its code never took, or lets go of it. */
export const useDecideAccountChanges = (orgId: string, app: string, account: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (act: "retry" | "discard") => api.workspaceApps.decideAccountChanges(orgId, app, account, act),
    onSettled: () => reachChanged(qc, orgId),
  });
};

/** Ends an account, or by its `key` one of many of a kind. */
export const useDisconnectAppAccount = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ account, key }: { account: string; key?: string }) =>
      api.workspaceApps.disconnectAccount(orgId, app, account, key),
    onSuccess: (accounts) => qc.setQueryData(keys.workspaceAppAccounts(orgId, app), accounts),
    onSettled: () => reachChanged(qc, orgId),
  });
};
