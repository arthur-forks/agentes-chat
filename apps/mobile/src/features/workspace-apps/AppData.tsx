import { useWorkspaceAppsData, useWorkspaceAppTables } from "@agenteschat/client";
import { folded, tableLine } from "@agenteschat/client/lib/workspace-app-manage";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { Gap } from "../settings/parts";
import { AppDataRow } from "../settings/WorkspaceAppsData";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { DeletedFiles, FilesKept } from "./AppFiles";
import { SeeAll } from "./AppReach";

/**
 * What an app keeps, as the web's tab: its tables with their rows and size (ADR 0404 §12) and its files (ADR 0415 §11),
 * each with the way to take it out, and the files it deleted in the last days.
 */
export function AppData({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch } = useWorkspaceAppTables(orgId, app);
  const taken = useWorkspaceAppsData(orgId);
  const [all, setAll] = useState(false);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={4} />;
  const { tables, files } = data;
  const { shown, folds } = folded(tables ?? [], all);
  const mine = taken.data?.find(({ id }) => id === app);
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
      {tables?.length && mine?.tables ? (
        <>
          <Gap />
          <GroupedList>
            <AppDataRow orgId={orgId} app={mine} what="tables" title={t("workspaceApps.manage.takeOut")} />
          </GroupedList>
          <GroupedFooter>{t("settings.import.apps.line")}</GroupedFooter>
        </>
      ) : null}
      <FilesKept app={app} files={files} zip={mine} />
      {!taken.data && taken.isError ? <LoadFailed onRetry={() => void taken.refetch()} /> : null}
      <DeletedFiles app={app} keeps={files.count > 0} />
    </>
  );
}
