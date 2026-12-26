import {
  usePrepareAppData,
  useWorkspaceApps,
  useWorkspaceAppsData,
  type WorkspaceAppData,
  type WorkspaceAppZip,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appDataLine, appZipName } from "@agenteschat/client/lib/workspace-app-data";
import { Alert, Button, Card, CardHeader, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";

const KINDS = ["tables", "files"] as const;

/**
 * The data of the Workspace apps I may take out (ADR 0404 §12, ADR 0415 §11), where an app's own manage page can't be
 * reached: on a server whose apps were turned off, and in a workspace on its way out. Everywhere else it is that page's
 * Data tab.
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
          {apps.flatMap((app) =>
            KINDS.map(
              (what) =>
                app[what] && (
                  <AppDataRow
                    key={`${app.id} ${what}`}
                    orgId={orgId}
                    app={app}
                    what={what}
                    title={t(what === "tables" ? "settings.import.apps.tables" : "settings.import.apps.files", {
                      app: app.name,
                    })}
                  />
                ),
            ),
          )}
        </SettingRows>
      ) : (
        <ErrorState error={error} onRetry={() => void refetch()} />
      )}
    </Card>
  );
}

/** The zip of all of one app's tables, or of all its files: asked for, made, then downloaded. */
export function AppDataRow({
  orgId,
  app,
  what,
  title,
  hint,
}: {
  orgId: string;
  app: WorkspaceAppData;
  what: WorkspaceAppZip["what"];
  title: string;
  hint?: string;
}) {
  const { t, i18n } = useTranslation();
  const prepare = usePrepareAppData(orgId, app.id);
  const download = app[what]?.download ?? null;
  const making = download?.state === "making" || prepare.isPending;
  const ask = () => prepare.mutate({ what });
  const again = t("settings.import.apps.again");
  const first = t(making ? "settings.import.apps.preparing" : "settings.import.apps.prepare");
  return (
    <SettingRow
      title={title}
      hint={hint}
      status={appDataLine(t, i18n.language, download)}
      under={prepare.isError && <Alert>{errorText(t, prepare.error)}</Alert>}
    >
      {download?.state === "ready" && !making ? (
        <>
          <Button variant="ghost" onClick={ask} aria-label={`${again}: ${title}`}>
            {again}
          </Button>
          <SaveZip orgId={orgId} app={app} what={what} title={title} />
        </>
      ) : (
        <Button onClick={ask} loading={making} disabled={making} aria-label={`${first}: ${title}`}>
          {first}
        </Button>
      )}
    </SettingRow>
  );
}

/** Saves a zip that is ready. */
export function SaveZip({
  orgId,
  app,
  what,
  title,
}: {
  orgId: string;
  app: Pick<WorkspaceAppData, "id" | "handle">;
  what: WorkspaceAppZip["what"];
  title: string;
}) {
  const { t } = useTranslation();
  const api = useApi();
  const label = t("settings.import.download");
  return (
    <Button
      icon="download"
      onClick={() => fileSaver.save(api.imports.appUrl(orgId, app.id, what), appZipName(app.handle, what))}
      aria-label={`${label}: ${title}`}
    >
      {label}
    </Button>
  );
}
