import type { ManagedWorkspaceApp } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { managedAppLine, managedAppList } from "@agenteschat/client/lib/workspace-app-states";
import { AppMark, Chip, EmptyState, GroupHeading, Icon, SearchField } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StoreItemOpen } from "@/components/ConnectorCatalog";
import { useOrg } from "@/components/org-context";
import { AppChips } from "./AppChips";
import { SeeAll } from "./manage/SeeAll";
import "./app-tools.css";

/**
 * The workspace's own apps, in Settings › Apps (ADR 0401 §5): every one for whoever manages them, else my own, each
 * opening the page it is managed on. The Archived ones are apart, under the rest.
 */
export function AppsMadeHere({ apps }: { apps: ManagedWorkspaceApp[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { asked, long, folds, acting, archived } = managedAppList(apps, { query, all });
  const rows = (list: ManagedWorkspaceApp[]) => (
    <ul className="store-list">
      {list.map((app) => (
        <li key={app.id} className="store-item store-item--link">
          <StoreItemOpen
            onClick={() =>
              void navigate({ to: "/org/$orgId/app-manage/$app", params: { orgId: org.id, app: app.handle } })
            }
          >
            <AppMark color={workspaceAppColor(app.id)} name={app.name} />
            <span className="store-item__text">
              <span className="ac-captop store-namerow app-made__name">
                <b>{app.name}</b>
                {(app.draft || app.asks || app.standing.state === "paused") && (
                  <span className="app-made__chips">
                    <AppChips app={{ draft: app.draft, state: app.standing.state === "paused" ? "paused" : "live" }} />
                    {app.asks && (
                      <Chip tone="neutral" icon="waiting">
                        {t("workspaceApps.share.waiting")}
                      </Chip>
                    )}
                  </span>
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
      {acting.length + archived.length === 0 && (
        <EmptyState size="inline" title={t("connectors.empty", { q: asked })} />
      )}
      {acting.length > 0 && rows(acting)}
      {archived.length > 0 && (
        <>
          <GroupHeading level={4} title={t("workspaceApps.archived")} />
          {rows(archived)}
        </>
      )}
      {folds && <SeeAll count={apps.length} all={all} onChange={setAll} />}
    </section>
  );
}
