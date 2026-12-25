/**
 * What the screens where Workspace apps are looked after ask the server with (ADR 0401 §5): an app's Reach, tools,
 * Versions, Listeners, schedules, webhooks, data, state, and what it does. Only those screens load it, so what every page needs of apps, such as
 * my own list, stays in `queries.ts`.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { closesPage } from "../lib/workspace-app-states";
import { useApi } from "./context";
import { keys } from "./keys";
import type {
  ManagedWorkspaceApp,
  WorkspaceAppAccessChange,
  WorkspaceAppCallsDecision,
  WorkspaceAppData,
  WorkspaceAppExecutionsAsked,
  WorkspaceAppExecutionsDecision,
  WorkspaceAppListenerAct,
  WorkspaceAppPage,
  WorkspaceAppRestore,
  WorkspaceAppScheduleAct,
  WorkspaceAppSocketsOf,
  WorkspaceAppStateAct,
  WorkspaceAppToolDecision,
  WorkspaceAppZip,
} from "./types";
import { reachChanged } from "./workspace-app-requests";

/** The apps I look after, whatever their state. None where the server runs no apps. */
export const useManagedApps = (orgId: string) => {
  const api = useApi();
  return useQuery({ queryKey: keys.managedApps(orgId), queryFn: () => api.workspaceApps.managed(orgId) });
};

/** Pauses, resumes, archives or restores an app. Its row says so at once, and its page when it is open. */
export const useChangeAppState = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ app, act }: { app: { id: string }; act: WorkspaceAppStateAct }) =>
      api.workspaceApps.changeState(orgId, app.id, act),
    onSuccess: (standing, { app }) => {
      qc.setQueryData<ManagedWorkspaceApp[]>(keys.managedApps(orgId), (apps) =>
        apps?.map((one) => (one.id === app.id ? { ...one, standing } : one)),
      );
      // A page that is open stays, with what the person was doing in it. One that goes or comes back is asked for.
      const pages = qc.getQueriesData<WorkspaceAppPage>({ queryKey: keys.workspaceAppPages(orgId) });
      for (const [queryKey, opened] of pages) {
        if (opened?.app?.id !== app.id) continue;
        if (closesPage(standing) || opened.without === "archived") void qc.resetQueries({ queryKey, exact: true });
        else qc.setQueryData<WorkspaceAppPage>(queryKey, { ...opened, standing });
      }
    },
    onSettled: () => {
      for (const queryKey of [keys.managedApps(orgId), keys.workspaceAppList(orgId), keys.agentAccesses(orgId)])
        void qc.invalidateQueries({ queryKey });
    },
  });
};

/** Deletes an app at once and for good. Every list of the workspace's apps is asked for again, and so is what agents have. */
export const useDeleteApp = (orgId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (app: { id: string }) => api.workspaceApps.remove(orgId, app.id),
    onSuccess: (_, app) => {
      qc.setQueryData<ManagedWorkspaceApp[]>(keys.managedApps(orgId), (apps) =>
        apps?.filter(({ id }) => id !== app.id),
      );
    },
    onSettled: () => {
      for (const queryKey of [keys.managedApps(orgId), keys.workspaceAppList(orgId), keys.agentAccesses(orgId)])
        void qc.invalidateQueries({ queryKey });
    },
  });
};

export const useWorkspaceAppTools = (orgId: string, app: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppTools(orgId, app),
    queryFn: () => api.workspaceApps.tools(orgId, app),
  });
};

/** What an app keeps: its tables, counted when it is asked for, so again only on a visit. */
export const useWorkspaceAppTables = (orgId: string, app: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppTables(orgId, app),
    queryFn: () => api.workspaceApps.tables(orgId, app),
    retry: false,
  });
};

/** Its own entries of the audit log, newest first. */
export function useWorkspaceAppAudit(orgId: string, app: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.workspaceAppAudit(orgId, app),
    queryFn: ({ pageParam }) =>
      api.workspaceApps.audit(orgId, app, { limit: 20, ...(pageParam ? { before: pageParam } : {}) }),
    initialPageParam: "",
    getNextPageParam: (page) => page.next ?? undefined,
    staleTime: 15_000,
  });
}

/** What an app used, read again while somebody looks. */
export const useWorkspaceAppUsage = (orgId: string, app: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppUsage(orgId, app),
    queryFn: () => api.workspaceApps.usage(orgId, app),
    refetchInterval: 30_000,
    retry: false,
  });
};

/** What all of a workspace's apps used, for whoever manages them. */
export const useWorkspaceAppsUsage = (orgId: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppsUsage(orgId),
    queryFn: () => api.workspaceApps.usageOfAll(orgId),
    refetchInterval: 30_000,
    enabled,
    retry: false,
  });
};

/** Offers one of an app's tools to agents or stops, or says whether it asks. */
export const useDecideAppTool = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tool, ...decision }: WorkspaceAppToolDecision & { tool: string }) =>
      api.workspaceApps.decideTool(orgId, app, tool, decision),
    onSuccess: (tools) => {
      void qc.invalidateQueries({ queryKey: keys.managedApps(orgId) });
      qc.setQueryData(keys.workspaceAppTools(orgId, app), tools);
      // What an agent can be given, and what one that had it lost.
      void qc.invalidateQueries({ queryKey: keys.agentAccesses(orgId) });
    },
    // It isn't what it was when it was looked at: the row shows what it is now.
    onError: () => void qc.invalidateQueries({ queryKey: keys.workspaceAppTools(orgId, app) }),
  });
};

/** Who may use an app and what it asks, for its owner and whoever manages the workspace's apps. */
export const useWorkspaceAppAccess = (orgId: string, app: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppAccess(orgId, app),
    queryFn: () => api.workspaceApps.access(orgId, app),
    enabled,
    retry: false,
  });
};

/** One of an app's schedules, for its owner and whoever manages the workspace's apps. */
export const useWorkspaceAppSchedule = (orgId: string, app: string, schedule: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppSchedule(orgId, app, schedule),
    queryFn: () => api.workspaceApps.schedule(orgId, app, schedule),
    refetchInterval: 15_000,
    retry: false,
  });
};

/** The record of a schedule's firings, the newest first. What fires meanwhile shows, unless I read further back. */
export const useWorkspaceAppFirings = (orgId: string, app: string, schedule: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppSchedule(orgId, app, schedule), "firings"],
    queryFn: ({ pageParam }) => api.workspaceApps.firings(orgId, app, schedule, pageParam),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 15_000),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** Switches a schedule off or on, or lets one go on that its failing firings paused. */
export const useChangeSchedule = (orgId: string, app: string, schedule: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (act: WorkspaceAppScheduleAct) => api.workspaceApps.changeSchedule(orgId, app, schedule, act),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  });
};

/** Has an app's code told again of what it kept failing on: messages, and places it lost. */
export const useResumeAppMessages = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.workspaceApps.resumeMessages(orgId, app),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  });
};
/** One of an app's Listeners, for its owner and whoever manages the workspace's apps. */
export const useWorkspaceAppListener = (orgId: string, app: string, listener: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppListener(orgId, app, listener),
    queryFn: () => api.workspaceApps.listener(orgId, app, listener),
    refetchInterval: 5_000,
    retry: false,
  });
};

/** How a Listener ended, the newest first. What ends meanwhile shows, unless I read further back. */
export const useWorkspaceAppListenerEndings = (orgId: string, app: string, listener: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppListener(orgId, app, listener), "endings"],
    queryFn: ({ pageParam }) => api.workspaceApps.listenerEndings(orgId, app, listener, pageParam),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 15_000),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** What a Listener logged: each page what is older than the one before it. */
export const useWorkspaceAppListenerLog = (orgId: string, app: string, listener: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppListener(orgId, app, listener), "log"],
    queryFn: ({ pageParam }) => api.workspaceApps.listenerLog(orgId, app, listener, pageParam),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 5_000),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** Stops a Listener, starts it, or has it start anew. */
export const useChangeListener = (orgId: string, app: string, listener: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (act: WorkspaceAppListenerAct) => api.workspaceApps.changeListener(orgId, app, listener, act),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  });
};

/** An app's connections to outside services: those of one Listener or Step, or all. */
export const useWorkspaceAppSockets = (orgId: string, app: string, of: WorkspaceAppSocketsOf = {}) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.workspaceAppSockets(orgId, app, of),
    queryFn: ({ pageParam }) => api.workspaceApps.sockets(orgId, app, { ...of, before: pageParam }),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 10_000),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** One of an app's webhooks, for its owner and whoever manages the workspace's apps. */
export const useWorkspaceAppWebhook = (orgId: string, app: string, webhook: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppWebhook(orgId, app, webhook),
    queryFn: () => api.workspaceApps.webhook(orgId, app, webhook),
    refetchInterval: 15_000,
    retry: false,
  });
};

/** The record of a webhook's calls, the newest first. What comes meanwhile shows, unless I read further back. */
export const useWorkspaceAppWebhookCalls = (orgId: string, app: string, webhook: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppWebhook(orgId, app, webhook), "calls"],
    queryFn: ({ pageParam }) => api.workspaceApps.webhookCalls(orgId, app, webhook, pageParam),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? false : 15_000),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/**
 * A webhook's address, or a secret made for it: read or made on a press, in no cache, and forgotten once nobody looks.
 * `renew`: another address in place of this one.
 */
export const useWebhookSecrets = (orgId: string, app: string, webhook: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (what: "address" | "renew" | "secret") => {
      if (what === "address") return (await api.workspaceApps.webhookAddress(orgId, app, webhook)).address;
      if (what === "renew") return (await api.workspaceApps.newWebhookAddress(orgId, app, webhook)).address;
      return (await api.workspaceApps.makeWebhookSecret(orgId, app, webhook)).secret;
    },
    gcTime: 0,
    onSuccess: (_, what) => {
      if (what === "secret") void qc.invalidateQueries({ queryKey: keys.workspaceAppWebhook(orgId, app, webhook) });
    },
  });
};

/** Has a webhook go on, or decides on its Halted calls. How many that was, of a decision. */
export const useDecideWebhook = (orgId: string, app: string, webhook: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (what: "resume" | WorkspaceAppCallsDecision) => {
      if (what !== "resume") return (await api.workspaceApps.decideCalls(orgId, app, webhook, what)).count;
      await api.workspaceApps.resumeWebhook(orgId, app, webhook);
      return 0;
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: keys.workspaceAppReach(orgId) }),
  });
};

/** Changes who may use an app: what narrows at once, what widens in the app's request. */
export const useChangeAppAccess = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: WorkspaceAppAccessChange) => api.workspaceApps.changeAccess(orgId, app, change),
    onSettled: () => reachChanged(qc, orgId),
  });
};

/** An app's Versions, some at a time. They aren't there for whoever only uses the app. */
export const useWorkspaceAppVersions = (orgId: string, app: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppVersions(orgId, app), "list"],
    queryFn: ({ pageParam }) => api.workspaceApps.versions(orgId, app, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** One Version of an app, read against the live one or `against`. */
export const useWorkspaceAppVersion = (
  orgId: string,
  app: string,
  version: number,
  { against }: { against?: number } = {},
) => {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.workspaceAppVersions(orgId, app), version, against ?? "live"],
    queryFn: () => api.workspaceApps.version(orgId, app, version, against),
    retry: false,
  });
};

export const useWorkspaceAppVersionFile = (
  orgId: string,
  app: string,
  version: number,
  file: { path: string; against?: number },
) => {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.workspaceAppVersions(orgId, app), version, file.against ?? "live", "file", file.path],
    queryFn: () => api.workspaceApps.versionFile(orgId, app, version, file),
    retry: false,
  });
};

/** Makes a Version live over the one I saw live. However it ends, everything about the app is read again. */
export const useMakeVersionLive = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (to: { version: number; live: number | null; moving?: Record<string, boolean> }) =>
      api.workspaceApps.makeLive(orgId, app, to.version, to.live, to.moving),
    // Whoever clicked is told where they clicked, or once they closed it (`useGoLive`).
    meta: { silent: true },
    // Not waited for: who asked is told at once.
    onSettled: () => reachChanged(qc, orgId),
  });
};

/** Whether an app's new Versions go live by themselves. */
export const useSetGoesLiveAlone = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (alone: boolean) => api.workspaceApps.setAlone(orgId, app, alone),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspaceAppVersions(orgId) }),
  });
};

/** The apps whose data I may take out, read again while a file of one is being prepared. */
export const useWorkspaceAppsData = (orgId: string) => {
  const api = useApi();
  return useQuery({
    queryKey: keys.workspaceAppData(orgId),
    queryFn: () => api.imports.apps(orgId),
    refetchInterval: (q) =>
      q.state.data?.some(({ tables, files }) => [tables, files].some((kept) => kept?.download?.state === "making"))
        ? 3000
        : false,
  });
};

/** Asks for a zip of one app's data. */
export const usePrepareAppData = (orgId: string, appId: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (zip: WorkspaceAppZip) => api.imports.prepareApp(orgId, appId, zip),
    onSuccess: (download, { what }) =>
      qc.setQueryData<WorkspaceAppData[]>(keys.workspaceAppData(orgId), (apps) =>
        apps?.map((app) => (app.id === appId && app[what] ? { ...app, [what]: { ...app[what], download } } : app)),
      ),
  });
};

/** The folders of an app's files right inside of `inside`, null the first level. */
export const useWorkspaceAppFolders = (orgId: string, app: string, inside: string | null) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppFiles(orgId, app), "folders", inside],
    queryFn: ({ pageParam }) => api.workspaceApps.folders(orgId, app, { in: inside ?? undefined, after: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** The files an app deleted in the last days, the last one first. `find`: any part of a path. */
export const useDeletedAppFiles = (orgId: string, app: string, find: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppFiles(orgId, app), "deleted", find],
    queryFn: ({ pageParam }) =>
      api.workspaceApps.deletedFiles(orgId, app, { find: find || undefined, after: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    // What was found stays until what is looked for now is there.
    placeholderData: keepPreviousData,
    retry: false,
  });
};

/** Restores one deleted file, or all that a search finds, however many requests that takes. */
export const useRestoreAppFiles = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (which: WorkspaceAppRestore) => {
      const all = await api.workspaceApps.restoreFiles(orgId, app, which);
      for (let { left } = all; left > 0; ) {
        const more = await api.workspaceApps.restoreFiles(orgId, app, which);
        all.restored += more.restored;
        all.numbered += more.numbered;
        // Never again and again for what doesn't get less.
        left = Math.min(more.left, left - 1);
      }
      return all;
    },
    onSettled: () =>
      Promise.all(
        [keys.workspaceAppFiles(orgId, app), keys.workspaceAppTables(orgId, app), keys.workspaceAppData(orgId)].map(
          (queryKey) => qc.invalidateQueries({ queryKey }),
        ),
      ),
  });
};

/** How often what an app does is read again: while something of it goes on, and else. */
const FLOWS_MS = 3000;
const RESTS_MS = 15_000;
const FURTHER_MS = 60_000;

/** An app's Activity tab: what waits for a person, its executions and its webhooks. */
export const useWorkspaceAppActivity = (orgId: string, app: string, enabled = true) => {
  const api = useApi();
  return useQuery({
    queryKey: [...keys.workspaceAppActivity(orgId), "app", app],
    queryFn: () => api.workspaceApps.activity(orgId, app),
    refetchInterval: RESTS_MS,
    enabled,
    retry: false,
  });
};

/** Executions, the newest first: one app's, or every app's. Further back all of them are read again, so less often. */
export const useWorkspaceAppExecutions = (orgId: string, asked: WorkspaceAppExecutionsAsked) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...keys.workspaceAppActivity(orgId), "list", asked],
    queryFn: ({ pageParam }) => api.workspaceApps.executions(orgId, asked, pageParam),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? FURTHER_MS : RESTS_MS),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    // What was found stays until what is looked for now is there.
    placeholderData: keepPreviousData,
    retry: false,
  });
};

const testRunsKey = (orgId: string) => [...keys.workspaceAppActivity(orgId), "tests"] as const;

/** The Test runs of an app, the newest first (ADR 0412 §10). `version`: of that one's test, for whoever may only change the app. */
export const useWorkspaceAppTestRuns = (orgId: string, app: string, version?: number) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...testRunsKey(orgId), app, "list", version ?? null],
    queryFn: ({ pageParam }) => api.workspaceApps.testRuns(orgId, app, { version, before: pageParam }),
    refetchInterval: ({ state }) => ((state.data?.pages.length ?? 0) > 1 ? FURTHER_MS : RESTS_MS),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

/** One of them. A page may still be open, so what it does shows as it does it. */
export const useWorkspaceAppTestRun = (orgId: string, app: string, run: string) => {
  const api = useApi();
  return useQuery({
    queryKey: [...testRunsKey(orgId), app, "run", run],
    queryFn: () => api.workspaceApps.testRun(orgId, app, run),
    refetchInterval: ({ state }) => (state.data?.does === "page" ? FLOWS_MS : RESTS_MS),
    retry: false,
  });
};

const executionKey = (orgId: string, app: string, id: string) =>
  [...keys.workspaceAppActivity(orgId), "execution", app, id] as const;

/** One execution. Read often while it goes on, so what it comes to shows as it does. */
export const useWorkspaceAppExecution = (orgId: string, app: string, id: string) => {
  const api = useApi();
  return useQuery({
    queryKey: executionKey(orgId, app, id),
    queryFn: () => api.workspaceApps.execution(orgId, app, id),
    refetchInterval: ({ state }) => (state.data?.state === "running" ? FLOWS_MS : RESTS_MS),
    retry: false,
  });
};

/** Its Steps, in the order it came to them. `live`: it goes on. More than a page of them are read again less often. */
export const useWorkspaceAppSteps = (
  orgId: string,
  app: string,
  id: string,
  { notDone, live }: { notDone: boolean; live: boolean },
) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: [...executionKey(orgId, app, id), "steps", notDone],
    queryFn: ({ pageParam }) => api.workspaceApps.executionSteps(orgId, app, id, { notDone, after: pageParam }),
    refetchInterval: ({ state }) => (live && (state.data?.pages.length ?? 0) <= 1 ? FLOWS_MS : RESTS_MS),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    retry: false,
  });
};

export const useWorkspaceAppStep = (orgId: string, app: string, id: string, step: string) => {
  const api = useApi();
  return useQuery({
    queryKey: [...executionKey(orgId, app, id), "step", step],
    queryFn: () => api.workspaceApps.executionStep(orgId, app, id, step),
    refetchInterval: ({ state }) => (state.data?.endedAt === null ? FLOWS_MS : RESTS_MS),
    retry: false,
  });
};

/** Tries Halted executions again, or cancels some. How many that was. */
export const useDecideExecutions = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (decision: WorkspaceAppExecutionsDecision) =>
      (await api.workspaceApps.decideExecutions(orgId, app, decision)).count,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspaceAppActivity(orgId) }),
  });
};

/** Lets me, who manage the workspace's apps, use this one and read all it does. */
export const useJoinAppAudience = (orgId: string, app: string) => {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.workspaceApps.joinAudience(orgId, app),
    onSettled: () => reachChanged(qc, orgId),
  });
};
