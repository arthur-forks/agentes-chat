import {
  useSetGoesLiveAlone,
  useWorkspaceAppVersions,
  type WorkspaceAppVersionLine,
  type WorkspaceAppVersions,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { relativeTime } from "@agenteschat/client/lib/format";
import { versionBy } from "@agenteschat/client/lib/workspace-app-versions";
import { Button, Card, EmptyState, Icon, List, PageHeader, SettingRow, SettingRows, Switch } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { useToast } from "@/lib/toast";
import { VersionChip } from "./VersionParts";

/** An app's Versions, the newest first, and whether new ones go live by themselves. `app`: its handle or its id. */
export function AppVersionsPage({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppVersions(org.id, app);
  const head = list.data?.pages[0];
  const versions = list.data?.pages.flatMap((page) => page.versions) ?? [];
  const title = t("workspaceApps.versions.title");
  usePageTitle([title, head?.app.name]);
  if (!head)
    return (
      <div className="page page--list">
        <PageHeader title={title} />
        {!list.error ? (
          <LoadingList count={4} avatar={false} />
        ) : isGone(list.error) ? (
          <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
            {t("workspaceApps.states.gone.line")}
          </EmptyState>
        ) : (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        )}
      </div>
    );
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/apps/$app/$"
        params={{ orgId: org.id, app: head.app.handle, _splat: "" }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {head.app.name}
      </Link>
      <PageHeader title={title} />
      {head.manages && !head.app.draft && <Alone app={app} alone={head.alone} />}
      {versions.length === 0 ? (
        <EmptyState size="page" title={t("workspaceApps.versions.none")} />
      ) : (
        <List>
          {versions.map((version) => (
            <Listed key={version.number} app={head.app} version={version} />
          ))}
        </List>
      )}
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.versions.older")}
        </Button>
      )}
    </div>
  );
}

function Listed({ app, version }: { app: WorkspaceAppVersions["app"]; version: WorkspaceAppVersionLine }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { number, message, state, createdAt } = version;
  return (
    <div className="ac-list__row app-listed app-ver__row">
      <span className="app-ver__name">
        <Link
          to="/org/$orgId/app-versions/$app/$version"
          params={{ orgId: org.id, app: app.handle, version: number }}
          className="app-listed__name"
        >
          {t("workspaceApps.versions.one", { version: number })}
        </Link>
        <VersionChip state={state} />
      </span>
      <span className="app-ver__message">{message}</span>
      <span className="app-ver__quiet">
        {[versionBy(t, version), relativeTime(t, i18n.language, createdAt)].filter(Boolean).join(" · ")}
      </span>
    </div>
  );
}

function Alone({ app, alone }: { app: string; alone: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const set = useSetGoesLiveAlone(org.id, app);
  return (
    <Card>
      <SettingRows>
        <SettingRow title={t("workspaceApps.versions.alone")} sub={t("workspaceApps.versions.aloneHint")}>
          <Switch
            checked={set.isPending ? set.variables : alone}
            disabled={set.isPending}
            onCheckedChange={(on) => set.mutate(on, { onError: (error) => toast.show(errorText(t, error), "error") })}
          />
        </SettingRow>
      </SettingRows>
    </Card>
  );
}
