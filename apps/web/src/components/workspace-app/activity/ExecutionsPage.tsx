import {
  useManagedApps,
  useWorkspaceAppExecutions,
  type WorkspaceAppExecutionState,
  type WorkspaceAppHaltedOn,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { upperFirst } from "@agenteschat/client/lib/format";
import {
  EXECUTION_STATES,
  executionStateText,
  groupActs,
  haltedWhy,
} from "@agenteschat/client/lib/workspace-app-activity";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { appTabLabel, managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import {
  AppMark,
  Button,
  EmptyState,
  Icon,
  List,
  PageHeader,
  Refreshing,
  SearchField,
  SearchSelect,
  Select,
  SettingNote,
  Toolbar,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { DecisionButtons, ExecutionRow, named, Outsider } from "./ActivityParts";

const ANY = "";
/** What a list is of, as its address has it. */
export interface ExecutionsLook {
  app?: string;
  state?: WorkspaceAppExecutionState;
  title?: string;
}

/**
 * One app's executions, the newest first (ADR 0405 §11), by state and by title. `on`: only those that Halted together, which
 * a person decides on at once. `app`: its handle or its id.
 */
export function AppExecutionsPage({
  app,
  look,
  on,
  onLook,
}: {
  app: string;
  look: Omit<ExecutionsLook, "app">;
  on: WorkspaceAppHaltedOn | null;
  onLook: (look: Omit<ExecutionsLook, "app">) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data: apps } = useManagedApps(org.id);
  const managed = apps && managedAppNamed(apps, app);
  const list = useWorkspaceAppExecutions(org.id, on ? { app, state: "halted", on } : { app, ...look });
  const head = list.data?.pages[0];
  const rows = list.data?.pages.flatMap((page) => page.executions) ?? [];
  const name = managed?.name ?? rows[0]?.app.name;
  const title = on ? on.function : t("workspaceApps.activity.executions");
  usePageTitle([title, name]);
  const why = on && haltedWhy(t, on);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: managed?.handle ?? app }}
        search={{ tab: "activity" }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {name ?? appTabLabel(t, "activity")}
      </Link>
      <PageHeader
        title={named(title)}
        meta={why && upperFirst(why, i18n.language)}
        actions={
          on &&
          head?.together && (
            <DecisionButtons app={app} acts={groupActs(t, on, head.together)} count={head.together.count} />
          )
        }
      />
      {head && !head.readsAll && <Outsider app={app} />}
      {!on && <Filters look={look} onLook={onLook} searches={head?.readsAll !== false} />}
      <Found list={list} filtered={!on && Boolean(look.state || look.title)} onClear={() => onLook({})} />
    </div>
  );
}

/** Every app's executions in one list, for whoever manages the workspace's apps (ADR 0405 §11). */
export function EveryExecutionPage({ look, onLook }: { look: ExecutionsLook; onLook: (look: ExecutionsLook) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppExecutions(org.id, look);
  const { data: apps } = useManagedApps(org.id);
  const title = t("workspaceApps.activity.everyApp");
  usePageTitle([title]);
  return (
    <div className="page page--list">
      <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "connectors" }} className="ac-back">
        <Icon name="chevronLeft" />
        {t("settings.section.connectors")}
      </Link>
      <PageHeader title={title} />
      <Filters look={look} onLook={onLook} searches>
        {(ask) => (
          <SearchSelect
            size="sm"
            aria-label={t("workspaceApps.activity.list.app")}
            value={look.app ?? ANY}
            onValueChange={(app) => ask({ ...look, app: app || undefined })}
            labels={{
              search: t("workspaceApps.activity.list.app"),
              searchPlaceholder: t("workspaceApps.activity.list.app"),
              list: t("workspaceApps.activity.list.app"),
            }}
            options={[
              { value: ANY, label: t("workspaceApps.activity.list.anyApp") },
              ...(apps ?? []).map(({ id, handle, name }) => ({
                value: handle,
                label: name,
                leading: <AppMark color={workspaceAppColor(id)} name={name} size={24} />,
              })),
            ]}
          />
        )}
      </Filters>
      {list.data?.pages[0]?.readsAll === false && (
        <SettingNote icon="eyeOff">{t("workspaceApps.activity.outsideSome")}</SettingNote>
      )}
      <Found list={list} withApp filtered={Boolean(look.app || look.state || look.title)} onClear={() => onLook({})} />
    </div>
  );
}

/** Its search by title and its filter by state, kept in the address. */
function Filters({
  look,
  onLook,
  searches,
  children,
}: {
  look: ExecutionsLook;
  onLook: (look: ExecutionsLook) => void;
  searches: boolean;
  children?: (ask: (look: ExecutionsLook) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const asked = look.title ?? "";
  const [typed, setTyped] = useState(asked);
  const [was, setWas] = useState(asked);
  // Cleared from under the list: the field says so too.
  if (asked !== was) {
    setWas(asked);
    if (!asked) setTyped("");
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const ask = (next: ExecutionsLook, title = typed) => {
    clearTimeout(timer.current);
    onLook({ ...next, title: title.trim() || undefined });
  };
  // The list is asked for once the person stopped typing.
  const type = (title: string) => {
    setTyped(title);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => ask(look, title), 300);
  };
  const search = t("workspaceApps.activity.list.search");
  const states = (
    <Select
      size="sm"
      aria-label={t("workspaceApps.activity.list.state")}
      value={look.state ?? ANY}
      onValueChange={(state) => ask({ ...look, state: state || undefined })}
      options={[
        { value: ANY, label: t("workspaceApps.activity.list.anyState") },
        ...EXECUTION_STATES.map((state) => ({ value: state, label: executionStateText(t, state) })),
      ]}
    />
  );
  // The only one beside a search: it shares its row, or fills the one under it.
  const alone = searches && !children;
  return (
    <Toolbar
      label={t("workspaceApps.activity.list.state")}
      search={
        searches && (
          <SearchField
            aria-label={search}
            placeholder={search}
            value={typed}
            onChange={(e) => type(e.target.value)}
            onClear={() => type("")}
            clearLabel={t("filters.clearSearch")}
          />
        )
      }
      actions={alone && states}
    >
      {!alone && (
        <>
          {states}
          {children?.(ask)}
        </>
      )}
    </Toolbar>
  );
}

function Found({
  list,
  withApp,
  filtered,
  onClear,
}: {
  list: ReturnType<typeof useWorkspaceAppExecutions>;
  withApp?: boolean;
  filtered: boolean;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const rows = list.data?.pages.flatMap((page) => page.executions);
  if (!rows)
    return !list.error ? (
      <LoadingList count={6} avatar={false} />
    ) : isGone(list.error) ? (
      <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
        {t("workspaceApps.states.gone.line")}
      </EmptyState>
    ) : (
      <ErrorState error={list.error} onRetry={() => void list.refetch()} />
    );
  return (
    <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
      {rows.length > 0 ? (
        <List role="list">
          {rows.map(({ app, ...line }) => (
            <ExecutionRow key={line.id} app={app} line={line} withApp={withApp} />
          ))}
        </List>
      ) : (
        <EmptyState
          size="page"
          title={t(`workspaceApps.activity.list.${list.hasNextPage ? "noneYet" : filtered ? "noneLike" : "none"}`)}
          actions={filtered && <Button onClick={onClear}>{t("filters.clearAll")}</Button>}
        />
      )}
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t(`workspaceApps.activity.list.${rows.length === 0 ? "further" : "older"}`)}
        </Button>
      )}
    </Refreshing>
  );
}
