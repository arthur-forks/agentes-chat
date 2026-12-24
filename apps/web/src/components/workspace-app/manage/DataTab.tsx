import { useWorkspaceAppsData, useWorkspaceAppTables } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { fileCount, folded, tableLine } from "@agenteschat/client/lib/workspace-app-manage";
import { Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { AppDataRow } from "@/components/WorkspaceAppsData";
import { softBreaks } from "@/lib/soft-breaks";
import { SeeAll } from "./SeeAll";

/**
 * What an app keeps (ADR 0404 §12): its tables with their rows and size, never what is in them, and the one way to take
 * all of it out. Under them, how many files it keeps for itself (ADR 0415).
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
  const mine = tables && taken.data?.find(({ id }) => id === app);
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
      </Section>
      {files.count > 0 && (
        <Section title={t("workspaceApps.manage.files")}>
          <Card>
            <SettingRows>
              <SettingRow
                title={fileCount(t, i18n.language, files.count)}
                value={formatBytes(i18n.language, files.bytes)}
              />
            </SettingRows>
          </Card>
        </Section>
      )}
      {mine ? (
        <Card>
          <SettingRows>
            <AppDataRow
              orgId={org.id}
              app={mine}
              title={t("workspaceApps.manage.takeOut")}
              hint={t("settings.import.apps.line")}
            />
          </SettingRows>
        </Card>
      ) : (
        tables && taken.error && <ErrorState error={taken.error} onRetry={() => void taken.refetch()} />
      )}
    </div>
  );
}
