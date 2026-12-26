import { useApi, useAppPageSeen, useWorkspaceAppAccess } from "@agenteschat/client";
import { appPath } from "@agenteschat/client/lib/workspace-app-address";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { lendingStrip, useLendingCard } from "@agenteschat/client/lib/workspace-app-lending";
import {
  type AppWithPage,
  appOpenPath,
  appWithoutPage,
  isClosed,
  saysItsStanding,
} from "@agenteschat/client/lib/workspace-app-page";
import { reachTitle } from "@agenteschat/client/lib/workspace-app-reach";
import { appActs, appStandingLine, takesVersions } from "@agenteschat/client/lib/workspace-app-states";
import { AppMark, Button, Chip, EmptyState, Icon, Notice } from "@agenteschat/ui";
import { Link, useRouter } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { NavToggle } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { useAppRoute } from "@/hooks/useAppRoute";
import { usePageVisible } from "@/hooks/useWindowActive";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { useRealtimeConnection } from "@/realtime/context";
import { AppFrame } from "./AppFrame";
import { AppActs } from "./AppState";
import { BrokenPage } from "./conversation/BrokenPage";
import { useAppBeside } from "./conversation/useAppBeside";
import { ConnectOrLend, LendingCard, LendingDialog } from "./Lending";
import { RequestDialog } from "./ReachRequest";
import { ShareApp } from "./ShareApp";
import { GoLive } from "./versions/GoLive";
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
  const {
    data: opened,
    error,
    refetch,
    hasNew,
    refused,
    changed,
    isFetching,
  } = useWorkspaceAppPage(org.id, app, pages);
  const card = useLendingCard(opened);
  const pathOf = useCallback((route?: string) => appPath(org.id, app, route), [org.id, app]);
  const { route, go, back } = useAppRoute(pathOf);
  const api = useApi();
  const [sharing, setSharing] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  /** What the app asks of the person's own, over its page: all of it, or the one thing named. */
  const [reviewing, setReviewing] = useState<{ only?: string } | null>(null);
  const { handle, name } = opened?.app ?? {};
  usePageTitle([name]);

  const visible = usePageVisible();
  useAppPageSeen(org.id, app, visible && opened?.page && !card.shows ? route : null);

  // The address people share names the app by its handle.
  useEffect(() => {
    if (handle && handle !== app) history.replace(appPath(org.id, handle, route), history.location.state);
  }, [handle, app, org.id, route, history]);

  // Whoever may have it changed talks with the agent that builds it, but of an app agentes.chat holds.
  const talks = opened?.viewer.level === "edit" && opened.without !== "held";
  const beside = useAppBeside({
    app: opened?.app ?? null,
    reads: talks,
    begins: opened?.without !== "archived",
    page:
      opened?.page && !card.shows
        ? { version: opened.page.version, test: false, marks: opened.page.kit.marks === true }
        : null,
    route,
    go,
  });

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

  const { page, standing, manages, owner, without, ready } = opened;
  const { id, name: called } = opened.app;
  const here = { workspace: org.name, locale: i18n.language };
  const why = page ? null : appWithoutPage(t, { opened, ...here });
  const archived = without === "archived";
  const closed = isClosed(opened);
  // Whoever may have it changed reads its source too (ADR 0401 §5), but of one agentes.chat holds.
  const reads = manages || (opened.viewer.level === "edit" && !closed);
  const paused = saysItsStanding(opened) ? null : appStandingLine(t, opened, here);
  const [act] = appActs(standing);
  const lends = page && !card.shows ? lendingStrip(t, called, opened.lending) : null;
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
          {(beside.buttons || ((reads || opened.holds) && !archived)) && (
            <span className="app-page__acts ac-acts">
              {opened.holds && !archived && (
                <Button size="sm" asChild>
                  <Link to="/org/$orgId/settings/lent/$app" params={{ orgId: org.id, app: opened.app.handle }}>
                    {t("workspaceApps.lending.open")}
                  </Link>
                </Button>
              )}
              {reads && !archived && (
                <Button size="sm" asChild>
                  {manages ? (
                    <ManageLink app={opened.app.handle} />
                  ) : (
                    <Link to="/org/$orgId/app-versions/$app" params={{ orgId: org.id, app: opened.app.handle }}>
                      {t("workspaceApps.versions.title")}
                    </Link>
                  )}
                </Button>
              )}
              {manages && !closed && !archived && !opened.app.draft && (
                <Button size="sm" onClick={() => setSharing(true)}>
                  {t("workspaceApps.share.open")}
                </Button>
              )}
              {beside.buttons}
            </span>
          )}
        </>
      }
      talk={beside.docked}
    >
      {beside.panel}
      {paused && (
        <div className="app-page__strip ac-actline" role="status">
          <span className="ac-iconline">
            <Icon name="pause" size={16} />
            <span>{paused}</span>
          </span>
          {manages && act === "resume" && <AppActs link app={{ id, name: called, owner }} acts={[act]} />}
        </div>
      )}
      {/* It is the person's own to settle, so it stands whatever the app says to whoever manages it. */}
      {lends && (
        <div className="app-page__strip ac-actline" role="status">
          <span className="ac-iconline">
            <Icon name={opened.lending?.account === null ? "eye" : "key"} size={16} />
            <span>{softBreaks(lends, "._")}</span>
          </span>
          <Button variant="link" onClick={() => setReviewing({})}>
            {t("appKit.review")}
          </Button>
        </div>
      )}
      {/* One line at a time: a page out of date first, then a Version to make live, then what the app asks. */}
      {!hasNew && ready && takesVersions(standing) ? (
        <Ready
          orgId={org.id}
          app={opened.app.handle}
          version={ready}
          manages={manages}
          tries={opened.viewer.level === "edit" && !closed}
        />
      ) : (
        !hasNew && manages && !closed && <Asks orgId={org.id} opened={opened} onShare={() => setSharing(true)} />
      )}
      {connecting && (
        <ConnectOrLend
          app={{ id, name: called }}
          account={connecting}
          onClose={() => {
            setConnecting(null);
            changed();
          }}
        />
      )}
      {reviewing && (
        <LendingDialog
          app={{ id, name: called }}
          only={reviewing.only}
          onClose={() => {
            setReviewing(null);
            changed();
          }}
        />
      )}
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
      {card.shows ? (
        <LendingCard
          key={id}
          app={{ id, name: called }}
          onDone={() => {
            card.settle();
            changed();
          }}
        />
      ) : page ? (
        <AppFrame
          key={opened.app.id}
          opened={{ ...opened, page }}
          pages={pages}
          onRefused={refused}
          route={route}
          go={go}
          back={back}
          onOpen={(kind, id) => void appOpenPath(api, org.id, kind, id).then((path) => path && history.push(path))}
          onConnect={setConnecting}
          onReview={(only) => setReviewing({ only })}
          marks={beside.marks}
          broken={
            talks
              ? (why, retry) => (
                  <BrokenPage
                    app={{ id, name: called }}
                    page={{ route, version: page.version, test: false }}
                    why={why}
                    onRetry={retry}
                    onAsked={beside.show}
                  />
                )
              : undefined
          }
        />
      ) : (
        why && (
          <State
            {...why}
            actions={
              archived && manages ? (
                <>
                  <AppActs app={{ id, name: called, owner }} acts={["restore"]} />
                  <Button size="sm" asChild>
                    <ManageLink app={opened.app.handle} />
                  </Button>
                </>
              ) : (
                // The Version built again, or what broke in it, is there (ADR 0410 §9).
                without === "needs_update" &&
                reads && (
                  <Button size="sm" asChild>
                    <Link to="/org/$orgId/app-versions/$app" params={{ orgId: org.id, app: opened.app.handle }}>
                      {t("workspaceApps.versions.title")}
                    </Link>
                  </Button>
                )
              )
            }
          />
        )
      )}
    </Shell>
  );
}

/** To the page the app is looked after on (ADR 0401 §5). */
function ManageLink({ app, ...rest }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <Link to="/org/$orgId/app-manage/$app" params={{ orgId: org.id, app }} {...rest}>
      {t("workspaceApps.manage.open")}
    </Link>
  );
}

/** Over the page, for whoever may read the app's source: a newer Version waits to be made live by whoever may do that. */
function Ready({
  orgId,
  app,
  version,
  manages,
  tries,
}: {
  orgId: string;
  app: string;
  version: number;
  manages: boolean;
  tries: boolean;
}) {
  const { t } = useTranslation();
  const [making, setMaking] = useState(false);
  return (
    <>
      <div className="app-page__strip ac-actline" role="status">
        <span className="ac-iconline">
          <Icon name="bolt" size={16} />
          <span>{t("workspaceApps.versions.ready", { version })}</span>
        </span>
        <span className="ac-acts">
          {tries && (
            <Button variant="link" asChild>
              <Link to="/org/$orgId/app-tests/$app/$version/$" params={{ orgId, app, version, _splat: "" }}>
                {t("workspaceApps.test.open")}
              </Link>
            </Button>
          )}
          <Button variant="link" asChild>
            <Link to="/org/$orgId/app-versions/$app/$version" params={{ orgId, app, version }}>
              {t("workspaceApps.versions.see")}
            </Link>
          </Button>
          {manages && (
            <Button variant="link" onClick={() => setMaking(true)}>
              {t("workspaceApps.versions.makeLive")}
            </Button>
          )}
        </span>
      </div>
      {making && <GoLive app={app} version={version} onClose={() => setMaking(false)} />}
    </>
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
      {open && <RequestDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** `talk`: its conversation is docked beside it, and the page keeps clear of it. */
export function Shell({ head, talk, children }: { head?: ReactNode; talk?: boolean; children: ReactNode }) {
  return (
    <div className="app-page" data-talk={talk || undefined}>
      <header className="app-page__head">
        <NavToggle />
        {head}
      </header>
      {children}
    </div>
  );
}

export const State = ({
  title,
  line,
  lock,
  actions,
}: Omit<NonNullable<ReturnType<typeof appWithoutPage>>, "line"> & { line?: string; actions?: ReactNode }) => (
  <div className="app-page__state">
    <EmptyState size="page" icon={lock ? "lock" : "info"} title={title} actions={actions}>
      {line}
    </EmptyState>
  </div>
);
