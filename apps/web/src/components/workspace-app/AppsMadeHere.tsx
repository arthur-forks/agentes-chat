import { type ManagedWorkspaceApp, useWorkspaceAppAccess } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { accessText } from "@agenteschat/client/lib/workspace-app-reach";
import { appActs, appService, appStandingLine, managedAppLine } from "@agenteschat/client/lib/workspace-app-states";
import { appsNamed } from "@agenteschat/client/lib/workspace-apps";
import {
  AppMark,
  Button,
  Card,
  Chip,
  GroupHeading,
  Icon,
  SearchField,
  Section,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StoreBack, StoreItemOpen } from "@/components/ConnectorCatalog";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { AppChips } from "./AppChips";
import { AppActs } from "./AppState";
import { AppTools } from "./AppTools";
import { ReachRequest, useReachNames } from "./ReachRequest";
import { ShareApp } from "./ShareApp";
import "./app-tools.css";

/** More than these are found by their name, or listed on a press. */
const INLINE = 10;

/**
 * The workspace's own apps, in Settings › Apps (ADR 0401 §9): every one for whoever manages them, else my own, each
 * opening its page. The Archived ones are apart, under the rest.
 */
export function AppsMadeHere({ apps, onOpen }: { apps: ManagedWorkspaceApp[]; onOpen: (service: string) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const long = apps.length > INLINE;
  const asked = query.trim();
  const found = long && asked ? appsNamed(apps, asked) : apps;
  const cut = long && !asked && !all;
  const shown = cut ? found.slice(0, INLINE) : found;
  const archived = shown.filter(({ standing }) => standing.state === "archived");
  const rows = (list: ManagedWorkspaceApp[]) => (
    <ul className="store-list">
      {list.map((app) => (
        <li key={app.id} className="store-item store-item--link">
          <StoreItemOpen onClick={() => onOpen(appService(app.id))}>
            <AppMark color={workspaceAppColor(app.id)} name={app.name} />
            <span className="store-item__text">
              <span className="ac-captop store-namerow app-made__name">
                <b>{app.name}</b>
                <AppChips app={{ draft: app.draft, state: app.standing.state }} />
                {app.asks && (
                  <Chip tone="neutral" icon="waiting">
                    {t("workspaceApps.share.waiting")}
                  </Chip>
                )}
              </span>
              <small>{managedAppLine(t, app)}</small>
            </span>
          </StoreItemOpen>
          <Icon name="chevronRight" size={16} className="store-item__chev" />
        </li>
      ))}
    </ul>
  );
  return (
    <section className="store-sec" aria-labelledby="sec-made">
      <div className="store-sec__head">
        <h3 id="sec-made">{t("workspaceApps.made")}</h3>
      </div>
      {long && (
        <SearchField
          aria-label={t("connectors.search")}
          placeholder={t("connectors.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery("")}
          clearLabel={t("filters.clearSearch")}
        />
      )}
      {found.length === 0 && <p className="small muted">{t("connectors.empty", { q: asked })}</p>}
      {rows(shown.filter((app) => !archived.includes(app)))}
      {archived.length > 0 && (
        <>
          <GroupHeading level={4} title={t("workspaceApps.archived")} />
          {rows(archived)}
        </>
      )}
      {long && !asked && (
        <Button variant="link" className="app-made__all" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("folded.less") : t("connectors.personal.seeAll", { count: apps.length })}
        </Button>
      )}
    </section>
  );
}

/** One of them, open: whether it runs, who can use it and the tools agents may be given. */
export function AppMadeHere({ orgId, app, onBack }: { orgId: string; app: ManagedWorkspaceApp; onBack: () => void }) {
  const { t } = useTranslation();
  const archived = app.standing.state === "archived";
  return (
    <div className="store-page">
      <StoreBack onBack={onBack} />
      <div className="store-page__head">
        <span className="store-page__icon">
          <AppMark color={workspaceAppColor(app.id)} name={app.name} />
        </span>
        <div className="store-page__title">
          <h3>{app.name}</h3>
          <p>{[app.owner?.name || t("workspaceApps.noOwner"), t("workspaceApps.oneOf")].join(" · ")}</p>
        </div>
      </div>
      <div className="app-tools">
        <Running app={app} />
        {!archived && <WhoCanUse orgId={orgId} app={app} />}
        {!archived && <AppTools orgId={orgId} app={app.id} />}
      </div>
    </div>
  );
}

/** Where nothing more is said of how it stands. A workspace being deleted says it across the window. */
const NO_REASON = {
  live: "workspaceApps.live",
  none: "workspaceApps.nothingLive",
  paused: "workspaceApps.paused",
  archived: "workspaceApps.archived",
} as const;

/** Whether it acts and why not, with what may be done about it. */
function Running({ app }: { app: ManagedWorkspaceApp }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { standing } = app;
  const said = appStandingLine(t, app, { workspace: org.name, locale: i18n.language });
  return (
    <Section title={t("workspaceApps.running")}>
      <Card className="app-running">
        <p>{said ?? t(NO_REASON[standing.state === "live" && app.version === null ? "none" : standing.state])}</p>
        <div className="ac-acts">
          {app.hasPage && app.level && standing.state !== "archived" && (
            <Button
              size="sm"
              onClick={() =>
                void navigate({ to: "/org/$orgId/apps/$app/$", params: { orgId: org.id, app: app.handle, _splat: "" } })
              }
            >
              {t("workspaceApps.openApp")}
            </Button>
          )}
          <AppActs app={app} acts={appActs(standing)} />
        </div>
      </Card>
    </Section>
  );
}

/** Whom the app is open to, and what it asks now. */
function WhoCanUse({ orgId, app }: { orgId: string; app: ManagedWorkspaceApp }) {
  const { t } = useTranslation();
  const names = useReachNames();
  const [sharing, setSharing] = useState(false);
  const { data: access, error, refetch } = useWorkspaceAppAccess(orgId, app.id);
  if (!access)
    return error ? (
      <ErrorState error={error} onRetry={() => void refetch()} />
    ) : (
      <LoadingList count={1} avatar={false} />
    );
  return (
    <Section title={t("workspaceApps.share.who")}>
      <Card>
        <SettingRows>
          <SettingRow title={accessText(t, access, names)}>
            <Button size="sm" onClick={() => setSharing(true)}>
              {t("workspaceApps.share.open")}
            </Button>
          </SettingRow>
        </SettingRows>
      </Card>
      {access.request && <ReachRequest id={access.request.id} wide />}
      {sharing && <ShareApp app={app.id} name={app.name} onClose={() => setSharing(false)} />}
    </Section>
  );
}
