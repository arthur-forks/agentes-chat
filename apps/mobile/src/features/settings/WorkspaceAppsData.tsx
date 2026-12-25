import {
  useApi,
  usePrepareAppData,
  useWorkspaceApps,
  useWorkspaceAppsData,
  type WorkspaceAppData,
  type WorkspaceAppZip,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appDataLine, appZipName } from "@agenteschat/client/lib/workspace-app-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { saveDownload } from "./save-download";

const KINDS = ["tables", "files"] as const;

/**
 * The data of the Workspace apps I may take out (ADR 0404 §12, ADR 0415 §11), as the web's card: where an app's own manage page can't be
 * reached, on a server whose apps were turned off and in a workspace on its way out. Everywhere else it is on that page.
 */
export function WorkspaceAppsData({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const on = useWorkspaceApps(orgId).data?.on;
  const { data: apps, isError, refetch } = useWorkspaceAppsData(orgId);
  if (on !== false && !org?.deletion) return null;
  if (apps ? apps.length === 0 : !isError) return null;
  const title = t("settings.import.apps.title");
  return (
    <>
      <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("settings.import.apps.line") }}>
        {title}
      </GroupedHeader>
      {apps ? (
        <GroupedList>
          {apps.flatMap((app) =>
            KINDS.map((what) =>
              app[what] ? (
                <AppDataRow
                  key={`${app.id} ${what}`}
                  orgId={orgId}
                  app={app}
                  what={what}
                  title={t(`settings.import.apps.${what}`, { app: app.name })}
                />
              ) : null,
            ),
          )}
        </GroupedList>
      ) : (
        <LoadFailed onRetry={() => void refetch()} />
      )}
    </>
  );
}

/** The zip of all of one app's tables, or of all its files, here and on its manage page: asked for, made, then saved. */
export function AppDataRow({ orgId, app, what, title }: AppZip & { title: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const prepare = usePrepareAppData(orgId, app.id);
  const { saving, save } = useSaveZip({ orgId, app, what });
  const download = app[what]?.download ?? null;
  const making = download?.state === "making" || prepare.isPending;
  const ready = download?.state === "ready" && !making;
  const ask = () => prepare.mutate({ what }, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) });
  const go = ready ? () => void save() : ask;
  const label = ready
    ? t("settings.import.download")
    : t(making ? "settings.import.apps.preparing" : "settings.import.apps.prepare");
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      sub={appDataLine(t, i18n.language, download)}
      subLines={0}
      action={{
        label,
        said: `${label}: ${title}`,
        disabled: making || saving,
        onPress: go,
      }}
      onPress={making || saving ? undefined : go}
      {...(ready
        ? {
            actions: {
              label: t("members.moreOf", { name: title }),
              title,
              items: [{ icon: "replay", label: t("settings.import.apps.again"), onPress: ask }],
            },
          }
        : {})}
    />
  );
}

interface AppZip {
  orgId: string;
  app: WorkspaceAppData;
  what: WorkspaceAppZip["what"];
}
/** Saves a zip that is ready to the phone, or sends it on. */
export function useSaveZip({ orgId, app, what }: AppZip) {
  const { t } = useTranslation();
  const api = useApi();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await saveDownload(api.imports.appUrl(orgId, app.id, what), appZipName(app.handle, what), "application/zip");
    } catch {
      toast({ title: t("mobile.settings.import.failed"), icon: "x" });
    } finally {
      setSaving(false);
    }
  };
  return { saving, save };
}
