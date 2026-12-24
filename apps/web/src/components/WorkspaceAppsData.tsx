import { usePrepareAppData, useWorkspaceApps, useWorkspaceAppsData, type WorkspaceAppData } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appDataLine } from "@agenteschat/client/lib/workspace-app-data";
import { Alert, Button, Card, CardHeader, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";

/**
 * The data of the Workspace apps I may take out (ADR 0404 §12), where an app's own manage page can't be reached: on a
 * server whose apps were turned off, and in a workspace on its way out. Everywhere else it is that page's Data tab.
 */
export function WorkspaceAppsDataCard({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const on = useWorkspaceApps(orgId).data?.on;
  const { data: apps, error, refetch } = useWorkspaceAppsData(orgId);
  if (on !== false && !org.deletion) return null;
  if (apps ? apps.length === 0 : !error) return null;
  return (
    <Card aria-labelledby="imp-apps-title">
      <CardHeader
        icon="download"
        id="imp-apps-title"
        title={t("settings.import.apps.title")}
        subtitle={t("settings.import.apps.line")}
      />
      {apps ? (
        <SettingRows>
          {apps.map((app) => (
            <AppDataRow key={app.id} orgId={orgId} app={app} />
          ))}
        </SettingRows>
      ) : (
        <ErrorState error={error} onRetry={() => void refetch()} />
      )}
    </Card>
  );
}

/** One app's: `title` where the app is named already. */
export function AppDataRow({
  orgId,
  app,
  title = app.name,
  hint,
}: {
  orgId: string;
  app: WorkspaceAppData;
  title?: string;
  hint?: string;
}) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const prepare = usePrepareAppData(orgId);
  const { state } = app.download ?? {};
  const making = state === "making" || prepare.isPending;
  const ask = () => prepare.mutate(app.id);
  return (
    <SettingRow
      title={title}
      hint={hint}
      status={appDataLine(t, i18n.language, app.download)}
      under={prepare.isError && <Alert>{errorText(t, prepare.error)}</Alert>}
    >
      {state === "ready" && !making ? (
        <>
          <Button variant="ghost" onClick={ask} aria-label={`${t("settings.import.apps.again")}: ${app.name}`}>
            {t("settings.import.apps.again")}
          </Button>
          <Button
            icon="download"
            onClick={() => fileSaver.save(api.imports.appUrl(orgId, app.id), `${app.handle}.zip`)}
            aria-label={`${t("settings.import.download")}: ${app.name}`}
          >
            {t("settings.import.download")}
          </Button>
        </>
      ) : (
        <Button
          onClick={ask}
          loading={making}
          disabled={making}
          aria-label={`${t(making ? "settings.import.apps.preparing" : "settings.import.apps.prepare")}: ${app.name}`}
        >
          {t(making ? "settings.import.apps.preparing" : "settings.import.apps.prepare")}
        </Button>
      )}
    </SettingRow>
  );
}
