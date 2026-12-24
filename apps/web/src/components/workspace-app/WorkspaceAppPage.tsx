import { useApi, useWorkspaceAppAccess } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { type AppWithPage, appOpenPath, appWithoutPage } from "@agenteschat/client/lib/workspace-app-page";
import { reachTitle } from "@agenteschat/client/lib/workspace-app-reach";
import { appActs, appStandingLine } from "@agenteschat/client/lib/workspace-app-states";
import { AppMark, Button, Chip, Dialog, DialogBody, EmptyState, Icon, Notice } from "@agenteschat/ui";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { NavToggle } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { appPath, useAppRoute } from "@/hooks/useAppRoute";
import { usePageTitle } from "@/lib/page-title";
import { useRealtimeConnection } from "@/realtime/context";
import { AppFrame } from "./AppFrame";
import { AppActs } from "./AppState";
import { ReachRequest } from "./ReachRequest";
import { ShareApp } from "./ShareApp";
import "./workspace-app.css";

/**
 * A Workspace app opened by a person (ADR 0410 §2): its name over its page, what the product has to say about it, and
 * the page itself, which draws the rest. `app`: its handle, or its id from a card.
 */
export function WorkspaceAppPage({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { history } = useRouter();
  const pages = useRealtimeConnection()?.appPages;
  const { data: opened, error, refetch, hasNew, refused, isFetching } = useWorkspaceAppPage(org.id, app, pages);
  const { route, go, back } = useAppRoute(org.id, app);
  const api = useApi();
  const [sharing, setSharing] = useState(false);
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

  const { page, standing, manages, owner, without } = opened;
  const { id, name: called } = opened.app;
  const here = { workspace: org.name, locale: i18n.language };
  const why = page ? null : appWithoutPage(t, { opened, ...here });
  const archived = without === "archived";
  // What has no page to show for the same reason says it once.
  const paused = why && (archived || standing.reason === "outdated") ? null : appStandingLine(t, opened, here);
  const [act] = appActs(standing);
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
            {manages && !archived && !opened.app.draft && (
              <Button size="sm" className="app-page__share" onClick={() => setSharing(true)}>
                {t("workspaceApps.share.open")}
              </Button>
            )}
          </div>
        </>
      }
    >
      {paused && (
        <div className="app-page__strip ac-actline" role="status">
          <span className="ac-iconline">
            <Icon name="pause" size={16} />
            <span>{paused}</span>
          </span>
          {manages && act === "resume" && <AppActs link app={{ id, name: called, owner }} acts={[act]} />}
        </div>
      )}
      {manages && !archived && <Asks orgId={org.id} opened={opened} onShare={() => setSharing(true)} />}
      {sharing && <ShareApp app={id} name={called} onClose={() => setSharing(false)} />}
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
        why && (
          <State
            {...why}
            actions={archived && manages ? <AppActs app={{ id, name: called, owner }} acts={["restore"]} /> : undefined}
          />
        )
      )}
    </Shell>
  );
}

/** Over the page, for whoever manages the app: what it asks now, or that a Draft may be shared. */
function Asks({
  orgId,
  opened: { app, asks },
  onShare,
}: {
  orgId: string;
  opened: Pick<AppWithPage, "app" | "asks">;
  onShare: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const { data: access } = useWorkspaceAppAccess(orgId, app.id);
  const request = access?.request;
  // Its line is there as the page opens, so nothing under it moves once the request is read.
  const asking = access ? Boolean(request) : asks;
  return (
    <>
      {(asking || app.draft) && (
        <div className="app-page__strip ac-actline" role="status">
          <span className="ac-iconline">
            <Icon name={asking ? "waiting" : "lock"} size={16} />
            <span>{request ? reachTitle(t, request) : asking ? "\u00a0" : t("workspaceApps.draftLine")}</span>
          </span>
          <Button
            variant="link"
            disabled={asking && !request}
            onClick={() => (request ? setOpen(request.id) : onShare())}
          >
            {t(asking ? "workspaceApps.reach.see" : "workspaceApps.share.open")}
          </Button>
        </div>
      )}
      {open && (
        <Dialog
          open
          onOpenChange={(on) => !on && setOpen(null)}
          title={t("workspaceApps.share.what")}
          closeLabel={t("common.close")}
        >
          <DialogBody>
            <ReachRequest id={open} wide gone={t("errors.said.gone")} />
          </DialogBody>
        </Dialog>
      )}
    </>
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

const State = ({
  title,
  line,
  lock,
  actions,
}: NonNullable<ReturnType<typeof appWithoutPage>> & { actions?: ReactNode }) => (
  <div className="app-page__state">
    <EmptyState size="page" icon={lock ? "lock" : "info"} title={title} actions={actions}>
      {line}
    </EmptyState>
  </div>
);
