import { useWorkspaceAppsData, useWorkspaceAppTables } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { fileCount, folded, tableLine } from "@agenteschat/client/lib/workspace-app-manage";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { AppDataRow } from "../settings/WorkspaceAppsData";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { SeeAll } from "./AppReach";

/** What an app keeps (ADR 0404 §12), as the web's tab: its tables with their rows and size, its files, and the one file of all its rows. */
export function AppData({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch } = useWorkspaceAppTables(orgId, app);
  const taken = useWorkspaceAppsData(orgId);
  const [all, setAll] = useState(false);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={4} />;
  const { tables, files } = data;
  const { shown, folds } = folded(tables ?? [], all);
  const mine = tables && taken.data?.find(({ id }) => id === app);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.manage.tables")}</GroupedHeader>
      {!tables?.length ? (
        <EmptyState size="inline" title={t(`workspaceApps.manage.${tables ? "noTables" : "unread"}`)} />
      ) : (
        <GroupedList>
          {shown.map((table) => (
            <GroupedRow
              key={table.name}
              label={table.name}
              labelLines={0}
              sub={tableLine(t, i18n.language, table)}
              subLines={0}
            />
          ))}
        </GroupedList>
      )}
      {folds && !all ? <SeeAll count={tables?.length ?? 0} onPress={() => setAll(true)} /> : null}
      {files.count > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.manage.files")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              label={fileCount(t, i18n.language, files.count)}
              sub={formatBytes(i18n.language, files.bytes)}
            />
          </GroupedList>
        </>
      ) : null}
      {mine ? (
        <>
          <GroupedHeader>{t("workspaceApps.manage.takeOut")}</GroupedHeader>
          <GroupedList>
            <AppDataRow orgId={orgId} app={mine} />
          </GroupedList>
          <GroupedFooter>{t("settings.import.apps.line")}</GroupedFooter>
        </>
      ) : tables && taken.isError ? (
        <LoadFailed onRetry={() => void taken.refetch()} />
      ) : null}
    </>
  );
}
