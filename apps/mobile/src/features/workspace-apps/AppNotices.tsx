import { useAppNotices, useNotificationAction, useNotificationBulkPending } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, RefreshControl, SkeletonList } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { ActivityRow } from "../activity/ActivityScreen";
import { notificationHref } from "../links/logic";
import { useWarm } from "../links/warm";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { RetryLine } from "../shared/TeamSkyEmpty";

/**
 * All a Workspace app has open for me (ADR 0409 §11), pushed from its one row in Atividade: what waits first, each
 * opening its page of the app and done by itself. `app`: its id.
 */
export function AppNoticesScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useAppNotices(orgId, app);
  const { mutate: act } = useNotificationAction(orgId);
  const busy = useNotificationBulkPending(orgId);
  const warm = useWarm();
  const pull = usePullRefresh(refetch);
  const items = data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <PushedLargeTitle
      title={items[0]?.source.label ?? t("workspaceApps.one")}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      {isError && data ? <RetryLine onRetry={() => void refetch()} /> : null}
      {items.length > 0 ? (
        items.map((n, i) => (
          <ActivityRow
            key={n.id}
            item={n}
            divider={i > 0}
            // One of an app that isn't open to me leads nowhere but here.
            href={n.source.appHandle ? notificationHref(n) : null}
            busy={busy}
            act={act}
            warm={warm}
          />
        ))
      ) : data ? (
        <EmptyState size="page" title={t("notifications.noneHere")} />
      ) : isError ? (
        <LoadFailed size="page" onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
      {hasNextPage ? (
        <View style={styles.more}>
          <Button
            variant="secondary"
            size="sm"
            label={t("mobile.activity.more")}
            loading={isFetchingNextPage}
            onPress={() => void fetchNextPage()}
          />
        </View>
      ) : null}
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  more: { alignItems: "center", paddingVertical: SPACE[4] },
});
