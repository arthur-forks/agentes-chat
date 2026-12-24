import { useWorkspaceAppsUsage } from "@agenteschat/client";
import { type AppsMeter, appsUsageView } from "@agenteschat/client/lib/workspace-app-usage";
import { Card, Meter, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { BillingLinkButton } from "@/components/BillingLinkButton";
import { useBillingAccess } from "@/components/Limits";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { ComputingDays } from "./ComputingDays";

/**
 * How many apps the workspace has and what they compute, in Settings › Apps (ADR 0413 §6), for whoever manages them. A
 * number has a bar only against a limit, and the way to more room shows near one, to whoever manages billing where a
 * billing service exists.
 */
export function AppsUsage() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppsUsage(org.id);
  const billing = useBillingAccess();
  const view = data && appsUsageView(t, i18n.language, data);
  const more = billing && (
    <BillingLinkButton orgId={org.id} from="settings" size="sm">
      {t("billing.seeOptions")}
    </BillingLinkButton>
  );
  return (
    <section className="store-sec" aria-labelledby="sec-apps-usage">
      <div className="store-sec__head">
        <h3 id="sec-apps-usage">{t("workspaceApps.manage.tabs.usage")}</h3>
      </div>
      {!view ? (
        error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <LoadingList count={3} avatar={false} />
        )
      ) : (
        <Card>
          <SettingRows>
            <SettingRow
              title={t("workspaceApps.usage.apps")}
              hint={t("workspaceApps.usage.appsHint")}
              value={view.apps.value}
              status={view.apps.line}
              under={<Against title={t("workspaceApps.usage.apps")} meter={view.apps} />}
            >
              {view.room === "apps" && more}
            </SettingRow>
            <SettingRow
              title={t("workspaceApps.usage.computingToday")}
              hint={t("workspaceApps.usage.computingHint")}
              value={view.today.value}
              status={
                view.today.lines.length > 0
                  ? view.today.lines.map((line, i) => (
                      <Fragment key={line}>
                        {i > 0 && <br />}
                        {line}
                      </Fragment>
                    ))
                  : undefined
              }
              under={<Against title={t("workspaceApps.usage.computingToday")} meter={view.today} />}
            >
              {view.room === "today" && more}
            </SettingRow>
            <ComputingDays computing={view.days} />
          </SettingRows>
        </Card>
      )}
    </section>
  );
}

const Against = ({ title, meter: { used, limit } }: { title: string; meter: AppsMeter }) =>
  limit === null ? null : <Meter value={used} max={Math.max(limit, used)} label={title} marks={[80]} />;
