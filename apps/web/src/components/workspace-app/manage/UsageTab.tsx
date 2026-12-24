import { useWorkspaceAppUsage } from "@agenteschat/client";
import { type CountRow, usageRows } from "@agenteschat/client/lib/workspace-app-usage";
import { Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { ComputingDays } from "../ComputingDays";

/**
 * What an app used in the last days (ADR 0413 §3): its computing, how often each way in ran its code, what it was refused
 * and what it keeps. Numbers alone, compared to no limit: an app has none of its own that a day fills.
 */
export function UsageTab({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppUsage(org.id, app);
  if (!data)
    return error ? (
      <ErrorState error={error} onRetry={() => void refetch()} />
    ) : (
      <LoadingList count={6} avatar={false} />
    );
  const { computing, did, stopped, kept } = usageRows(t, i18n.language, data);
  const title = t("workspaceApps.usage.computing");
  return (
    <div className="app-tools">
      <Section
        title={title}
        info={{ name: t("common.about", { label: title }), text: t("workspaceApps.usage.computingHint") }}
      >
        <Card>
          <SettingRows>
            <SettingRow title={t("workspaceApps.usage.today")} value={computing.today} />
            <ComputingDays computing={computing} />
          </SettingRows>
        </Card>
      </Section>
      <Section title={t("workspaceApps.usage.did")}>
        {did.length > 0 ? (
          <Counts rows={did} />
        ) : (
          <EmptyState size="inline" title={t("workspaceApps.usage.none", { days: data.computing.length })} />
        )}
      </Section>
      {stopped.length > 0 && (
        <Section title={t("workspaceApps.usage.refused")}>
          <Counts rows={stopped} />
        </Section>
      )}
      <Section title={t("workspaceApps.usage.kept")}>
        <Counts rows={kept} />
      </Section>
    </div>
  );
}

const Counts = ({ rows }: { rows: CountRow[] }) => (
  <Card>
    <SettingRows>
      {rows.map(({ key, title, line }) => (
        <SettingRow key={key} title={title} value={line} />
      ))}
    </SettingRows>
  </Card>
);
