/** What a Workspace app is lent of a person's own (ADR 0408 §7, ADR 0409 §7, §8): only the screens that show it load this. */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";
import type {
  WorkspaceAppAccount,
  WorkspaceAppAccountLends,
  WorkspaceAppView,
  WorkspaceAppViewLends,
  WorkspaceAppViewReadKind,
} from "./types";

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
    mutationFn: (asked: { accounts: string[]; view: boolean }) => api.workspaceApps.answerLending(orgId, app, asked),
    meta: { silent: true },
  });
};

/** What I let an app read in my name (ADR 0409 §7). */
export const useWorkspaceAppView = (orgId: string, app: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppView(orgId, app),
    queryFn: () => api.workspaceApps.view(orgId, app),
    enabled,
    retry: false,
  });
};

const useMyView = (orgId: string, app: string) => {
  const qc = useQueryClient();
  return {
    onSuccess: (view: WorkspaceAppView) => qc.setQueryData(keys.workspaceAppView(orgId, app), view),
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  };
};

/** Lets an app read in my name, or lets it otherwise. */
export const useLendAppView = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: (lends: WorkspaceAppViewLends) => api.workspaceApps.lendView(orgId, app, lends),
    meta: { silent: true },
    ...useMyView(orgId, app),
  });
};

export const useTakeBackAppView = (orgId: string, app: string) => {
  const api = useApi();
  return useMutation({
    mutationFn: () => api.workspaceApps.takeBackView(orgId, app),
    meta: { silent: true },
    ...useMyView(orgId, app),
  });
};

/** What an app read in my name, for me alone. */
export const useAppViewReads = (
  orgId: string,
  app: string,
  { kind, search }: { kind: WorkspaceAppViewReadKind | null; search: string },
) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.workspaceAppViewReads(orgId, app, kind, search),
    queryFn: ({ pageParam }) =>
      api.workspaceApps.viewReads(orgId, app, {
        kind: kind ?? undefined,
        search: search || undefined,
        after: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    placeholderData: keepPreviousData,
    retry: false,
    refetchOnMount: "always",
  });
};
