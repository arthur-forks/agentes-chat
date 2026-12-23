import { ApiError, useApi } from "@agenteschat/client";
import { errorCode, isGone } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { appOpenPath } from "@agenteschat/client/lib/workspace-app-page";
import { AppMark, Chip, EmptyState, type EmptyStateProps, Icon, PixelSpinner } from "@agenteschat/ui";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { NavToggle } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { appPath, useAppRoute } from "@/hooks/useAppRoute";
import { usePageTitle } from "@/lib/page-title";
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
  const { data: opened, error, refetch } = useWorkspaceAppPage(org.id, app);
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
          <div className="app-page__wait" role="status">
            <PixelSpinner size={24} label={t("common.loadingPage")} />
          </div>
        </Shell>
      );
    const code = errorCode(error);
    const params = error instanceof ApiError ? error.params : undefined;
    if (code === "workspace_app.not_open")
      return (
        <Shell>
          <State
            icon="lock"
            title={t("workspaceApps.states.notOpen.title", { name: String(params?.app) })}
            line={t("workspaceApps.states.notOpen.line", { owner: String(params?.owner) })}
          />
        </Shell>
      );
    const state = code === "workspace_app.off" ? "off" : isGone(error) ? "gone" : null;
    return (
      <Shell>
        {state ? (
          <State title={t(`workspaceApps.states.${state}.title`)} line={t(`workspaceApps.states.${state}.line`)} />
        ) : (
          <div className="app-page__state">
            <ErrorState error={error} onRetry={() => void refetch()} />
          </div>
        )}
      </Shell>
    );
  }

  const { page, standing, without } = opened;
  const none =
    without && ({ nothing_live: "nothingLive", no_page: "noPage", needs_update: "needsUpdate" } as const)[without];
  return (
    <Shell
      head={
        <>
          <AppMark color={workspaceAppColor(opened.app.id)} name={opened.app.name} size={24} />
          <h1 className="app-page__name">{opened.app.name}</h1>
          {opened.app.draft && (
            <Chip tone="neutral" title={t("workspaceApps.draftLine")}>
              {t("workspaceApps.draft")}
            </Chip>
          )}
        </>
      }
    >
      {/* A workspace being deleted says it itself, across the window. */}
      {standing.reason === "workspace_hold" && (
        <p className="app-page__strip" role="status">
          <Icon name="pause" size={16} />
          <span>{t("workspaceApps.onHold", { workspace: org.name })}</span>
        </p>
      )}
      {page ? (
        <AppFrame
          key={opened.app.id}
          opened={{ ...opened, page }}
          route={route}
          go={go}
          back={back}
          onOpen={(kind, id) => void appOpenPath(api, org.id, kind, id).then((path) => path && history.push(path))}
        />
      ) : (
        <State
          title={t(`workspaceApps.states.${none ?? "noPage"}.title`, { name: opened.app.name })}
          line={t(`workspaceApps.states.${none ?? "noPage"}.line`)}
        />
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

const State = ({ title, line, icon = "info" }: { title: string; line: string } & Pick<EmptyStateProps, "icon">) => (
  <div className="app-page__state">
    <EmptyState size="page" icon={icon} title={title}>
      {line}
    </EmptyState>
  </div>
);
