import {
  useSetGoesLiveAlone,
  type useWorkspaceAppVersions,
  type WorkspaceAppRebuild,
  type WorkspaceAppVersionLine,
  type WorkspaceAppVersions,
} from "@agenteschat/client";
import { worksUntil } from "@agenteschat/client/lib/app-notices";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { relativeTime } from "@agenteschat/client/lib/format";
import { versionBy } from "@agenteschat/client/lib/workspace-app-versions";
import { Button, Card, EmptyState, GroupHeading, List, Notice, SettingRow, SettingRows, Switch } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { AppText } from "../activity/ActivityParts";
import { AskBuilder } from "../conversation/AskBuilder";
import { ExportPackage } from "../dialogs";
import { VersionChip } from "./VersionParts";

/** An app's Versions, the newest first, and whether new ones go live by themselves. `app`: its handle or its id. */
export function AppVersions({ app, list }: { app: string; list: ReturnType<typeof useWorkspaceAppVersions> }) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const head = list.data?.pages[0];
  if (!head)
    return !list.error ? (
      <LoadingList count={4} avatar={false} />
    ) : isGone(list.error) ? (
      <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
        {t("workspaceApps.states.gone.line")}
      </EmptyState>
    ) : (
      <ErrorState error={list.error} onRetry={() => void list.refetch()} />
    );
  const versions = list.data?.pages.flatMap((page) => page.versions) ?? [];
  return (
    <>
      {head.rebuild && <Rebuilt app={head.app} rebuild={head.rebuild} />}
      {head.manages && !head.app.draft && <Alone app={app} alone={head.alone} />}
      {versions.length === 0 ? (
        <EmptyState size="page" title={t("workspaceApps.versions.none")} />
      ) : (
        <section>
          {head.manages && (
            <GroupHeading
              title={t("workspaceApps.package.everyVersion")}
              aside={
                <Button size="sm" icon="download" onClick={() => setExporting(true)}>
                  {t("workspaceApps.package.export")}
                </Button>
              }
            />
          )}
          <List>
            {versions.map((version) => (
              <Listed key={version.number} app={head.app} version={version} />
            ))}
          </List>
        </section>
      )}
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.versions.older")}
        </Button>
      )}
      {exporting && versions[0] && (
        <ExportPackage app={head.app} version={head.live ?? versions[0].number} onClose={() => setExporting(false)} />
      )}
    </>
  );
}

/**
 * The live Version built again by agentes.chat for a newer App kit or protocol number (ADR 0403 §10): the one it made,
 * which a person makes live, or what in the source has to change first and the way to ask for it.
 */
function Rebuilt({ app, rebuild }: { app: WorkspaceAppVersions["app"]; rebuild: WorkspaceAppRebuild }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { made, problems, until } = rebuild;
  const title = t(`workspaceApps.update.${made === null ? "failed" : "ready"}`, { name: app.name });
  return (
    <section className="app-ver__rebuilt">
      <Notice
        role="note"
        tone={made === null ? "warn" : "neutral"}
        icon={made === null ? "alert" : "bolt"}
        title={`${title}.`}
        action={
          made === null ? (
            <AskBuilder
              app={app.id}
              ask={{ rebuild: true }}
              size="sm"
              onAsked={(m) =>
                void navigate({
                  to: "/org/$orgId/app-conversation/$app",
                  params: { orgId: org.id, app: app.handle },
                  search: { m },
                })
              }
            />
          ) : (
            <Button size="sm" asChild>
              <Link
                to="/org/$orgId/app-versions/$app/$version"
                params={{ orgId: org.id, app: app.handle, version: made }}
              >
                {t("workspaceApps.versions.see")}
              </Link>
            </Button>
          )
        }
      >
        {worksUntil(t, i18n.language, until)}
      </Notice>
      {problems.length > 0 && <AppText text={problems.join("\n")} label={title} />}
    </section>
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
