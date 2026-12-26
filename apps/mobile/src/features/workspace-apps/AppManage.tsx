import {
  keys,
  type ManagedWorkspaceApp,
  useManagedApps,
  useWorkspaceAppAccess,
  useWorkspaceAppActivity,
} from "@agenteschat/client";
import { APP_TABS, type AppTab, appTabLabel, managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { reachTitle } from "@agenteschat/client/lib/workspace-app-reach";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { appManageHref, appRequestHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { Away } from "./ActivityParts";
import { AppActivity } from "./AppActivity";
import { AppData } from "./AppData";
import { AppReach } from "./AppReach";
import { Running } from "./AppState";
import { AppTools } from "./AppTools";
import { AppUsage } from "./AppUsage";

/**
 * Where an app is looked after (ADR 0401 §5), the web's manage page: whether it runs, what it asks now, and a row for each
 * of the web's tabs, a screen of its own here. `app`: its handle or its id.
 */
export function AppManageScreen({ app }: { app: string }) {
  const { data: activity } = useWorkspaceAppActivity(useOrgId(), app);
  return (
    <Looked app={app} title={(made) => made?.name ?? ""}>
      {(made) => (
        <>
          <Away away={activity?.away} />
          <Running app={made} />
          <Asks app={made} />
          <Gap />
          <Sides app={made} />
        </>
      )}
    </Looked>
  );
}

function Sides({ app }: { app: ManagedWorkspaceApp }) {
  const { t } = useTranslation();
  const waiting = useWorkspaceAppActivity(useOrgId(), app.handle).data?.needs.count;
  const said: Partial<Record<AppTab, string>> = {
    ...(app.tools > 0 ? { tools: t("workspaceApps.tools.offeredOf", { offered: app.offered, total: app.tools }) } : {}),
    ...(app.version === null ? {} : { versions: t("workspaceApps.reach.version", { version: app.version }) }),
  };
  return (
    <GroupedList>
      {APP_TABS.map((tab) => (
        <GroupedRow
          key={tab}
          label={appTabLabel(t, tab)}
          {...(said[tab] ? { sub: said[tab], subLines: 0 } : {})}
          {...(tab === "activity" && waiting
            ? { value: String(waiting), figure: true, valueTone: "amber" as const }
            : {})}
          chevron
          onPress={() => router.push(appManageHref(app.handle, tab))}
        />
      ))}
    </GroupedList>
  );
}

/** What it asks to reach now, a tap from its request. */
function Asks({ app }: { app: ManagedWorkspaceApp }) {
  const { t } = useTranslation();
  const request = useWorkspaceAppAccess(useOrgId(), app.id).data?.request;
  if (!request || app.standing.state === "archived") return null;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("workspaceApps.reach.see")}
          sub={reachTitle(t, request)}
          subLines={0}
          subTone="amber"
          chevron
          onPress={() => router.push(appRequestHref(request.id))}
        />
      </GroupedList>
    </>
  );
}

/** One side of it (`/app-manage/<app>/<tab>`). Its Versions have a screen of their own (`AppVersions.tsx`). */
export function AppManageTabScreen({
  app,
  tab,
  tests = false,
}: {
  app: string;
  tab: Exclude<AppTab, "versions">;
  /** Its activity opens on what tests did. */
  tests?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Looked app={app} title={() => appTabLabel(t, tab)} named>
      {(made) => {
        const archived = made.standing.state === "archived";
        if (tab === "tools") return <AppTools app={made.id} archived={archived} />;
        if (tab === "activity") return <AppActivity app={made.handle} tests={tests} />;
        if (tab === "usage") return <AppUsage app={made.id} />;
        return tab === "data" ? <AppData app={made.id} /> : <AppReach app={made} archived={archived} />;
      }}
    </Looked>
  );
}

/** The app among those I look after, or that there is no such page for me: the server answers nobody else. */
function Looked({
  app,
  title,
  named,
  children,
}: {
  app: string;
  title: (made?: ManagedWorkspaceApp) => string;
  /** The app's name stands under the title. */
  named?: boolean;
  children: (made: ManagedWorkspaceApp) => ReactNode;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const qc = useQueryClient();
  const { data, isError, refetch } = useManagedApps(orgId);
  const made = data && managedAppNamed(data, app);
  /** What the screen shows of the app is read again too: its Reach, its tools, what it keeps and what it used. */
  const refresh = () => {
    const shown = made
      ? [
          keys.workspaceAppAccess(orgId, made.id),
          keys.workspaceAppTools(orgId, made.id),
          keys.workspaceAppTables(orgId, made.id),
          keys.workspaceAppFiles(orgId, made.id),
          keys.workspaceAppUsage(orgId, made.id),
          keys.workspaceAppActivity(orgId),
          keys.workspaceAppSockets(orgId, made.handle, {}),
          keys.workspaceAppAudit(orgId, made.handle),
        ]
      : [];
    return Promise.all([refetch(), ...shown.map((queryKey) => qc.refetchQueries({ queryKey, type: "active" }))]);
  };
  return (
    <SettingsPage title={title(made)} subtitle={named ? made?.name : undefined} onRefresh={refresh}>
      {made ? (
        children(made)
      ) : data ? (
        <EmptyState
          size="inline"
          title={t("workspaceApps.states.gone.title")}
          subtitle={t("workspaceApps.states.gone.line")}
        />
      ) : isError ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
    </SettingsPage>
  );
}
