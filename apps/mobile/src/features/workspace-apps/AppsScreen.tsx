import type { WorkspaceAppEntry } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { APP_PLACES, appsAt } from "@agenteschat/client/lib/workspace-apps";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RefreshControl,
  SCREEN_X,
  SkeletonList,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { LoadFailed, useEmptyLook } from "../shared/FirstUse";
import { usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { useAppStatus, useMyApps } from "./apps";

/** The grouped row's own tile. */
const MARK = 30;

/**
 * Every Workspace app I can use, pushed from the home's row (ADR 0260, addendum of 2026-12-21): the ones in sight, then
 * "More apps", then the hidden ones, in my order. A row opens the app, its "…" moves it. The bar asks an agent for one.
 */
export function AppsScreen() {
  const { t } = useTranslation();
  const mine = useMyApps();
  const { apps, builders, ask } = mine;
  const pull = usePullRefresh(mine.refetch);
  return (
    <PushedLargeTitle
      title={t("settings.workspaceApps.title")}
      grouped
      {...(apps.length > 0 && builders > 0
        ? { actions: [{ icon: "plus", sf: "plus", label: t("workspaceApps.ask"), onPress: () => void ask() }] }
        : {})}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <View style={styles.in}>
        {apps.length > 0 ? (
          APP_PLACES.map((place) => {
            const here = appsAt(apps, place);
            if (here.length === 0) return null;
            return (
              <View key={place}>
                {place === "shown" ? null : (
                  <GroupedHeader>
                    {t(place === "more" ? "workspaceApps.more" : "mobile.workspaceApps.hidden")}
                  </GroupedHeader>
                )}
                <GroupedList>
                  {here.map((app) => (
                    <AppRow key={app.id} app={app} menu={mine.menu(app)} />
                  ))}
                </GroupedList>
              </View>
            );
          })
        ) : mine.isLoading ? (
          <SkeletonList rows={4} />
        ) : mine.isError ? (
          <LoadFailed size="page" onRetry={() => void mine.refetch()} />
        ) : (
          <NoApps mine={mine} />
        )}
      </View>
    </PushedLargeTitle>
  );
}

function AppRow({ app, menu }: { app: WorkspaceAppEntry; menu: ReturnType<ReturnType<typeof useMyApps>["menu"]> }) {
  const { t } = useTranslation();
  const status = useAppStatus()(app);
  const paused = app.state === "paused";
  return (
    <GroupedRow
      leading={
        <View style={paused && styles.paused}>
          <AppMark color={workspaceAppColor(app.id)} name={app.name} size={MARK} />
        </View>
      }
      label={app.name}
      labelLines={2}
      faint={paused}
      {...(status ? { status } : {})}
      onPress={() => router.push(`/apps/${app.handle}`)}
      actions={{ label: t("agentGroups.options", { name: app.name }), title: app.name, items: menu }}
    />
  );
}

/** Nothing to list: apps are off here, or there is none, and who may ask for the first. */
function NoApps({ mine: { on, mayAsk, builders, ask } }: { mine: ReturnType<typeof useMyApps> }) {
  const { t } = useTranslation();
  const look = useEmptyLook();
  if (!on)
    return (
      <EmptyState
        size="page"
        icon="info"
        title={t("errors.workspaceApps.off")}
        subtitle={t("workspaceApps.states.off.line")}
      />
    );
  const line = !mayAsk
    ? t("workspaceApps.none.line")
    : builders
      ? t("workspaceApps.none.ask")
      : t("workspaceApps.none.noBuilder", { area: t("access.area.apps") });
  return (
    <EmptyState
      size="page"
      agent={look}
      title={t("workspaceApps.none.title")}
      subtitle={line}
      {...(builders
        ? { action: <Button variant="primary" label={t("workspaceApps.ask")} onPress={() => void ask()} /> }
        : {})}
    />
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[1] },
  paused: { opacity: 0.5 },
});
