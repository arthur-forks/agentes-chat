import {
  useManagedApps,
  useWorkspaceAppExecutions,
  type WorkspaceAppExecutionState,
  type WorkspaceAppHaltedOn,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  EXECUTION_STATES,
  executionStateOf,
  executionStateText,
  groupActs,
  haltedWhy,
} from "@agenteschat/client/lib/workspace-app-activity";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  EmptyState,
  Filters,
  GroupedFooter,
  GroupedList,
  Refreshing,
  SCREEN_X,
  SearchField,
  SkeletonList,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { DecisionButtons, ExecutionRow, Outsider } from "./ActivityParts";

const ANY = "any";
type State = WorkspaceAppExecutionState | undefined;

/** One app's executions, the newest first (ADR 0405 §11), by state and by title, as on the web. `app`: its handle or its id. */
export function AppExecutionsScreen({ app, state: first }: { app: string; state?: State }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>(first);
  const [typed, setTyped] = useState("");
  const [title, setTitle] = useState("");
  // Asked for once the typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setTitle(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useWorkspaceAppExecutions(useOrgId(), { app, state, title: title || undefined });
  const head = list.data?.pages[0];
  const reads = head?.readsAll !== false;
  const search = t("workspaceApps.activity.list.search");
  return (
    <SettingsPage
      title={t("workspaceApps.activity.executions")}
      subtitle={useAppName(app) ?? head?.executions[0]?.app.name}
      onRefresh={list.refetch}
    >
      {reads ? (
        <>
          <Gap />
          <SearchField value={typed} onChangeText={setTyped} placeholder={search} accessibilityLabel={search} />
        </>
      ) : (
        <Outsider app={app} />
      )}
      <States state={state} onChange={setState} />
      <Found
        list={list}
        filtered={Boolean(state || title)}
        onClear={() => {
          setState(undefined);
          setTyped("");
        }}
      />
    </SettingsPage>
  );
}

/** Those that Halted together, decided on at once. */
export function HaltedTogetherScreen({ app, on }: { app: string; on: WorkspaceAppHaltedOn }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const list = useWorkspaceAppExecutions(orgId, { app, state: "halted", on });
  const apps = useManagedApps(orgId).data;
  const rows = list.data?.pages.flatMap((page) => page.executions) ?? [];
  const why = haltedWhy(t, on);
  const live = (apps && managedAppNamed(apps, app)?.version) ?? null;
  return (
    <SettingsPage
      title={on.function}
      subtitle={why.charAt(0).toLocaleUpperCase(i18n.language) + why.slice(1)}
      onRefresh={list.refetch}
      bottom={
        rows.length > 0 ? (
          <DecisionButtons
            app={app}
            acts={groupActs(t, on, { live, versions: rows.map(({ version }) => version) })}
            count={rows.length}
          />
        ) : undefined
      }
    >
      {list.data?.pages[0]?.readsAll === false ? <Outsider app={app} /> : null}
      <Gap />
      <Found list={list} />
    </SettingsPage>
  );
}

/** Every app's executions in one list, for whoever manages the workspace's apps. The web alone searches it and picks an app. */
export function EveryExecutionScreen({ state: first }: { state?: State }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>(first);
  const list = useWorkspaceAppExecutions(useOrgId(), { state });
  return (
    <SettingsPage title={t("workspaceApps.activity.everyApp")} onRefresh={list.refetch}>
      <States state={state} onChange={setState} />
      <Found list={list} withApp filtered={Boolean(state)} onClear={() => setState(undefined)} />
      {list.data?.pages[0]?.readsAll === false ? (
        <GroupedFooter>{t("workspaceApps.activity.outsideSome")}</GroupedFooter>
      ) : null}
    </SettingsPage>
  );
}

function useAppName(app: string) {
  const apps = useManagedApps(useOrgId()).data;
  return apps && managedAppNamed(apps, app)?.name;
}

function States({ state, onChange }: { state: State; onChange: (state: State) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Gap />
      {/* The chips scroll to the screen's edges; the first one starts where the groups do. */}
      <View style={styles.bleed}>
        <Filters
          items={[
            { key: ANY, label: t("workspaceApps.activity.list.anyState") },
            ...EXECUTION_STATES.map((one) => ({ key: one, label: executionStateText(t, one) })),
          ]}
          value={state ?? ANY}
          onChange={(key) => onChange(executionStateOf(key))}
        />
      </View>
      <Gap />
    </>
  );
}

function Found({
  list,
  withApp = false,
  filtered = false,
  onClear,
}: {
  list: ReturnType<typeof useWorkspaceAppExecutions>;
  withApp?: boolean;
  filtered?: boolean;
  onClear?: () => void;
}) {
  const { t } = useTranslation();
  const rows = list.data?.pages.flatMap((page) => page.executions);
  if (!rows)
    return isGone(list.error) ? (
      <EmptyState
        size="inline"
        title={t("workspaceApps.states.gone.title")}
        subtitle={t("workspaceApps.states.gone.line")}
      />
    ) : list.error ? (
      <LoadFailed onRetry={() => void list.refetch()} />
    ) : (
      <SkeletonList rows={6} />
    );
  return (
    <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
      {rows.length > 0 ? (
        <GroupedList>
          {rows.map(({ app, ...line }) => (
            <ExecutionRow key={line.id} app={app} line={line} withApp={withApp} />
          ))}
        </GroupedList>
      ) : filtered && onClear ? (
        <NoResults
          icon="filter"
          title={t(`workspaceApps.activity.list.${list.hasNextPage ? "noneYet" : "noneLike"}`)}
          label={t("filters.clearAll")}
          onPress={onClear}
        />
      ) : (
        <EmptyState size="inline" title={t("workspaceApps.activity.list.none")} />
      )}
      {list.hasNextPage ? (
        <View style={styles.more}>
          <Button
            variant="secondary"
            wide
            label={t(`workspaceApps.activity.list.${rows.length === 0 ? "further" : "older"}`)}
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      ) : null}
    </Refreshing>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -SCREEN_X },
  more: { marginTop: SPACE[3] },
});
