import {
  useChangeListener,
  useWorkspaceAppListener,
  useWorkspaceAppListenerEndings,
  useWorkspaceAppListenerLog,
  useWorkspaceAppSockets,
  type WorkspaceAppListener,
  type WorkspaceAppListenerAct,
  type WorkspaceAppListenerState,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  endingRow,
  listenerActs,
  listenerActText,
  listenerChanged,
  listenerFacts,
  listenerLog,
  listenerOf,
  listenerStands,
  listenerTitle,
} from "@agenteschat/client/lib/workspace-app-listeners";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedHeader, GroupedList, GroupedRow, Notice, SkeletonList, Text, useToast } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { AppText, Outsider } from "./ActivityParts";
import { AppRecord } from "./AppRecord";
import { Connections } from "./Connections";

/** How a Listener stands, in the row's own colours: amber for the one state that waits for a person. */
export const listenerTone = (state: WorkspaceAppListenerState) =>
  state === "halted" ? ("amber" as const) : state === "running" ? ("ok" as const) : ("ink" as const);

/**
 * Code of an app's own that keeps running (ADR 0407 §10), as the web's page: how it stands, how it ended each time and what
 * it logged. What a person may do with it is docked under the thumb.
 */
export function AppListenerScreen({ app, id }: { app: string; id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data: one, error, refetch } = useWorkspaceAppListener(orgId, app, id);
  const endings = useWorkspaceAppListenerEndings(orgId, app, id);
  const sockets = useWorkspaceAppSockets(orgId, app, { listener: id });
  return (
    <SettingsPage
      title={one ? listenerTitle(one) : t("workspaceApps.versions.kind.listener")}
      subtitle={one && listenerOf(t, one)}
      onRefresh={() => Promise.all([refetch(), endings.refetch(), sockets.refetch()])}
      bottom={one && listenerActs(one).length > 0 ? <Acts one={one} /> : undefined}
    >
      {one ? (
        <Listener one={one} />
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={6} />
      )}
    </SettingsPage>
  );
}

function Listener({ one }: { one: WorkspaceAppListener }) {
  const { t, i18n } = useTranslation();
  const { app, id, state, standing, readsAll } = one;
  const list = useWorkspaceAppListenerEndings(useOrgId(), app.handle, id);
  const endings = list.data?.pages.flatMap((page) => page.endings);
  const stands = listenerStands(t, i18n.language, one);
  return (
    <>
      {stands ? (
        <Notice
          icon={standing.state === "archived" ? "archive" : state === "halted" ? "info" : "pause"}
          style={styles.notice}
        >
          <Text variant="footnote">{[stands.title, stands.text].filter(Boolean).join(" ")}</Text>
        </Notice>
      ) : null}
      {readsAll ? null : <Outsider app={app.id} />}
      <Gap />
      <GroupedList>
        {listenerFacts(t, i18n.language, one).map(({ key, title, value }) => (
          <GroupedRow key={key} label={title} labelLines={0} sub={value} subLines={0} />
        ))}
      </GroupedList>
      <Connections app={app.handle} of={{ listener: id }} />
      <AppRecord
        title={t("workspaceApps.listeners.endings")}
        rows={endings?.map((ending) => endingRow(t, i18n.language, ending))}
        list={list}
        none={t("workspaceApps.listeners.never")}
        older={t("workspaceApps.listeners.older")}
      />
      {readsAll ? <Log app={app.handle} id={id} /> : null}
    </>
  );
}

function Acts({ one }: { one: WorkspaceAppListener }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeListener(useOrgId(), one.app.handle, one.id);
  const change = (act: WorkspaceAppListenerAct) =>
    mutate(act, {
      onSuccess: () => toast({ title: listenerChanged(t, act, one), icon: "check" }),
      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
    });
  return (
    <View style={styles.buttons}>
      {listenerActs(one).map((act) => (
        <Button
          key={act}
          variant={act === "start" ? "primary" : "secondary"}
          wide
          label={listenerActText(t, act)}
          disabled={isPending}
          loading={isPending && variables === act}
          onPress={() => change(act)}
        />
      ))}
    </View>
  );
}

/** What it logged, the newest first, a text for each day. */
function Log({ app, id }: { app: string; id: string }) {
  const { t, i18n } = useTranslation();
  const list = useWorkspaceAppListenerLog(useOrgId(), app, id);
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const days = data && listenerLog(t, i18n.language, data.pages);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.activity.execution.log")}</GroupedHeader>
      {!days ? (
        error ? (
          <LoadFailed onRetry={() => void refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )
      ) : days.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.listeners.noLog")} />
      ) : (
        days.map(({ day, text }, i) => (
          <View key={day}>
            {i > 0 ? <Gap /> : null}
            <GroupedHeader>{day}</GroupedHeader>
            <AppText text={text} />
          </View>
        ))
      )}
      {hasNextPage ? (
        <View style={styles.more}>
          <Button
            variant="secondary"
            wide
            label={t("workspaceApps.listeners.olderLog")}
            loading={isFetchingNextPage}
            onPress={() => void fetchNextPage()}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  more: { marginTop: SPACE[3] },
  notice: { marginTop: SPACE[3] },
});
