import { useWorkspaceAppsData, useWorkspaceAppTables } from "@agenteschat/client";
import { folded, tableLine } from "@agenteschat/client/lib/workspace-app-manage";
import { Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { AppDataRow } from "@/components/WorkspaceAppsData";
import { softBreaks } from "@/lib/soft-breaks";
import { DeletedFiles } from "./DeletedFiles";
import { FilesKept } from "./FilesKept";
import { SeeAll } from "./SeeAll";

/**
 * What an app keeps: its tables with their rows and size, never what is in them (ADR 0404 §12), then how many files it
 * keeps for itself (ADR 0415 §11), each with the way to take it out, and the files it deleted in the last days.
 */
export function DataTab({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppTables(org.id, app);
  const taken = useWorkspaceAppsData(org.id);
  const [all, setAll] = useState(false);
  if (!data)
    return error ? (
      <ErrorState error={error} onRetry={() => void refetch()} />
    ) : (
      <LoadingList count={4} avatar={false} />
    );
  const { tables, files } = data;
  const { shown, folds } = folded(tables ?? [], all);
  const mine = taken.data?.find(({ id }) => id === app);
  return (
    <div className="app-tools">
      <Section title={t("workspaceApps.manage.tables")}>
        {!tables?.length ? (
          <EmptyState size="inline" title={t(`workspaceApps.manage.${tables ? "noTables" : "unread"}`)} />
        ) : (
          <Card>
            <SettingRows>
              {shown.map((table) => (
                <SettingRow
                  key={table.name}
                  title={softBreaks(table.name, "_.")}
                  value={tableLine(t, i18n.language, table)}
                />
              ))}
            </SettingRows>
          </Card>
        )}
        {folds && <SeeAll count={tables?.length ?? 0} all={all} onChange={setAll} />}
        {tables && tables.length > 0 && mine?.tables && (
          <Card>
            <SettingRows>
              <AppDataRow
                orgId={org.id}
                app={mine}
                what="tables"
                title={t("workspaceApps.manage.takeOut")}
                hint={t("settings.import.apps.line")}
              />
            </SettingRows>
          </Card>
        )}
      </Section>
      <FilesKept app={app} files={files} zip={mine} />
      {!taken.data && taken.error && <ErrorState error={taken.error} onRetry={() => void taken.refetch()} />}
      <DeletedFiles app={app} keeps={files.count > 0} />
    </div>
  );
}
