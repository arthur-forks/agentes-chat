import {
  useChangeListener,
  useWorkspaceAppListener,
  useWorkspaceAppListenerEndings,
  useWorkspaceAppListenerLog,
  type WorkspaceAppListener,
  type WorkspaceAppListenerAct,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  endingRow,
  listenerActs,
  listenerActText,
  listenerChanged,
  listenerFacts,
  listenerLog,
  listenerOf,
  listenerStands,
  listenerTitle,
} from "@agenteschat/client/lib/workspace-app-listeners";
import { Button, EmptyState, Icon, type IconName, Notice, PageHeader, Section } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { useToast } from "@/lib/toast";
import { AppText, named, Outsider } from "../activity/ActivityParts";
import { Connections } from "../Connections";
import { AppRecord } from "../Record";
import { ListenerChip } from "./ListenerChip";
import "../app-tools.css";

/**
 * Code of an app's own that keeps running (ADR 0407 §10), for the app's owner and whoever manages the workspace's apps:
 * how it stands, what a person may do with it, how it ended each time and what it logged. `app`: its handle or its id.
 */
export function AppListenerPage({ app, id }: { app: string; id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: one, error, refetch } = useWorkspaceAppListener(org.id, app, id);
  usePageTitle([one ? listenerTitle(one) : t("workspaceApps.versions.kind.listener"), one?.app.name]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: one?.app.handle ?? app }}
        search={{ tab: "activity" }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {one?.app.name ?? t("workspaceApps.manage.tabs.activity")}
      </Link>
      {one ? (
        <Listener one={one} />
      ) : (
        <>
          <PageHeader title={t("workspaceApps.versions.kind.listener")} />
          {!error ? (
            <LoadingList count={6} avatar={false} />
          ) : isGone(error) ? (
            <EmptyState size="page" title={t("errors.said.gone")} />
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )}
        </>
      )}
    </div>
  );
}

function Listener({ one }: { one: WorkspaceAppListener }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { app, id, state, readsAll } = one;
  const list = useWorkspaceAppListenerEndings(org.id, app.handle, id);
  const endings = list.data?.pages.flatMap((page) => page.endings);
  const stands = listenerStands(t, i18n.language, one);
  const icon: IconName = one.standing.state === "archived" ? "archiveBox" : state === "halted" ? "stop" : "pause";
  return (
    <>
      <PageHeader
        title={named(listenerTitle(one))}
        count={<ListenerChip state={state} />}
        meta={listenerOf(t, one)}
        actions={<Acts one={one} />}
      />
      {stands && (
        <Notice tone={state === "halted" ? "warn" : undefined} icon={icon} title={stands.title ?? undefined}>
          {stands.text}
        </Notice>
      )}
      {!readsAll && <Outsider app={app.id} />}
      <dl className="app-act__facts">
        {listenerFacts(t, i18n.language, one).map(({ key, title, value }) => (
          <div key={key}>
            <dt>{title}</dt>
            <dd>{named(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="app-tools">
        <Connections app={app.handle} of={{ listener: id }} />
        <AppRecord
          title={t("workspaceApps.listeners.endings")}
          rows={endings?.map((ending) => endingRow(t, i18n.language, ending))}
          list={list}
          none={t("workspaceApps.listeners.never")}
          older={t("workspaceApps.listeners.older")}
        />
        {readsAll && <Log app={app.handle} id={id} />}
      </div>
    </>
  );
}

function Acts({ one }: { one: WorkspaceAppListener }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeListener(org.id, one.app.handle, one.id);
  const change = (act: WorkspaceAppListenerAct) =>
    mutate(act, {
      onSuccess: () => toast.show(listenerChanged(t, act, one)),
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return listenerActs(one).map((act) => (
    <Button
      key={act}
      variant={act === "start" ? "primary" : undefined}
      loading={isPending && variables === act}
      disabled={isPending}
      onClick={() => change(act)}
    >
      {listenerActText(t, act)}
    </Button>
  ));
}

/** What it logged, the newest first, a text for each day. */
function Log({ app, id }: { app: string; id: string }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useWorkspaceAppListenerLog(
    org.id,
    app,
    id,
  );
  const days = data && listenerLog(t, i18n.language, data.pages);
  return (
    <Section title={t("workspaceApps.activity.execution.log")}>
      {!days ? (
        error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <LoadingList count={4} avatar={false} />
        )
      ) : days.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.listeners.noLog")} />
      ) : (
        days.map(({ day, text }) => (
          <div key={day} className="app-act__failure">
            <b>{day}</b>
            <AppText text={text} label={day} />
          </div>
        ))
      )}
      {hasNextPage && (
        <Button className="app-record__older" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
          {t("workspaceApps.listeners.olderLog")}
        </Button>
      )}
    </Section>
  );
}
