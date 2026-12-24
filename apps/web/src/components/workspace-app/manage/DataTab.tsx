import { useWorkspaceAppsData, useWorkspaceAppTables } from "@agenteschat/client";
import { folded, tableLine } from "@agenteschat/client/lib/workspace-app-manage";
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
 * all of it out. Its files go here too, once an app has any (ADR 0415).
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
  const { tables } = data;
  if (!tables) return <EmptyState size="inline" title={t("workspaceApps.manage.unread")} />;
  const { shown, folds } = folded(tables, all);
  const mine = taken.data?.find(({ id }) => id === app);
  return (
    <div className="app-tools">
      <Section title={t("workspaceApps.manage.tables")}>
        {tables.length === 0 ? (
          <EmptyState size="inline" title={t("workspaceApps.manage.noTables")} />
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
        {folds && <SeeAll count={tables.length} all={all} onChange={setAll} />}
      </Section>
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
        taken.error && <ErrorState error={taken.error} onRetry={() => void taken.refetch()} />
      )}
    </div>
  );
}
