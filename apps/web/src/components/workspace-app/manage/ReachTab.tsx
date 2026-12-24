import { type ManagedWorkspaceApp, useWorkspaceAppAccess } from "@agenteschat/client";
import type { AppTab } from "@agenteschat/client/lib/workspace-app-manage";
import { Card, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { AppAccounts } from "../AppAccounts";
import { AppListeners } from "../listeners/AppListeners";
import { OutsideHosts } from "../OutsideHosts";
import { ReachRequest } from "../ReachRequest";
import { ReadPlaces } from "../ReadPlaces";
import { AppSchedules } from "../schedules/AppSchedules";
import { AppWebhooks } from "../webhooks/AppWebhooks";
import { NotifiedBeyond } from "./NotifiedBeyond";
import { WhoCanUse } from "./WhoCanUse";

/**
 * What an app reaches (ADR 0401 §3), a section for each kind, under what it asks for now. Every piece can be taken back.
 * A kind that is written later has its section here, in the order of a request's headings: what keeps running after the
 * outside addresses. The places it reads come last, with their counts (ADR 0409 §14).
 */
export function ReachTab({ app, onTab }: { app: ManagedWorkspaceApp; onTab: (tab: AppTab) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: access, error, refetch } = useWorkspaceAppAccess(org.id, app.id);
  if (!access) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={6} />;
  const archived = app.standing.state === "archived";
  const { count, offered } = access.tools;
  return (
    <div className="app-tools">
      {access.request && !archived && <ReachRequest id={access.request.id} wide />}
      <AppAccounts access={access} archived={archived} />
      <OutsideHosts access={access} archived={archived} />
      <AppWebhooks access={access} />
      <AppListeners access={access} archived={archived} />
      <AppSchedules access={access} />
      <WhoCanUse access={access} archived={archived} />
      <NotifiedBeyond access={access} />
      <Section title={t("workspaceApps.reach.groups.tool")}>
        <Card>
          <SettingRows>
            {count > 0 ? (
              <SettingRow
                title={t("workspaceApps.tools.offeredOf", { offered, total: count })}
                onOpen={() => onTab("tools")}
              />
            ) : (
              <SettingRow title={t("workspaceApps.tools.none")} />
            )}
          </SettingRows>
        </Card>
      </Section>
      {/* A server of before it could says nothing of places. */}
      {access.places && <ReadPlaces access={access} archived={archived} />}
    </div>
  );
}
