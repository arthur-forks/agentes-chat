/** What a Workspace app is lent of a person's own (ADR 0408 §7, ADR 0409 §8): only the screens that show it load this. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import type { WorkspaceAppAccount, WorkspaceAppAccountLends } from "./types";

/** What each app that is open to me holds of mine. */
export const useWorkspaceAppsLent = (orgId: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppsLent(orgId),
    queryFn: () => api.workspaceApps.lent(orgId),
    // It is read to see what is held now, also what another device lent.
    refetchOnMount: "always",
  });
};

/** What a change of an account of mine answers: every account of the app, as I read them now. */
const useMine = (orgId: string, app: string) => {
  const qc = useQueryClient();
  return {
    onSuccess: (accounts: WorkspaceAppAccount[]) => qc.setQueryData(keys.workspaceAppAccounts(orgId, app), accounts),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  };
};

/** Lets an app hold a sign-in of mine that its own code makes (ADR 0408 §8): what is left is to sign in on its page. */
export const useHoldAppAccount = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: async ({ account, ...lends }: WorkspaceAppAccountLends & { account: string }) =>
      (await api.workspaceApps.connectAccount(orgId, app, account, { over: null, lends })).accounts,
    meta: { silent: true },
    ...useMine(orgId, app),
  });
};

/** Lends an account of mine otherwise: at another level, or to the addresses it goes to by now. */
export const useLendAppAccount = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: ({ account, ...lends }: WorkspaceAppAccountLends & { account: string; over: string }) =>
      api.workspaceApps.lendAccount(orgId, app, account, lends),
    meta: { silent: true },
    ...useMine(orgId, app),
  });
};

export const useTakeBackAppAccount = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: (account: string) => api.workspaceApps.takeBackAccount(orgId, app, account),
    meta: { silent: true },
    ...useMine(orgId, app),
  });
};

/** Says I answered what an app asks before its page. Unsaid, the card only comes once more. */
export const useAnswerAppLending = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: (accounts: string[]) => api.workspaceApps.answerLending(orgId, app, accounts),
    meta: { silent: true },
  });
};
