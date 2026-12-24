import { can } from "@agenteschat/client/lib/permissions";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  isManaged,
  isPausedHere,
  type MadeHere,
  madeHereLine,
  madeHereList,
} from "@agenteschat/client/lib/workspace-app-states";
import { AppMark, Button, Chip, EmptyState, GroupHeading, Icon, SearchField } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StoreItemOpen } from "@/components/ConnectorCatalog";
import { useOrg } from "@/components/org-context";
import { AppChips } from "./AppChips";
import { SeeAll } from "./manage/SeeAll";
import "./app-tools.css";

/**
 * The workspace's own apps, in Settings › Apps (ADR 0401 §5, ADR 0408 §11): every one for whoever manages them, else my
 * own, each opening the page it is managed on, and the Connectors that others made and I may use, which open nothing.
 * The Archived ones are apart, under the rest.
 */
export function AppsMadeHere({ apps }: { apps: MadeHere[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { asked, long, folds, acting, archived } = madeHereList(apps, { query, all });
  const rows = (list: MadeHere[]) => (
    <ul className="store-list">
      {list.map((app) =>
        isManaged(app) ? (
          <li key={app.id} className="store-item store-item--link">
            <StoreItemOpen
              onClick={() =>
                void navigate({ to: "/org/$orgId/app-manage/$app", params: { orgId: org.id, app: app.handle } })
              }
            >
              <Made app={app} />
            </StoreItemOpen>
            <Icon name="chevronRight" size={16} className="store-item__chev" />
          </li>
        ) : (
          <li key={app.id} className="store-item">
            <div className="store-item__open app-made__still">
              <Made app={app} />
            </div>
          </li>
        ),
      )}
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
      {acting.length + archived.length === 0 && <EmptyState size="inline" title={t("common.noMatch", { q: asked })} />}
      {acting.length > 0 && rows(acting)}
      {archived.length > 0 && (
        <>
          <GroupHeading level={4} title={t("workspaceApps.archived")} />
          {rows(archived)}
        </>
      )}
      {folds && <SeeAll count={apps.length} all={all} onChange={setAll} />}
      {can(org, "manage_apps") && (
        <Button variant="link" className="app-made__all" asChild>
          <Link to="/org/$orgId/app-executions" params={{ orgId: org.id }}>
            {t("workspaceApps.activity.allApps")}
          </Link>
        </Button>
      )}
    </section>
  );
}

function Made({ app }: { app: MadeHere }) {
  const { t } = useTranslation();
  const managed = isManaged(app);
  const paused = isPausedHere(app);
  const draft = managed && app.draft;
  const asks = managed && app.asks;
  return (
    <>
      <AppMark color={workspaceAppColor(app.id)} name={app.name} />
      <span className="store-item__text">
        <span className="ac-captop store-namerow app-made__name">
          <b>{app.name}</b>
          {(draft || asks || paused) && (
            <span className="app-made__chips">
              <AppChips app={{ draft, state: paused ? "paused" : "live" }} />
              {asks && (
                <Chip tone="neutral" icon="waiting">
                  {t("workspaceApps.share.waiting")}
                </Chip>
              )}
            </span>
          )}
        </span>
        {app.description && <small className="app-made__about">{app.description}</small>}
        <small>{madeHereLine(t, app)}</small>
      </span>
    </>
  );
}
