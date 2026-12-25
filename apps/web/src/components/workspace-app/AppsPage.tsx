import type { WorkspaceAppEntry } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { APP_PLACES, appsAt } from "@agenteschat/client/lib/workspace-apps";
import { AppMark, Button, EmptyState, GroupHeading, List, MoreMenu, PageHeader } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MenuEntries } from "@/components/DesktopMenus";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useRightHandLook } from "@/hooks/useRightHandLook";
import { usePageTitle } from "@/lib/page-title";
import { AppChips } from "./AppChips";
import { ImportPackage } from "./dialogs";
import { AskForApp, type MyApps, useMyApps } from "./SidebarApps";
import "./workspace-app.css";

const PLACE_TITLES = {
  shown: "workspaceApps.places.shown",
  more: "workspaceApps.more",
  hidden: "workspaceApps.places.hidden",
} as const;

/**
 * Every Workspace app I can use (ADR 0260, addendum of 2026-12-21), by where it shows in my sidebar: here a hidden one
 * is found again, and each one's menu moves it.
 */
export function AppsPage() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const title = t("settings.workspaceApps.title");
  usePageTitle([title]);
  const apps = useMyApps(org.id);
  const { ask } = apps;
  const [importing, setImporting] = useState(false);
  return (
    <div className="page page--list">
      <PageHeader
        title={title}
        actions={
          ask && (
            <>
              <Button icon="upload" onClick={() => setImporting(true)}>
                {t("workspaceApps.package.import")}
              </Button>
              {apps.apps.length > 0 && ask.agents.length > 0 && (
                <AskForApp
                  ask={ask}
                  as={(button) => (
                    <Button icon="message" {...button}>
                      {t("workspaceApps.ask")}
                    </Button>
                  )}
                />
              )}
            </>
          )
        }
      />
      {apps.isLoading ? (
        <LoadingList count={3} trailing />
      ) : apps.error && apps.apps.length === 0 ? (
        <ErrorState error={apps.error} onRetry={() => void apps.refetch()} />
      ) : apps.apps.length === 0 ? (
        <NoApps apps={apps} />
      ) : (
        <AppGroups apps={apps} />
      )}
      {importing && <ImportPackage onClose={() => setImporting(false)} />}
    </div>
  );
}

function AppGroups({ apps }: { apps: MyApps }) {
  const { t } = useTranslation();
  // An app moved to another part is drawn anew there: the focus goes with it.
  const moved = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each new arrangement
  useEffect(() => {
    const id = moved.current;
    moved.current = null;
    if (id) list.current?.querySelector<HTMLElement>(`[data-app="${CSS.escape(id)}"] button`)?.focus();
  }, [apps.apps]);
  return (
    <div ref={list} className="ac-groups">
      {APP_PLACES.map((place) => {
        const here = appsAt(apps.apps, place);
        if (here.length === 0) return null;
        const title = t(PLACE_TITLES[place]);
        return (
          <section key={place} aria-label={title}>
            <GroupHeading title={title} count={here.length} />
            <List>
              {here.map((app) => (
                <ListedApp
                  key={app.id}
                  app={app}
                  entries={() =>
                    apps.entries(app, () => {
                      moved.current = app.id;
                    })
                  }
                />
              ))}
            </List>
          </section>
        );
      })}
    </div>
  );
}

function ListedApp({ app, entries }: { app: WorkspaceAppEntry; entries: () => ReturnType<MyApps["entries"]> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <div className="ac-list__row app-listed ac-mediarow ac-mediarow--row ac-mediarow--control" data-app={app.id}>
      <span className="ac-mediarow__face">
        <AppMark color={workspaceAppColor(app.id)} name={app.name} size={24} />
      </span>
      <span className="ac-mediarow__head">
        <span className="list-title">
          <Link
            to="/org/$orgId/apps/$app/$"
            params={{ orgId: org.id, app: app.handle, _splat: "" }}
            className="app-listed__name"
          >
            {app.name}
          </Link>
          <AppChips app={app} />
        </span>
      </span>
      <span className="ac-mediarow__end app-listed__menu">
        <MoreMenu label={t("agentGroups.options", { name: app.name })}>
          <MenuEntries entries={entries} />
        </MoreMenu>
      </span>
    </div>
  );
}

function NoApps({ apps: { on, ask } }: { apps: MyApps }) {
  const { t } = useTranslation();
  const look = useRightHandLook();
  if (!on)
    return (
      <EmptyState size="page" icon="info" title={t("errors.workspaceApps.off")}>
        {t("workspaceApps.states.off.line")}
      </EmptyState>
    );
  if (!ask)
    return (
      <EmptyState size="page" agent={look} title={t("workspaceApps.none.title")}>
        {t("workspaceApps.none.line")}
      </EmptyState>
    );
  if (ask.agents.length === 0)
    return (
      <EmptyState size="page" agent={look} title={t("workspaceApps.none.title")}>
        {t("workspaceApps.none.noBuilder", { area: t("access.area.apps") })}
      </EmptyState>
    );
  return (
    <EmptyState
      size="page"
      agent={look}
      title={t("workspaceApps.none.title")}
      actions={
        <AskForApp
          ask={ask}
          as={(button) => (
            <Button variant="primary" icon="message" {...button}>
              {t("workspaceApps.ask")}
            </Button>
          )}
        />
      }
    >
      {t("workspaceApps.none.ask")}
    </EmptyState>
  );
}
