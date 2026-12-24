import type { WorkspaceAppLent } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  holdsLine,
  LENT_FILTERS,
  type LentFilter,
  lentList,
  needsMe,
  useLentApps,
} from "@agenteschat/client/lib/workspace-app-lending";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import {
  AppMark,
  Card,
  Chip,
  EmptyState,
  FilterToggle,
  SearchField,
  SettingRow,
  SettingRows,
  Toolbar,
} from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { SeeAll } from "./manage/SeeAll";
import "./app-tools.css";

/** Settings › Your account › Workspace apps (ADR 0409 §8): what each app holds of mine, each opening its own page. */
export function LentAppsSection() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useLentApps(org.id);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<LentFilter[]>([]);
  const [all, setAll] = useState(false);
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={4} />;
  if (data.length === 0)
    return (
      <EmptyState size="page" icon="apps" title={t("workspaceApps.none.title")}>
        {t("workspaceApps.none.line")}
      </EmptyState>
    );
  const asked = query.trim();
  const found = lentList(data, { query, filters });
  const { shown, folds } = folded(found, all);
  return (
    <div className="app-tools">
      {data.length > 1 && (
        <Toolbar
          label={t("settings.section.lent")}
          search={
            <SearchField
              aria-label={t("workspaceApps.lending.search")}
              placeholder={t("workspaceApps.lending.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onClear={() => setQuery("")}
              clearLabel={t("filters.clearSearch")}
            />
          }
        >
          {LENT_FILTERS.map((filter) => (
            <FilterToggle
              key={filter}
              pressed={filters.includes(filter)}
              onPressedChange={(on) => setFilters((now) => (on ? [...now, filter] : now.filter((f) => f !== filter)))}
            >
              {t(filter === "muted" ? "workspaceApps.notices.muted" : "workspaceApps.lending.holding")}
            </FilterToggle>
          ))}
        </Toolbar>
      )}
      {found.length === 0 ? (
        <EmptyState
          size="inline"
          title={asked && filters.length === 0 ? t("common.noMatch", { q: asked }) : t("workspaceApps.lending.none")}
        />
      ) : (
        <Card aria-label={t("settings.section.lent")}>
          <SettingRows>
            {shown.map((one) => (
              <LentRow key={one.app.id} one={one} />
            ))}
          </SettingRows>
        </Card>
      )}
      {folds && <SeeAll count={found.length} all={all} onChange={setAll} />}
    </div>
  );
}

function LentRow({ one }: { one: WorkspaceAppLent }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const { app, archived, muted } = one;
  return (
    <SettingRow
      lead={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={24} />}
      title={app.name}
      status={softBreaks(holdsLine(t, one), "._")}
      value={
        needsMe(one) ? (
          <Chip tone="waiting" icon="alert">
            {t("workspaceApps.lending.needs")}
          </Chip>
        ) : archived ? (
          t("workspaceApps.archived")
        ) : muted ? (
          t("workspaceApps.notices.muted")
        ) : undefined
      }
      onOpen={() => void navigate({ to: "/org/$orgId/settings/lent/$app", params: { orgId: org.id, app: app.handle } })}
    />
  );
}
