import { useManagedApps, useWorkspaceAppVersions } from "@agenteschat/client";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { Icon, PageHeader } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { AppManagePage } from "../manage/AppManagePage";
import { AppVersions } from "./AppVersions";

/**
 * An app's Versions at their own address: for whoever manages the app a tab among the others of its manage page, and a
 * page of its own for whoever may only have it changed (ADR 0401 §5). `app`: its handle or its id.
 */
export function AppVersionsPage({ app }: { app: string }) {
  const { org } = useOrg();
  const managed = useManagedApps(org.id);
  if (managed.isPending) return <LoadingPage />;
  if (managedAppNamed(managed.data ?? [], app)) return <AppManagePage app={app} tab="versions" />;
  return <ToRead app={app} />;
}

function ToRead({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppVersions(org.id, app);
  const about = list.data?.pages[0]?.app;
  const title = t("workspaceApps.versions.title");
  usePageTitle([title, about?.name]);
  return (
    <div className="page page--list">
      {about && (
        <Link
          to="/org/$orgId/apps/$app/$"
          params={{ orgId: org.id, app: about.handle, _splat: "" }}
          className="ac-back"
        >
          <Icon name="chevronLeft" />
          {about.name}
        </Link>
      )}
      <PageHeader title={title} />
      <AppVersions app={app} list={list} />
    </div>
  );
}
