import {
  useSetGoesLiveAlone,
  useWorkspaceAppVersions,
  type WorkspaceAppRebuild,
  type WorkspaceAppVersionLine,
  type WorkspaceAppVersions,
} from "@agenteschat/client";
import { worksUntil } from "@agenteschat/client/lib/app-notices";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { relativeTime } from "@agenteschat/client/lib/format";
import { versionBy, versionState } from "@agenteschat/client/lib/workspace-app-versions";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedFooter, GroupedList, GroupedRow, Notice, SkeletonList, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { weights } from "@/ui/type-scale";
import { appVersionHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { AppText } from "./ActivityParts";
import { AskBuilder } from "./talk/open";

/** An app's Versions, the newest first, and whether new ones go live by themselves, as on the web. */
export function AppVersionsScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const list = useWorkspaceAppVersions(useOrgId(), app);
  const head = list.data?.pages[0];
  const versions = list.data?.pages.flatMap((page) => page.versions) ?? [];
  return (
    <SettingsPage title={t("workspaceApps.versions.title")} subtitle={head?.app.name} onRefresh={list.refetch}>
      {head ? (
        <>
          {head.rebuild ? <Rebuilt app={head.app} rebuild={head.rebuild} /> : null}
          {head.manages && !head.app.draft ? <Alone app={app} alone={head.alone} /> : null}
          <Gap />
          {versions.length > 0 ? (
            <GroupedList>
              {versions.map((version) => (
                <VersionRow key={version.number} app={head.app} version={version} />
              ))}
            </GroupedList>
          ) : (
            <EmptyState size="inline" title={t("workspaceApps.versions.none")} />
          )}
          {list.hasNextPage ? (
            <View style={styles.more}>
              <Button
                variant="secondary"
                wide
                label={t("workspaceApps.versions.older")}
                loading={list.isFetchingNextPage}
                onPress={() => void list.fetchNextPage()}
              />
            </View>
          ) : null}
        </>
      ) : isGone(list.error) ? (
        <EmptyState
          size="inline"
          title={t("workspaceApps.states.gone.title")}
          subtitle={t("workspaceApps.states.gone.line")}
        />
      ) : list.error ? (
        <LoadFailed onRetry={() => void list.refetch()} />
      ) : (
        <SkeletonList rows={5} />
      )}
    </SettingsPage>
  );
}

/**
 * The live Version built again by agentes.chat for a newer App kit or protocol number (ADR 0403 §10): the one it made,
 * which a person makes live, or what in the source has to change first and the way to ask for it.
 */
function Rebuilt({ app, rebuild }: { app: WorkspaceAppVersions["app"]; rebuild: WorkspaceAppRebuild }) {
  const { t, i18n } = useTranslation();
  const { made, problems, until } = rebuild;
  const works = worksUntil(t, i18n.language, until);
  return (
    <View style={styles.rebuilt}>
      <Notice
        icon={made === null ? "info" : "bolt"}
        action={
          made === null
            ? undefined
            : {
                label: t("workspaceApps.versions.see"),
                onPress: () => router.push(appVersionHref(app.handle, made)),
              }
        }
      >
        <Text variant="small" style={styles.said}>
          {t(`workspaceApps.update.${made === null ? "failed" : "ready"}`, { name: app.name })}
        </Text>
        {works ? (
          <Text variant="small" tone="ink2">
            {works}
          </Text>
        ) : null}
      </Notice>
      {problems.length > 0 ? <AppText text={problems.join("\n")} /> : null}
      {made === null ? <AskBuilder app={app.id} ask={{ rebuild: true }} /> : null}
    </View>
  );
}

function VersionRow({ app, version }: { app: WorkspaceAppVersions["app"]; version: WorkspaceAppVersionLine }) {
  const { t, i18n } = useTranslation();
  const { number, message, state, createdAt } = version;
  const stands = versionState(t, state);
  return (
    <GroupedRow
      label={t("workspaceApps.versions.one", { version: number })}
      sub={message}
      subLines={0}
      belowText={[versionBy(t, version), relativeTime(t, i18n.language, createdAt)].filter(Boolean).join(" · ")}
      {...(stands
        ? { value: stands, figure: true, valueTone: state === "live" ? ("ok" as const) : ("ink" as const) }
        : {})}
      chevron
      onPress={() => router.push(appVersionHref(app.handle, number))}
    />
  );
}

function Alone({ app, alone }: { app: string; alone: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetGoesLiveAlone(useOrgId(), app);
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("workspaceApps.versions.alone")}
          labelLines={0}
          toggle={set.isPending ? set.variables : alone}
          disabled={set.isPending}
          onPress={() => set.mutate(!alone, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) })}
        />
      </GroupedList>
      <GroupedFooter>{t("workspaceApps.versions.aloneHint")}</GroupedFooter>
    </>
  );
}

const styles = StyleSheet.create({
  more: { marginTop: SPACE[3] },
  rebuilt: { gap: SPACE[3] },
  said: { fontWeight: weights.semibold },
});
