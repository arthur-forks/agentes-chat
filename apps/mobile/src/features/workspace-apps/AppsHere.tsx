import type { ChannelWorkspaceApp } from "@agenteschat/client";
import { useChannelApps, useWorkspaceApps } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useTranslation } from "react-i18next";
import { AppMark, GroupedHeader, GroupedList, GroupedRow, ROW_TILE } from "@/ui";
import { router } from "@/ui/navigation";
import { useOrgId } from "../shared/hooks";

/** The Workspace apps that read a channel I am in. Asked for only where this server runs apps. */
export function useAppsHere(channelId: string, member: boolean): { shown: ChannelWorkspaceApp[]; pending: boolean } {
  const orgId = useOrgId();
  const on = useWorkspaceApps(orgId).data?.on === true;
  const { data, isLoading } = useChannelApps(orgId, channelId, member && on);
  return { shown: data ?? [], pending: isLoading };
}

/** "Apps here" in a channel's details (ADR 0409 §6), as the web's: how much each reads, and those I may use open. */
export function AppsHere({ apps }: { apps: ChannelWorkspaceApp[] }) {
  const { t } = useTranslation();
  if (apps.length === 0) return null;
  return (
    <>
      <GroupedHeader>{`${t("workspaceApps.reads.here")} · ${apps.length}`}</GroupedHeader>
      <GroupedList>
        {apps.map(({ id, handle, name, history, paused, opens }) => (
          <GroupedRow
            key={id}
            leading={<AppMark color={workspaceAppColor(id)} name={name} size={ROW_TILE} />}
            label={name}
            labelLines={0}
            sub={t(`workspaceApps.reads.${history ? "hereHistory" : "hereNow"}`)}
            {...(paused ? { value: t("workspaceApps.paused") } : {})}
            {...(opens ? { chevron: true, onPress: () => router.push(`/apps/${handle}`) } : {})}
          />
        ))}
      </GroupedList>
    </>
  );
}
