import {
  type Machine,
  profilesApply,
  useAppBrowserProfiles,
  useDeleteAppProfiles,
  useWorkspaceApps,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AppProfileRow, appProfileRows, deletingProfiles } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { AppMark, GroupedHeader, GroupedList, GroupedRow, ROW_TILE, useToast } from "@/ui";
import { confirmAction } from "../settings/parts";

/**
 * The browser profiles that Workspace apps keep on a computer, for whoever looks after it (ADR 0110, its addendum on
 * Workspace apps): how many each app has, and deleting them all. One alone is deleted on the web, as a shared one is.
 */
export function AppProfiles({ machine: m }: { machine: Machine }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { orgId } = useOrg();
  const runsApps = useWorkspaceApps(orgId).data?.on === true;
  const { data = [] } = useAppBrowserProfiles(orgId, m.id, runsApps && m.canManage && profilesApply(m));
  const { mutate, isPending } = useDeleteAppProfiles(orgId, m.id);
  if (data.length === 0) return null;
  const all = t("browser.profiles.deleteAll");
  const ask = (row: AppProfileRow) => {
    const { title, line, action } = deletingProfiles(t, row, false, m.online ? undefined : m.name);
    confirmAction({
      title,
      text: line,
      action,
      cancel: t("common.cancel"),
      onConfirm: () =>
        mutate({ app: row.id }, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) }),
    });
  };
  return (
    <>
      <GroupedHeader>{t("settings.workspaceApps.title")}</GroupedHeader>
      <GroupedList>
        {appProfileRows(t, i18n.language, data).map((row) => (
          <GroupedRow
            key={row.id}
            leading={<AppMark color={workspaceAppColor(row.id)} name={row.name} size={ROW_TILE} />}
            label={row.name}
            labelLines={0}
            sub={row.line}
            subLines={0}
            action={{ label: all, said: `${all}: ${row.name}`, disabled: isPending, onPress: () => ask(row) }}
          />
        ))}
      </GroupedList>
    </>
  );
}
