import {
  type ManagedWorkspaceApp,
  useManagedApps,
  useWorkspaceAppActivity,
  useWorkspaceAppVersions,
} from "@agenteschat/client";
import { awayText } from "@agenteschat/client/lib/workspace-app-activity";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { APP_TABS, type AppTab, appTabLabel, managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { appActs, appStandingLine, canDeleteApp, managedAppLine } from "@agenteschat/client/lib/workspace-app-states";
import { AppMark, Button, EmptyState, Icon, Notice, PageHeader, TabPanel, Tabs } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { AppChips } from "../AppChips";
import { AppActs, DeleteApp } from "../AppState";
import { AppTools } from "../AppTools";
import { ActivityTab } from "../activity/ActivityTab";
import { AppVersions } from "../versions/AppVersions";
import { DataTab } from "./DataTab";
import { ReachTab } from "./ReachTab";
import { UsageTab } from "./UsageTab";
import "../app-tools.css";

/**
 * Where an app is looked after (ADR 0401 §5), by its owner and whoever manages the workspace's apps: whether it runs over
 * a tab for each side of it. The server answers nobody else, to whom there is no such page. `app`: its handle or its id. `tests`: its
 * Activity tab is of its Versions' tests.
 */
export function AppManagePage({ app, tab, tests = false }: { app: string; tab: AppTab; tests?: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useManagedApps(org.id);
  const managed = data && managedAppNamed(data, app);
  usePageTitle([appTabLabel(t, tab), managed?.name]);
  return (
    <div className="page page--list">
      <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "connectors" }} className="ac-back">
        <Icon name="chevronLeft" />
        {t("settings.section.connectors")}
      </Link>
      {managed ? (
        <Managed app={managed} tab={tab} tests={tests} />
      ) : data ? (
        <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
          {t("workspaceApps.states.gone.line")}
        </EmptyState>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingList count={6} />
      )}
    </div>
  );
}

function Managed({ app, tab, tests }: { app: ManagedWorkspaceApp; tab: AppTab; tests: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { standing, draft, hasPage, level } = app;
  const archived = standing.state === "archived";
  const { data: activity } = useWorkspaceAppActivity(org.id, app.handle);
  const waiting = activity?.needs.count || undefined;
  const away = activity?.away && awayText(t, activity.away);
  const stands = appStandingLine(t, app, { workspace: org.name, locale: i18n.language });
  const go = (next: AppTab) =>
    void navigate({
      to: "/org/$orgId/app-manage/$app",
      params: { orgId: org.id, app: app.handle },
      search: next === "reach" ? {} : { tab: next },
      replace: true,
      resetScroll: false,
    });
  const leave = () =>
    void navigate({
      to: "/org/$orgId/settings/$section",
      params: { orgId: org.id, section: "connectors" },
      replace: true,
    });
  return (
    <>
      <PageHeader
        lead={<AppMark color={workspaceAppColor(app.id)} name={app.name} />}
        title={app.name}
        count={
          (draft || standing.state === "paused") && (
            <AppChips app={{ draft, state: standing.state === "paused" ? "paused" : "live" }} />
          )
        }
        meta={managedAppLine(t, app)}
        actions={
          <div className="app-manage__acts">
            <div>
              <AppActs app={app} acts={appActs(standing)} size="md" />
              {hasPage && level && !archived && (
                <Button asChild>
                  <Link to="/org/$orgId/apps/$app/$" params={{ orgId: org.id, app: app.handle, _splat: "" }}>
                    {t("workspaceApps.openApp")}
                  </Link>
                </Button>
              )}
            </div>
            {canDeleteApp(standing) && <DeleteApp app={app} onDeleted={leave} />}
          </div>
        }
      />
      {stands && <Notice icon={archived ? "archiveBox" : "pause"}>{stands}</Notice>}
      {away && (
        <Notice icon="computer" title={away.title}>
          {away.line}
        </Notice>
      )}
      <Tabs
        label={app.name}
        value={tab}
        onValueChange={go}
        items={APP_TABS.map((value) => ({
          value,
          label: appTabLabel(t, value),
          count: value === "activity" ? waiting : undefined,
        }))}
      >
        <TabPanel value={tab}>
          {tab === "reach" && <ReachTab app={app} onTab={go} />}
          {tab === "tools" && (
            <div className="app-tools">
              <AppTools orgId={org.id} app={app.id} archived={archived} />
            </div>
          )}
          {tab === "versions" && <VersionsTab app={app.handle} />}
          {tab === "activity" && <ActivityTab app={app.handle} tests={tests} />}
          {tab === "data" && <DataTab app={app.id} />}
          {tab === "usage" && <UsageTab app={app.id} />}
        </TabPanel>
      </Tabs>
    </>
  );
}

function VersionsTab({ app }: { app: string }) {
  const { org } = useOrg();
  return <AppVersions app={app} list={useWorkspaceAppVersions(org.id, app)} />;
}
