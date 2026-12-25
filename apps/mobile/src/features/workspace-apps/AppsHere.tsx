import type { ChannelWorkspaceApp } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { hereLines } from "@agenteschat/client/lib/workspace-app-places";
import { useTranslation } from "react-i18next";
import { AppMark, GroupedHeader, GroupedList, GroupedRow, ROW_TILE } from "@/ui";
import { router } from "@/ui/navigation";

/** "Apps here" in a channel's details (ADR 0409 §6, §7, §10), as the web's: what each does there and in whose names, and those I may use open. */
export function AppsHere({ apps }: { apps: ChannelWorkspaceApp[] }) {
  const { t } = useTranslation();
  if (apps.length === 0) return null;
  return (
    <>
      <GroupedHeader>{`${t("workspaceApps.reads.here")} · ${apps.length}`}</GroupedHeader>
      <GroupedList>
        {apps.map(({ id, handle, name, paused, opens, ...does }) => {
          const { use, names } = hereLines(t, does);
          return (
            <GroupedRow
              key={id}
              leading={<AppMark color={workspaceAppColor(id)} name={name} size={ROW_TILE} />}
              label={name}
              labelLines={0}
              {...(use ? { sub: use } : {})}
              {...(names ? { belowText: names } : {})}
              subLines={0}
              {...(paused ? { value: t("workspaceApps.paused") } : {})}
              {...(opens ? { chevron: true, onPress: () => router.push(`/apps/${handle}`) } : {})}
            />
          );
        })}
      </GroupedList>
    </>
  );
}
