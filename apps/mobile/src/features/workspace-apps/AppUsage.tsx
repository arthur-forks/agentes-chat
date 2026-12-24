import { useWorkspaceAppsUsage, useWorkspaceAppUsage } from "@agenteschat/client";
import {
  type AppsMeter,
  appsUsageView,
  type CountRow,
  type computingRows,
  usageRows,
} from "@agenteschat/client/lib/workspace-app-usage";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Meter } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { DayColumns } from "./DayColumns";

/** What an app used in the last days (ADR 0413 §3), as the web's tab: numbers alone, compared to no limit. */
export function AppUsage({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const { data, isError, refetch } = useWorkspaceAppUsage(useOrgId(), app);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={6} />;
  const { computing, did, stopped, kept } = usageRows(t, i18n.language, data);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.usage.computing")}</GroupedHeader>
      <GroupedList>
        <GroupedRow label={t("workspaceApps.usage.today")} value={computing.today} figure />
        <ComputingDays computing={computing} />
      </GroupedList>
      <GroupedFooter>{t("workspaceApps.usage.computingHint")}</GroupedFooter>
      <GroupedHeader>{t("workspaceApps.usage.did")}</GroupedHeader>
      {did.length > 0 ? (
        <Counts rows={did} />
      ) : (
        <EmptyState size="inline" title={t("workspaceApps.usage.none", { days: data.computing.length })} />
      )}
      {stopped.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.usage.refused")}</GroupedHeader>
          <Counts rows={stopped} />
        </>
      ) : null}
      <GroupedHeader>{t("workspaceApps.usage.kept")}</GroupedHeader>
      <GroupedList>
        {kept.map(({ key, title, line }) => (
          <GroupedRow key={key} label={title} value={line} figure />
        ))}
      </GroupedList>
    </>
  );
}

const Counts = ({ rows }: { rows: CountRow[] }) => (
  <GroupedList>
    {rows.map(({ key, title, line }) => (
      <GroupedRow key={key} label={title} labelLines={0} sub={line} subLines={0} />
    ))}
  </GroupedList>
);

const ComputingDays = ({
  computing: { total, totalTitle, label, bars },
}: {
  computing: ReturnType<typeof computingRows>;
}) => (
  <GroupedRow
    label={totalTitle}
    value={total}
    figure
    below={bars && <DayColumns values={bars.map(({ value }) => value)} label={label} />}
  />
);

/**
 * How many apps the workspace has and what they compute, in Settings › Apps (ADR 0413 §6), for whoever manages them, as
 * the web's section. No way to more room here: the phone names no plan (ADR 0079).
 */
export function AppsUsage() {
  const { t, i18n } = useTranslation();
  const { data, isError, refetch } = useWorkspaceAppsUsage(useOrgId());
  const view = data && appsUsageView(t, i18n.language, data);
  const [apps, today] = [t("workspaceApps.usage.apps"), t("workspaceApps.usage.computingToday")];
  return (
    <>
      <GroupedHeader>{t("workspaceApps.manage.tabs.usage")}</GroupedHeader>
      {!view ? (
        isError ? (
          <LoadFailed onRetry={() => void refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )
      ) : (
        <GroupedList>
          <GroupedRow
            label={apps}
            hint={{ name: t("common.about", { label: apps }), text: t("workspaceApps.usage.appsHint") }}
            status={[view.apps.value, view.apps.line].filter(Boolean).join("\n")}
            subLines={0}
            below={<Against label={apps} meter={view.apps} />}
          />
          <GroupedRow
            label={today}
            hint={{ name: t("common.about", { label: today }), text: t("workspaceApps.usage.computingHint") }}
            status={[view.today.value, ...view.today.lines].join("\n")}
            subLines={0}
            below={<Against label={today} meter={view.today} />}
          />
          <ComputingDays computing={view.days} />
        </GroupedList>
      )}
    </>
  );
}

const Against = ({ label, meter: { used, limit } }: { label: string; meter: AppsMeter }) =>
  limit === null ? null : (
    <View style={styles.meter}>
      <Meter value={used} max={Math.max(limit, used)} label={label} />
    </View>
  );

const styles = StyleSheet.create({ meter: { marginTop: SPACE[2] } });
