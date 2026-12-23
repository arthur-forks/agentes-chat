import { useApi } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { appOpenPath, appWithoutPage } from "@agenteschat/client/lib/workspace-app-page";
import { AppMark, Button, Chip, EmptyState, Icon, Notice } from "@agenteschat/ui";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { NavToggle } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { appPath, useAppRoute } from "@/hooks/useAppRoute";
import { usePageTitle } from "@/lib/page-title";
import { useRealtimeConnection } from "@/realtime/context";
import { AppFrame } from "./AppFrame";
import "./workspace-app.css";

/**
 * A Workspace app opened by a person (ADR 0410 §2): its name over its page, what the product has to say about it, and
 * the page itself, which draws the rest. `app`: its handle, or its id from a card.
 */
export function WorkspaceAppPage({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { history } = useRouter();
  const pages = useRealtimeConnection()?.appPages;
  const { data: opened, error, refetch, hasNew, refused, isFetching } = useWorkspaceAppPage(org.id, app, pages);
  const { route, go, back } = useAppRoute(org.id, app);
  const api = useApi();
  const { handle, name } = opened?.app ?? {};
  usePageTitle([name]);

  // The address people share names the app by its handle.
  useEffect(() => {
    if (handle && handle !== app) history.replace(appPath(org.id, handle, route), history.location.state);
  }, [handle, app, org.id, route, history]);

  if (!opened) {
    if (!error)
      return (
        <Shell>
          <div className="app-page__wait">
            <LoadingPage />
          </div>
        </Shell>
      );
    const why = appWithoutPage(t, { error });
    return (
      <Shell>
        {why ? (
          <State {...why} />
        ) : (
          <div className="app-page__state">
            <ErrorState error={error} onRetry={() => void refetch()} />
          </div>
        )}
      </Shell>
    );
  }

  const { page, standing } = opened;
  const why = page ? null : appWithoutPage(t, { opened });
  return (
    <Shell
      head={
        <>
          <AppMark color={workspaceAppColor(opened.app.id)} name={opened.app.name} size={24} />
          <div className="app-page__title">
            <h1 className="app-page__name">{opened.app.name}</h1>
            {opened.app.draft && (
              <Chip tone="neutral" title={t("workspaceApps.draftLine")}>
                {t("workspaceApps.draft")}
              </Chip>
            )}
          </div>
        </>
      }
    >
      {/* A workspace being deleted says it itself, across the window. */}
      {standing.reason === "workspace_hold" && (
        <p className="app-page__strip ac-iconline" role="status">
          <Icon name="pause" size={16} />
          <span>{t("workspaceApps.onHold", { workspace: org.name })}</span>
        </p>
      )}
      {hasNew && (
        <Notice
          icon="refresh"
          className="app-page__news"
          action={
            <Button size="sm" loading={isFetching} onClick={() => void refetch()}>
              {t("workspaceApps.newVersion.open")}
            </Button>
          }
        >
          {t("workspaceApps.newVersion.line")}
        </Notice>
      )}
      {page ? (
        <AppFrame
          key={opened.app.id}
          opened={{ ...opened, page }}
          pages={pages}
          onRefused={refused}
          route={route}
          go={go}
          back={back}
          onOpen={(kind, id) => void appOpenPath(api, org.id, kind, id).then((path) => path && history.push(path))}
        />
      ) : (
        why && <State {...why} />
      )}
    </Shell>
  );
}

function Shell({ head, children }: { head?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-page">
      <header className="app-page__head">
        <NavToggle />
        {head}
      </header>
      {children}
    </div>
  );
}

const State = ({ title, line, lock }: NonNullable<ReturnType<typeof appWithoutPage>>) => (
  <div className="app-page__state">
    <EmptyState size="page" icon={lock ? "lock" : "info"} title={title}>
      {line}
    </EmptyState>
  </div>
);
