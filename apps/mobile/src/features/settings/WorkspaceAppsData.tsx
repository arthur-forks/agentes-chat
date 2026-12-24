import {
  useApi,
  usePrepareAppData,
  useWorkspaceApps,
  useWorkspaceAppsData,
  type WorkspaceAppData,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appDataLine } from "@agenteschat/client/lib/workspace-app-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { saveDownload } from "./save-download";

/**
 * The data of the Workspace apps I may take out (ADR 0404 §12), as the web's card: where an app's own manage page can't be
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
          {apps.map((app) => (
            <AppDataRow key={app.id} orgId={orgId} app={app} />
          ))}
        </GroupedList>
      ) : (
        <LoadFailed onRetry={() => void refetch()} />
      )}
    </>
  );
}

/** One app's, here and on its manage page. */
export function AppDataRow({ orgId, app }: { orgId: string; app: WorkspaceAppData }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const toast = useToast();
  const prepare = usePrepareAppData(orgId);
  const [saving, setSaving] = useState(false);
  const { state } = app.download ?? {};
  const making = state === "making" || prepare.isPending;
  const ready = state === "ready" && !making;
  const ask = () => prepare.mutate(app.id, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) });
  const save = async () => {
    setSaving(true);
    try {
      await saveDownload(api.imports.appUrl(orgId, app.id), `${app.handle}.zip`, "application/zip");
    } catch {
      toast({ title: t("mobile.settings.import.failed"), icon: "x" });
    } finally {
      setSaving(false);
    }
  };
  const go = ready ? () => void save() : ask;
  const label = ready
    ? t("settings.import.download")
    : t(making ? "settings.import.apps.preparing" : "settings.import.apps.prepare");
  return (
    <GroupedRow
      label={app.name}
      labelLines={0}
      sub={appDataLine(t, i18n.language, app.download)}
      subLines={0}
      action={{
        label,
        said: `${label}: ${app.name}`,
        disabled: making || saving,
        onPress: go,
      }}
      onPress={making || saving ? undefined : go}
      {...(ready
        ? {
            actions: {
              label: t("members.moreOf", { name: app.name }),
              title: app.name,
              items: [{ icon: "replay", label: t("settings.import.apps.again"), onPress: ask }],
            },
          }
        : {})}
    />
  );
}
